package org.apache.carpai.bridge.test

import groovy.json.JsonOutput
import org.apache.carpai.bridge.CarpaiMesSupport
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.sql.Timestamp
import java.util.concurrent.atomic.AtomicInteger

/**
 * 自研 MES 集成切片回归：
 * 1) 鉴权链（缺头/坏 key/时间窗/坏签名/Nonce 重放 → 40107）；
 * 2) 完工回传全链路（档案自动建档、成品入库、幂等重放 40917、幂等冲突、完成推进 WEPR_COMPLETE、守恒偏差 DEVIATION）；
 * 3) 工时/质检/消耗（TimeEntry 落库、枚举校验 42260、批次扣减与 42261、CarpaiMesBatchIssue 台账）；
 * 4) Webhook eventId 幂等 ACK、wo.status.changed 状态同步、sync-status 40435；
 * 5) 下发 fail-closed 50205 与 mes-status 40917。
 * 测试事务由 Jupiter 容器统一回滚，不做独立 JDBC 清理。
 */
@JunitJupiterTest
class CarpaiMesServicesTests implements JupiterTestHelper {

    private static final String MES_KEY = 'ut_mes_key_1234567890'
    private static final String MES_SECRET = 'ut_mes_secret_0987654321'
    private static final String FACILITY = 'CARPAI_FAC_STL_01'
    private static final AtomicInteger SEQ = new AtomicInteger()

    private static boolean configReady = false

    private void ensureConfig() {
        if (configReady) return
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.api.key', MES_KEY)
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.api.secret', MES_SECRET)
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.endpoint', '')
        configReady = true
    }

    private Map callMes(String serviceName, Map fields) {
        ensureConfig()
        return getDispatcher().runSync(serviceName, new HashMap(fields))
    }

    private Map signedHeaders(String method, String path, String bodyJson, String nonce = UUID.randomUUID().toString()) {
        String ts = String.valueOf(System.currentTimeMillis().intdiv(1000L))
        String signingString = method + '\n' + path + '\n' + ts + '\n' + nonce + '\n' + CarpaiMesSupport.sha256Hex(bodyJson ?: '')
        return ['X-Api-Key': MES_KEY, 'X-Timestamp': ts, 'X-Nonce': nonce,
                'X-Signature': CarpaiMesSupport.hmacSha256Base64(MES_SECRET, signingString)]
    }

    /** Product/Lot 有外键引用（WEGS.product_id、InventoryItem.product_id/lot_id），先保障主数据存在 */
    private void ensureProduct(String productId) {
        if (EntityQuery.use(getDelegator()).from('Product').where('productId', productId).queryOne() == null) {
            getDelegator().makeValue('Product', [
                    productId: productId,
                    productTypeId: 'FINISHED_GOOD',
                    internalName: productId,
                    productName: "UT MES 产品 ${productId}",
            ]).create()
        }
    }

    private void ensureLot(String lotId) {
        if (lotId && EntityQuery.use(getDelegator()).from('Lot').where('lotId', lotId).queryOne() == null) {
            getDelegator().makeValue('Lot', [
                    lotId: lotId,
                    creationDate: UtilDateTime.nowTimestamp(),
                    quantity: BigDecimal.ZERO,
            ]).create()
        }
    }

    /** TimeEntry.party_id 有外键到 Party，测试工号需先建档 */
    private void ensureParty(String partyId) {
        if (EntityQuery.use(getDelegator()).from('Party').where('partyId', partyId).queryOne() == null) {
            getDelegator().makeValue('Party', [
                    partyId: partyId,
                    partyTypeId: 'PERSON',
            ]).create()
        }
    }

    private GenericValue createWorkOrder(String workEffortId, String statusId = 'WEPR_IN_PROGRESS') {
        // WEGS.product_id 有外键到 Product，先保证成品主数据存在
        ensureProduct('UT-MES-FG-PROD')
        if (EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne() == null) {
            getDelegator().makeValue('WorkEffort', [
                    workEffortId: workEffortId,
                    workEffortTypeId: 'PROD_ORDER_HEADER',
                    currentStatusId: statusId,
                    workEffortName: "UT MES 工单 ${workEffortId}",
                    quantityToProduce: new BigDecimal('500'),
                    quantityProduced: BigDecimal.ZERO,
                    quantityRejected: BigDecimal.ZERO,
                    facilityId: FACILITY,
                    estimatedStartDate: UtilDateTime.nowTimestamp(),
                    estimatedCompletionDate: UtilDateTime.nowTimestamp(),
            ]).create()
            // 成品产出物（供完工入库解析 productId）
            getDelegator().makeValue('WorkEffortGoodStandard', [
                    workEffortId: workEffortId,
                    productId: 'UT-MES-FG-PROD',
                    workEffortGoodStdTypeId: 'ROU_PROD_TEMPLATE',
                    fromDate: UtilDateTime.nowTimestamp(),
                    estimatedQuantity: new BigDecimal('1'),
            ]).create()
        }
        return EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
    }

    private GenericValue createInventoryItem(String inventoryItemId, String productId, String lotId, BigDecimal qoh) {
        ensureProduct(productId)
        ensureLot(lotId)
        if (EntityQuery.use(getDelegator()).from('InventoryItem').where('inventoryItemId', inventoryItemId).queryOne() == null) {
            getDelegator().makeValue('InventoryItem', [
                    inventoryItemId: inventoryItemId,
                    inventoryItemTypeId: 'NON_SERIAL_INV_ITEM',
                    productId: productId,
                    lotId: lotId,
                    facilityId: FACILITY,
                    statusId: 'INV_AVAILABLE',
                    datetimeReceived: UtilDateTime.nowTimestamp(),
                    quantityOnHandTotal: qoh,
                    availableToPromiseTotal: qoh,
            ]).create()
        }
        return EntityQuery.use(getDelegator()).from('InventoryItem').where('inventoryItemId', inventoryItemId).queryOne()
    }

    @Test
    void authRejectionsCover40107() {
        String workEffortId = 'UT-MES-AUTH-1'
        createWorkOrder(workEffortId)
        Map body = [woId: 'MES-UT-AUTH', reportId: 'RP-AUTH-1', finishedGoodQty: 10,
                    scrapQty: 0, reworkQty: 0, transactionDate: '2027-01-04T17:20:00+08:00',
                    postedToInventory: false]
        String bodyJson = JsonOutput.toJson(body)
        String path = "/rest/carpai/mes/v1/work-orders/${workEffortId}/completion"

        // 缺鉴权头
        Map noHeaders = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson])
        assert noHeaders.code == 40107: "缺鉴权头应 40107: ${noHeaders}"

        // 坏 API Key
        Map badKey = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson,
                'X-Api-Key': 'wrong-key', 'X-Timestamp': '1767053141', 'X-Nonce': 'n1', 'X-Signature': 'AAAA'])
        assert badKey.code == 40107: "坏 key 应 40107: ${badKey}"

        // 坏签名（有效 key + 有效时间戳）
        String ts = String.valueOf(System.currentTimeMillis().intdiv(1000L))
        Map badSig = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson,
                'X-Api-Key': MES_KEY, 'X-Timestamp': ts, 'X-Nonce': 'n2', 'X-Signature': 'BAD_SIG'])
        assert badSig.code == 40107: "坏签名应 40107: ${badSig}"

        // 时间窗外
        Map stale = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson] +
                signedHeaders('POST', path, bodyJson, 'stale-nonce-1') + ['X-Timestamp': String.valueOf(System.currentTimeMillis().intdiv(1000L) - 4000L)])
        assert stale.code == 40107: "时间窗外应 40107: ${stale}"

        // Nonce 重放：同 nonce 第二次请求即使签名正确也被拒
        String nonce = 'nonce-replay-1'
        Map first = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson] +
                signedHeaders('POST', path, bodyJson, nonce))
        assert first.code == 40434 || first.code == 0: "首请求应过鉴权: ${first}"
        Map second = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson] +
                signedHeaders('POST', path, bodyJson, nonce))
        assert second.code == 40107 && (second.message ?: '').contains('NONCE_REPLAY'): "Nonce 重放应 40107: ${second}"
    }

    @Test
    void completionFlowIdempotencyConservation() {
        String workEffortId = "UT-MES-COMP-${SEQ.incrementAndGet()}"
        createWorkOrder(workEffortId, 'WEPR_PLANNING')
        Map body = [woId: 'MES-UT-COMP-1', reportId: 'RP-1', finishedGoodQty: 200,
                    scrapQty: 5, reworkQty: 2, transactionDate: '2027-01-04T17:20:00+08:00',
                    postedToInventory: true, lotId: "LOT-UT-COMP-${SEQ.incrementAndGet()}"]
        String bodyJson = JsonOutput.toJson(body)
        String path = "/rest/carpai/mes/v1/work-orders/${workEffortId}/completion"

        Map first = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson] +
                signedHeaders('POST', path, bodyJson))
        assert first.code == 0: "完工回传失败: ${first}"
        assert first.data.conservationCheck == 'OK'
        assert first.data.workOrderStatus == 'RELEASED'
        assert first.data.postedToInventory == true
        assert first.data.inventoryItemId

        // 档案与成品入库
        GenericValue sync = EntityQuery.use(getDelegator()).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        assert sync && sync.getString('woId') == 'MES-UT-COMP-1'
        assert sync.getBigDecimal('goodQtyTotal') == new BigDecimal('200')
        GenericValue invItem = EntityQuery.use(getDelegator()).from('InventoryItem')
                .where('inventoryItemId', first.data.inventoryItemId).queryOne()
        assert invItem && invItem.getBigDecimal('quantityOnHandTotal') == new BigDecimal('200')
        assert EntityQuery.use(getDelegator()).from('InventoryItemDetail')
                .where('inventoryItemId', first.data.inventoryItemId).queryList().size() >= 1
        assert EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
                .getString('currentStatusId') == 'WEPR_PLANNING'

        // 幂等重放：同幂等键 + 同报文 → 40917 + isReplay，不重复入库
        Map replay = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: bodyJson] +
                signedHeaders('POST', path, bodyJson))
        assert replay.code == 40917: "重放应 40917: ${replay}"
        assert replay.data.isReplay == true
        assert replay.data.reportType == 'COMPLETION'
        assert EntityQuery.use(getDelegator()).from('InventoryItem')
                .where('inventoryItemId', first.data.inventoryItemId).queryOne()
                .getBigDecimal('quantityOnHandTotal') == new BigDecimal('200')

        // 幂等冲突：同 reportId 不同报文 → 40917 幂等键冲突
        Map conflictMap = new LinkedHashMap(body)
        conflictMap.finishedGoodQty = 201
        String conflictBody = JsonOutput.toJson(conflictMap)
        Map conflict = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: conflictBody] +
                signedHeaders('POST', path, conflictBody))
        assert conflict.code == 40917 && (conflict.message ?: '').contains('幂等键冲突'): "冲突应 40917: ${conflict}"

        // 完成：累计 合格 495 + 报废 5 = 500 → WEPR_COMPLETE / mesStatus COMPLETED
        String finishBody = JsonOutput.toJson([woId: 'MES-UT-COMP-1', reportId: 'RP-2', finishedGoodQty: 295,
                scrapQty: 0, reworkQty: 0, transactionDate: '2027-01-05T17:20:00+08:00', postedToInventory: false])
        Map finish = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: finishBody] +
                signedHeaders('POST', path, finishBody))
        assert finish.code == 0 && finish.data.workOrderStatus == 'COMPLETED': "完工未推进: ${finish}"
        GenericValue finishedWe = EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
        assert finishedWe.getString('currentStatusId') == 'WEPR_COMPLETE'
        assert finishedWe.get('actualCompletionDate') != null

        // 守恒偏差：累计超计划 → HTTP 200 + conservationCheck DEVIATION + MES-CONSERVATION
        String overBody = JsonOutput.toJson([woId: 'MES-UT-COMP-1', reportId: 'RP-3', finishedGoodQty: 10,
                scrapQty: 0, reworkQty: 0, transactionDate: '2027-01-06T17:20:00+08:00', postedToInventory: false])
        Map over = callMes('carpaiMesReceiveCompletion', [workEffortId: workEffortId, body: overBody] +
                signedHeaders('POST', path, overBody))
        assert over.code == 0: "守恒偏差不应拒绝: ${over}"
        assert over.data.conservationCheck == 'DEVIATION'
        assert (over.data.conservationMessage ?: '').startsWith('MES-CONSERVATION')
    }

    @Test
    void timeQualityConsumptionAnd42261() {
        String workEffortId = "UT-MES-MISC-${SEQ.incrementAndGet()}"
        createWorkOrder(workEffortId)
        String woId = 'MES-UT-MISC-1'
        ensureParty('P-EMP-30051')

        String timeBody = JsonOutput.toJson([woId: woId, workEffortId: workEffortId, opSeqId: 20,
                partyId: 'P-EMP-30051', laborHours: 7.5, machineHours: 3.2,
                reportDate: '2027-01-02', shiftId: 'S-DAY'])
        Map timeRsp = callMes('carpaiMesReceiveTimeReport', [body: timeBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/time-reports', timeBody))
        assert timeRsp.code == 0: "工时回报失败: ${timeRsp}"
        assert timeRsp.data.timeEntryPosted == true: "已建档操作员工时应落 TimeEntry: ${timeRsp}"
        GenericValue timeEntry = EntityQuery.use(getDelegator()).from('TimeEntry')
                .where('timeEntryId', timeRsp.data.timeEntryId).queryOne()
        assert timeEntry && timeEntry.get('workEffortId') == workEffortId
        Map timeReplay = callMes('carpaiMesReceiveTimeReport', [body: timeBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/time-reports', timeBody))
        assert timeReplay.code == 40917 && timeReplay.data.isReplay == true

        String badInsp = JsonOutput.toJson([woId: woId, workEffortId: workEffortId, opSeqId: 30,
                inspectionType: 'XXX', result: 'PASS', inspectorId: 'QC-1'])
        Map badInspRsp = callMes('carpaiMesReceiveQualityResult', [body: badInsp] +
                signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', badInsp))
        assert badInspRsp.code == 42260: "非法 inspectionType 应 42260: ${badInspRsp}"

        String qualityBody = JsonOutput.toJson([woId: woId, workEffortId: workEffortId, opSeqId: 30,
                inspectionType: 'FCT', sn: 'SN-UT-001', result: 'PASS',
                measurements: [[name: 'voltage', value: 5.0, unit: 'V']], inspectorId: 'QC-1'])
        Map qualityRsp = callMes('carpaiMesReceiveQualityResult', [body: qualityBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', qualityBody))
        assert qualityRsp.code == 0 && qualityRsp.data.sn == 'SN-UT-001': "质检回传失败: ${qualityRsp}"

        // 批次扣减：库存 1000 → 700
        String inventoryItemId = "UT-MES-INV-${SEQ.incrementAndGet()}"
        String lotId = "LOT-UT-CONSUME-${SEQ.incrementAndGet()}"
        createInventoryItem(inventoryItemId, 'UT-MES-PROD', lotId, new BigDecimal('1000'))
        String consumeBody = JsonOutput.toJson([woId: woId, workEffortId: workEffortId,
                consumptionId: 'CS-UT-1', issueDate: '2027-01-04T08:00:00+08:00', facilityId: FACILITY,
                items: [[productId: 'UT-MES-PROD', lotId: lotId, quantity: 300, unit: 'PCS']]])
        Map consumeRsp = callMes('carpaiMesReceiveMaterialConsumption', [body: consumeBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/material-consumptions', consumeBody))
        assert consumeRsp.code == 0: "物料消耗失败: ${consumeRsp}"
        assert consumeRsp.data.items[0].inventoryItemId == inventoryItemId
        assert EntityQuery.use(getDelegator()).from('InventoryItem')
                .where('inventoryItemId', inventoryItemId).queryOne()
                .getBigDecimal('quantityOnHandTotal') == new BigDecimal('700')
        GenericValue batchIssue = EntityQuery.use(getDelegator()).from('CarpaiMesBatchIssue')
                .where('reportLogId', consumeRsp.data.reportLogId).queryOne()
        assert batchIssue && batchIssue.getString('postStatus') == 'POSTED'
        assert batchIssue.getBigDecimal('quantityOnHandAfter') == new BigDecimal('700')

        String insufficient = JsonOutput.toJson([woId: woId, workEffortId: workEffortId,
                consumptionId: 'CS-UT-2', issueDate: '2027-01-04T08:00:00+08:00', facilityId: FACILITY,
                items: [[productId: 'UT-MES-PROD', lotId: lotId, quantity: 5000, unit: 'PCS']]])
        Map insufficientRsp = callMes('carpaiMesReceiveMaterialConsumption', [body: insufficient] +
                signedHeaders('POST', '/rest/carpai/mes/v1/material-consumptions', insufficient))
        assert insufficientRsp.code == 42261 && (insufficientRsp.message ?: '').contains('库存不足')

        String unknownLot = JsonOutput.toJson([woId: woId, workEffortId: workEffortId,
                consumptionId: 'CS-UT-3', issueDate: '2027-01-04T08:00:00+08:00', facilityId: FACILITY,
                items: [[productId: 'UT-MES-PROD', lotId: 'LOT-NOPE', quantity: 1, unit: 'PCS']]])
        Map unknownLotRsp = callMes('carpaiMesReceiveMaterialConsumption', [body: unknownLot] +
                signedHeaders('POST', '/rest/carpai/mes/v1/material-consumptions', unknownLot))
        assert unknownLotRsp.code == 42261 && (unknownLotRsp.message ?: '').contains('批次不存在')
    }

    @Test
    void webhookAckStatusSyncAnd40435() {
        String workEffortId = "UT-MES-WEB-${SEQ.incrementAndGet()}"
        createWorkOrder(workEffortId, 'WEPR_PLANNING')

        String eventBody = JsonOutput.toJson([eventId: "EVT-UT-${SEQ.incrementAndGet()}",
                eventType: 'wo.status.changed', occurredAt: '2027-01-04T18:00:00+08:00',
                resource: workEffortId,
                payload: [woId: 'MES-UT-WEB-1', workEffortId: workEffortId, woStatus: 'IN_PROGRESS']])
        Map ack = callMes('carpaiMesReceiveWebhookEvent', [body: eventBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/webhooks/mes', eventBody))
        assert ack.code == 0 && ack.data.received == true && ack.data.eventId: "webhook ACK 失败: ${ack}"
        GenericValue sync = EntityQuery.use(getDelegator()).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        assert sync && sync.getString('mesStatus') == 'IN_PROGRESS'
        assert EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
                .getString('currentStatusId') == 'WEPR_IN_PROGRESS'

        Map replay = callMes('carpaiMesReceiveWebhookEvent', [body: eventBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/webhooks/mes', eventBody))
        assert replay.code == 40917 && replay.data.received == true && replay.data.isReplay == true

        String badEvent = JsonOutput.toJson([eventId: "EVT-UT-${SEQ.incrementAndGet()}", eventType: 'xxx.yyy',
                occurredAt: '2027-01-04T18:00:00+08:00'])
        Map badRsp = callMes('carpaiMesReceiveWebhookEvent', [body: badEvent] +
                signedHeaders('POST', '/rest/carpai/mes/v1/webhooks/mes', badEvent))
        assert badRsp.code == 42260

        Map syncStatus = callMes('carpaiMesGetSyncStatus', [workEffortId: workEffortId] +
                signedHeaders('GET', "/rest/carpai/mes/v1/work-orders/${workEffortId}/sync-status", ''))
        assert syncStatus.code == 0 && syncStatus.data.woId == 'MES-UT-WEB-1': "sync-status 失败: ${syncStatus}"

        Map missing = callMes('carpaiMesGetSyncStatus', [workEffortId: 'UT-MES-NO-SUCH-WO'] +
                signedHeaders('GET', '/rest/carpai/mes/v1/work-orders/UT-MES-NO-SUCH-WO/sync-status', ''))
        assert missing.code == 40435: "未同步工单应 40435: ${missing}"
    }

    @Test
    void downloadFailClosedAndStatusGuards() {
        String workEffortId = "UT-MES-DOWN-${SEQ.incrementAndGet()}"
        createWorkOrder(workEffortId)

        // endpoint 未配置 → fail-closed 50205
        String downloadBody = JsonOutput.toJson([workEffortId: workEffortId])
        Map download = callMes('carpaiMesDownloadWorkOrder', [body: downloadBody] +
                signedHeaders('POST', '/rest/carpai/mes/v1/work-order-downloads', downloadBody))
        assert download.code == 50205: "未配置 endpoint 应 50205: ${download}"
        GenericValue sync = EntityQuery.use(getDelegator()).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        assert sync && sync.getString('downloadStatus') == 'FAILED'

        // 已建档但无 woId → mes-status 40917
        Map status = callMes('carpaiMesGetWorkOrderStatus', [workEffortId: workEffortId] +
                signedHeaders('GET', "/rest/carpai/mes/v1/work-orders/${workEffortId}/mes-status", ''))
        assert status.code == 40917: "无 woId 应 40917: ${status}"

        // 未建档工单 → 40435；未知工单下发 → 40434
        Map unknownStatus = callMes('carpaiMesGetWorkOrderStatus', [workEffortId: 'UT-MES-NO-DOWN'] +
                signedHeaders('GET', '/rest/carpai/mes/v1/work-orders/UT-MES-NO-DOWN/mes-status', ''))
        assert unknownStatus.code == 40435
        Map unknownDownload = callMes('carpaiMesDownloadWorkOrder',
                [body: JsonOutput.toJson([workEffortId: 'UT-MES-NO-SUCH-DOWN'])] +
                        signedHeaders('POST', '/rest/carpai/mes/v1/work-order-downloads',
                                JsonOutput.toJson([workEffortId: 'UT-MES-NO-SUCH-DOWN'])))
        assert unknownDownload.code == 40434
    }

    // ──────────────────────────────────────────────────────────────
    // 6. 车间看板聚合：汇总/状态分布/进行中工单进度/最近台账/facility 与 reportType 过滤
    // ──────────────────────────────────────────────────────────────
    @Test
    void dashboardAggregationAndFilters() {
        GenericValue admin = getUserLogin('admin')
        // 专用工厂隔离（其他用例会占用 CARPAI_FAC_STL_01）
        String dashFacility = "UT-MES-FAC-${SEQ.incrementAndGet()}"
        getDelegator().makeValue('Facility', [facilityId: dashFacility, facilityTypeId: 'WAREHOUSE',
                facilityName: "UT MES 看板工厂 ${dashFacility}"]).create()

        // 两条同步档案：IN_PROGRESS（plan 200 / good 50 / scrap 2 / rework 1）+ COMPLETED（plan 100 / good 100）
        String woA = "UT-MES-DASH-A-${SEQ.incrementAndGet()}"
        String woB = "UT-MES-DASH-B-${SEQ.incrementAndGet()}"
        ensureProduct('UT-MES-FG-PROD')
        getDelegator().makeValue('CarpaiMesWorkOrderSync', [
                syncId: "UT-MES-SYNC-A-${SEQ.incrementAndGet()}",
                workEffortId: woA, woId: "MES-DASH-A", productId: 'UT-MES-FG-PROD',
                facilityId: dashFacility, quantityToProduce: new BigDecimal('200'),
                mesStatus: 'IN_PROGRESS', ofbizStatusId: 'WEPR_IN_PROGRESS',
                goodQtyTotal: new BigDecimal('50'), scrapQtyTotal: new BigDecimal('2'),
                reworkQtyTotal: new BigDecimal('1'), downloadStatus: 'SENT',
                lastReportTs: UtilDateTime.nowTimestamp(),
                createdDate: UtilDateTime.nowTimestamp(), updatedDate: UtilDateTime.nowTimestamp(),
        ]).create()
        getDelegator().makeValue('CarpaiMesWorkOrderSync', [
                syncId: "UT-MES-SYNC-B-${SEQ.incrementAndGet()}",
                workEffortId: woB, woId: "MES-DASH-B", productId: 'UT-MES-FG-PROD',
                facilityId: dashFacility, quantityToProduce: new BigDecimal('100'),
                mesStatus: 'COMPLETED', ofbizStatusId: 'WEPR_COMPLETE',
                goodQtyTotal: new BigDecimal('100'), scrapQtyTotal: BigDecimal.ZERO,
                reworkQtyTotal: BigDecimal.ZERO, downloadStatus: 'NOT_SENT',
                createdDate: UtilDateTime.nowTimestamp(), updatedDate: UtilDateTime.nowTimestamp(),
        ]).create()

        // 一条完工台账
        getDelegator().makeValue('CarpaiMesReport', [
                reportLogId: "UT-MES-RLOG-${SEQ.incrementAndGet()}",
                reportType: 'COMPLETION', workEffortId: woA, woId: 'MES-DASH-A',
                externalRefId: "MES-DASH-REF-${SEQ.incrementAndGet()}",
                reportTs: UtilDateTime.nowTimestamp(), responseCode: 0L,
                processedStatus: 'PROCESSED', conservationStatus: 'OK',
                facilityId: dashFacility,
                createdDate: UtilDateTime.nowTimestamp(),
        ]).create()

        def callDash = { Map fields ->
            Map params = new HashMap(fields)
            params.userLogin = admin
            return getDispatcher().runSync('carpaiMesDashboard', params)
        }

        // 工厂过滤聚合
        Map dash = callDash([facilityId: dashFacility])
        assert dash.code == 0: "看板查询失败: ${dash}"
        assert dash.data.totals.workOrders == 2: "应 2 张档案: ${dash.data.totals}"
        assert dash.data.totals.inProgress == 1 && dash.data.totals.completed == 1
        assert dash.data.totals.quantityToProduce == 300.00: "计划合计 300: ${dash.data.totals}"
        assert dash.data.totals.goodQtyTotal == 150.00 && dash.data.totals.scrapQtyTotal == 2.00
        assert dash.data.byMesStatus.IN_PROGRESS == 1 && dash.data.byMesStatus.COMPLETED == 1
        assert dash.data.byDownloadStatus.SENT == 1 && dash.data.byDownloadStatus.NOT_SENT == 1
        assert dash.data.inProgressList.size() == 1
        Map wo = dash.data.inProgressList[0]
        assert wo.workEffortId == woA && wo.woId == 'MES-DASH-A'
        assert wo.progressPct == 25.00: "进度 50/200=25%: ${wo.progressPct}"
        assert dash.data.recentReports.size() == 1
        Map report = dash.data.recentReports[0]
        assert report.reportType == 'COMPLETION' && report.processedStatus == 'PROCESSED'
        assert report.conservationStatus == 'OK'

        // reportType 过滤 + 非法 reportType 42260
        Map dashTime = callDash([facilityId: dashFacility, reportType: 'TIME'])
        assert dashTime.code == 0 && dashTime.data.recentReports.size() == 0
        Map dashBad = callDash([facilityId: dashFacility, reportType: 'WRONG'])
        assert dashBad.code == 42260: "非法 reportType 应 42260: ${dashBad}"
    }

    @Test
    void listReportsDrilldownAndFilters() {
        GenericValue admin = getUserLogin('admin')
        String rptFacility = "UT-MES-RPT-FAC-${SEQ.incrementAndGet()}"
        String rptWo = "UT-MES-RPT-WO-${SEQ.incrementAndGet()}"
        // 同工厂两条台账：COMPLETION(PROCESSED/OK) + QUALITY(WARNING/DEVIATION)
        ['COMPLETION|PROCESSED|OK', 'QUALITY|WARNING|DEVIATION'].eachWithIndex { row, idx ->
            String type = row.split('\\|')[0]
            String proc = row.split('\\|')[1]
            String cons = row.split('\\|')[2]
            getDelegator().makeValue('CarpaiMesReport', [
                    reportLogId: "UT-MES-RPT-${SEQ.incrementAndGet()}",
                    reportType: type, workEffortId: rptWo, woId: 'MES-RPT-1',
                    externalRefId: "MES-RPT-REF-${idx}",
                    reportTs: UtilDateTime.nowTimestamp(), responseCode: 0L,
                    processedStatus: proc, conservationStatus: cons,
                    facilityId: rptFacility,
                    createdDate: UtilDateTime.nowTimestamp(),
            ]).create()
        }

        def callList = { Map fields ->
            Map params = new HashMap(fields)
            params.userLogin = admin
            return getDispatcher().runSync('carpaiMesListReports', params)
        }

        // 全量分页：woId 收窄本用例数据（主库存在历史/其他用例台账，仅 facilityId 隔离不足）
        Map all = callList([woId: 'MES-RPT-1'])
        assert all.code == 0: "台账查询失败: ${all}"
        assert all.data.total == 2 && all.data.items.size() == 2
        assert all.data.pageIndex == 1 && all.data.pageSize == 20

        // reportType 过滤
        Map comp = callList([woId: 'MES-RPT-1', reportType: 'COMPLETION'])
        assert comp.code == 0 && comp.data.total == 1
        assert comp.data.items[0].reportType == 'COMPLETION'

        // conservationStatus 过滤（叠加 woId 收窄，避开其他用例/主库残留的 DEVIATION 台账）+ processedStatus 非法 42260
        Map dev = callList([woId: 'MES-RPT-1', conservationStatus: 'DEVIATION'])
        assert dev.code == 0 && dev.data.total == 1
        assert dev.data.items[0].reportType == 'QUALITY'
        Map procBad = callList([processedStatus: 'WRONG'])
        assert procBad.code == 42260: "非法 processedStatus 应 42260: ${procBad}"
        Map consBad = callList([conservationStatus: 'WRONG'])
        assert consBad.code == 42260: "非法 conservationStatus 应 42260: ${consBad}"

        // 分页边界：pageSize 上限 200
        Map pageBad = callList([pageSize: 500])
        assert pageBad.code == 42260: "pageSize 越界应 42260: ${pageBad}"

        // viewSize 生效：pageSize=1 首页仅 1 条且 total 仍为全量
        Map page1 = callList([woId: 'MES-RPT-1', pageSize: 1])
        assert page1.code == 0 && page1.data.items.size() == 1 && page1.data.total == 2
        Map page2 = callList([woId: 'MES-RPT-1', pageSize: 1, pageIndex: 2])
        assert page2.code == 0 && page2.data.items.size() == 1
        assert page2.data.items[0].reportLogId != page1.data.items[0].reportLogId: "两页应不同: ${page1.data.items} vs ${page2.data.items}"
    }

    @Test
    void spcControlChartAndAlarms() {
        GenericValue admin = getUserLogin('admin')
        String spcFacility = "UT-MES-SPC-FAC-${SEQ.incrementAndGet()}"
        // 4 个子组 × 子组容量 3：组内稳定，第 3 组注入阶跃（触发规则 1/5）
        List<List<BigDecimal>> subgroups = [
                [new BigDecimal('10.0'), new BigDecimal('10.2'), new BigDecimal('9.8')],
                [new BigDecimal('10.1'), new BigDecimal('9.9'), new BigDecimal('10.0')],
                [new BigDecimal('12.0'), new BigDecimal('12.2'), new BigDecimal('11.8')],
                [new BigDecimal('10.0'), new BigDecimal('10.1'), new BigDecimal('9.9')],
        ]
        subgroups.eachWithIndex { List<BigDecimal> values, int gi ->
            values.eachWithIndex { BigDecimal v, int ii ->
                // laborHours 台账（TIME 类型），facilityId 收窄本用例数据
                getDelegator().makeValue('CarpaiMesReport', [
                        reportLogId: "UT-MES-SPC-${SEQ.incrementAndGet()}",
                        reportType: 'TIME', workEffortId: "UT-MES-SPC-WO", woId: 'MES-SPC-1',
                        externalRefId: "MES-SPC-REF-${gi}-${ii}",
                        reportTs: new Timestamp(System.currentTimeMillis() + (gi * 1000L + ii)),
                        responseCode: 0L, processedStatus: 'PROCESSED', conservationStatus: 'NA',
                        facilityId: spcFacility, laborHours: v,
                        createdDate: UtilDateTime.nowTimestamp(),
                ]).create()
            }
        }

        def callSpc = { Map fields ->
            Map params = new HashMap(fields)
            params.userLogin = admin
            return getDispatcher().runSync('carpaiMesSpc', params)
        }

        // 正常计算：12 样本 → 4 子组，控制限齐备
        Map spc = callSpc([metric: 'LABOR_HOURS', facilityId: spcFacility, woId: null, subgroupSize: 3])
        assert spc.code == 0: "SPC 计算失败: ${spc}"
        assert spc.data.stats.subgroups == 4 && spc.data.stats.samples == 12
        assert spc.data.controlLimits.uclX != null && spc.data.controlLimits.lclX != null
        assert spc.data.controlLimits.uclR != null && spc.data.controlLimits.centerR != null
        assert spc.data.subgroups.size() == 4
        // 第 3 组均值 12.0 显著高于其余 ~10.0：应触发规则 1（超限）
        assert spc.data.alarms.any { it.rule == 'R1_OUT_OF_CONTROL' && it.index == 3 }: "应触发规则1: ${spc.data.alarms}"

        // 规则 1/2/5/8 判异：注入 12 点同侧微升序列（中心线上方趋势，触发 R2/R5）
        String spc2Facility = "UT-MES-SPC2-FAC-${SEQ.incrementAndGet()}"
        List<BigDecimal> ramp = (2..13).collect { new BigDecimal(10 + it * 0.02D) }
        ramp.eachWithIndex { BigDecimal v, int i ->
            getDelegator().makeValue('CarpaiMesReport', [
                    reportLogId: "UT-MES-SPC2-${SEQ.incrementAndGet()}",
                    reportType: 'TIME', workEffortId: "UT-MES-SPC2-WO", woId: 'MES-SPC2-1',
                    externalRefId: "MES-SPC2-REF-${i}",
                    reportTs: new Timestamp(System.currentTimeMillis() + (i * 100L)),
                    responseCode: 0L, processedStatus: 'PROCESSED', conservationStatus: 'NA',
                    facilityId: spc2Facility, laborHours: v,
                    createdDate: UtilDateTime.nowTimestamp(),
            ]).create()
        }
        Map spc2 = callSpc([metric: 'LABOR_HOURS', facilityId: spc2Facility, subgroupSize: 2])
        assert spc2.code == 0: "SPC 趋势计算失败: ${spc2}"
        assert spc2.data.stats.subgroups == 6
        // 单调上升趋势必然产生超限点（规则 1）；全序列同侧后段触发 R2 或 R5
        assert !spc2.data.alarms.isEmpty(): "趋势序列应产生判异: ${spc2.data}"

        // 非法 metric / subgroupSize 越界 → 42260
        Map badMetric = callSpc([metric: 'WRONG'])
        assert badMetric.code == 42260: "非法 metric 应 42260: ${badMetric}"
        Map badSub = callSpc([metric: 'LABOR_HOURS', facilityId: spcFacility, subgroupSize: 1])
        assert badSub.code == 42260: "subgroupSize<2 应 42260: ${badSub}"
        Map badType = callSpc([metric: 'MEASURE', inspectionType: 'WRONG'])
        assert badType.code == 42260: "非法 inspectionType 应 42260: ${badType}"

        // 样本不足 → 42263（复用 QC 分析样本不足语义）
        Map insufficient = callSpc([metric: 'MEASURE', facilityId: "UT-MES-SPC-EMPTY-${SEQ.incrementAndGet()}"])
        assert insufficient.code == 42263: "空样本应 42263: ${insufficient}"
    }
}
