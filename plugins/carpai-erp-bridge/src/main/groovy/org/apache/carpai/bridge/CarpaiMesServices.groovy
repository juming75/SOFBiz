/*
 * CarpAI MES 集成服务（docs/mes-contract-extracted.txt §4/§3）。
 *
 * 入站（MES → OFBiz，服务层自验 API Key + HMAC-SHA256 + 时间窗 + Nonce）：
 *   carpaiMesReceiveCompletion            POST /rest/carpai/mes/v1/work-orders/{workEffortId}/completion
 *   carpaiMesReceiveTimeReport            POST /rest/carpai/mes/v1/time-reports
 *   carpaiMesReceiveQualityResult         POST /rest/carpai/mes/v1/quality-results
 *   carpaiMesReceiveMaterialConsumption   POST /rest/carpai/mes/v1/material-consumptions
 *   carpaiMesReceiveWebhookEvent          POST /rest/carpai/mes/v1/webhooks/mes
 * 出站（OFBiz → MES，carpai.mes.endpoint 未配置时 fail-closed 50205）：
 *   carpaiMesDownloadWorkOrder            POST /rest/carpai/mes/v1/work-order-downloads
 *   carpaiMesGetWorkOrderStatus           GET  /rest/carpai/mes/v1/work-orders/{workEffortId}/mes-status
 * 本地查询：
 *   carpaiMesGetSyncStatus                GET  /rest/carpai/mes/v1/work-orders/{workEffortId}/sync-status
 * 车间看板（管理端，auth=true 走 OFBiz JWT 会话，不验 MES HMAC）：
 *   carpaiMesDashboard                    GET  /rest/carpai/mes/v1/dashboard
 *   carpaiMesListReports                  GET  /rest/carpai/mes/v1/reports（台账下钻分页）
 *   carpaiMesSpc                          GET  /rest/carpai/mes/v1/spc（X-bar/R 控制图 + 判异规则）
 *
 * 响应约定（对齐 bridge 惯例）：ok()/fail() 返回无 responseMessage 键的结果 map，
 * REST 层 ServiceUtil.isSuccess 走成功路径，按 httpResponseStatus 输出 HTTP 状态与业务 code 信封。
 * 失败码：40107 鉴权/签名/时间窗/nonce、40434 工单不存在、40435 同步档案不存在、
 * 40917 幂等/状态冲突、42260 参数非法、42261 批次不存在或库存不足、50205 下发失败；
 * 守恒偏差不用错误码：HTTP 200 + data.conservationCheck=DEVIATION + MES-CONSERVATION 告警。
 */
package org.apache.carpai.bridge

import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// MES-TENANT-1 租户归属校验（三级锚点见 docs/plans/mes-tenant-credential-plan.md §5）：
//   ① WorkEffortPartyAssignment(MANUFACTURER) 当期有效 → partyId
//   ② workEffortParentId 逐级上溯（回传打在工序工单上时厂商指派挂在 run 头）
//   ③ 凭据行 facilityId 白名单 == 工单 facilityId
// 实例级凭据（source=INSTANCE，兼容期）跳过校验；租户凭据三级全空 → 403 拒绝（fail-closed）。
// 返回 null=通过；否则返回 fail 结果 map。
// ──────────────────────────────────────────────────────────────────────
Map assertWorkEffortTenant(Map auth, GenericValue workEffort, GenericValue credential) {
    if (auth.source != 'TENANT') return null
    String credPartyId = credential?.getString('partyId')
    if (!credPartyId) return null // 凭据未绑定租户主体：视为实例级语义
    String facilityId = workEffort?.getString('facilityId')
    // ① + ②：沿父链解析 MANUFACTURER 指派
    String currentId = workEffort?.getString('workEffortId')
    int depth = 0
    while (currentId && depth < 8) {
        def assignment = EntityQuery.use(delegator).from('WorkEffortPartyAssignment')
                .where('workEffortId', currentId, 'roleTypeId', 'MANUFACTURER').queryFirst()
        if (assignment?.getString('partyId') == credPartyId) return null
        def parent = EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', currentId).select('workEffortParentId').queryOne()
        String nextParentId = parent?.getString('workEffortParentId')
        if (!nextParentId || nextParentId == currentId) break
        currentId = nextParentId
        depth++
    }
    // ③：凭据工厂白名单
    String credFacilityId = credential?.getString('facilityId')
    if (credFacilityId && facilityId == credFacilityId) return null
    return fail(403, 40313, "工单 ${workEffort?.getString('workEffortId')} 不属于当前 MES 凭据的租户（${credPartyId}），回传被拒绝")
}

/** 解析工单的制造厂商 partyId（父链 MANUFACTURER 指派，与 assertWorkEffortTenant ①② 同链），供台账回填。 */
private String resolveManufacturerPartyId(String workEffortId) {
    String currentId = workEffortId
    int depth = 0
    while (currentId && depth < 8) {
        def assignment = EntityQuery.use(delegator).from('WorkEffortPartyAssignment')
                .where('workEffortId', currentId, 'roleTypeId', 'MANUFACTURER').queryFirst()
        String partyId = assignment?.getString('partyId')
        if (partyId) return partyId
        def parent = EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', currentId).select('workEffortParentId').queryOne()
        String nextParentId = parent?.getString('workEffortParentId')
        if (!nextParentId || nextParentId == currentId) break
        currentId = nextParentId
        depth++
    }
    return null
}

/** 下发/查询按工单租户选出站凭据：命中 TENANT 凭据且带 endpoint 则租户化，否则 null（回落实例级）。 */
GenericValue resolveOutboundCredential(String workEffortId) {
    try {
        def sync = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        String partyId = sync?.getString('partyId')
        if (!partyId) return null
        def credential = EntityQuery.use(delegator).from('CarpaiMesCredential')
                .where('partyId', partyId, 'statusId', 'ACTIVE').queryFirst()
        return credential
    } catch (Exception e) {
        // 凭据表不可用不阻断下发（出站回落实例级，与入站 fail-closed 语义分开）
        Debug.logError(e, 'resolveOutboundCredential 失败，出站回落实例级配置', MODULE())
        return null
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.1 工单完工回传
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesReceiveCompletion() {
    try {
        String workEffortId = parameters.workEffortId
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST',
                CarpaiMesSupport.PATH_PREFIX + '/work-orders/' + workEffortId + '/completion')
        if (!auth.ok) return authFail(auth.reason)
        Map payload = parseBody()
        List missing = requireFields(payload, ['woId', 'reportId', 'finishedGoodQty', 'scrapQty', 'transactionDate', 'postedToInventory'])
        if (missing) return fail(422, 42260, "缺少必填字段: ${missing.join(', ')}")
        if (payload.workEffortId && payload.workEffortId != workEffortId) {
            return fail(422, 42260, "body.workEffortId(${payload.workEffortId}) 与路径 workEffortId(${workEffortId}) 不一致")
        }
        BigDecimal fgQty = CarpaiMesSupport.toBigDecimal(payload.finishedGoodQty)
        BigDecimal scrapQty = CarpaiMesSupport.toBigDecimal(payload.scrapQty)
        BigDecimal reworkQty = CarpaiMesSupport.toBigDecimal(payload.reworkQty) ?: BigDecimal.ZERO
        if (fgQty == null || scrapQty == null || fgQty < 0 || scrapQty < 0 || reworkQty < 0) {
            return fail(422, 42260, 'finishedGoodQty/scrapQty/reworkQty 必须为非负数字')
        }
        Timestamp transactionDate = parseTsSafe(payload.transactionDate)
        boolean postedToInventory = isTrue(payload.postedToInventory)
        String rawBody = rawBodyText()
        String contentHash = CarpaiMesSupport.sha256Hex(rawBody)

        GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
        if (!workEffort) return fail(404, 40434, "工单不存在：${workEffortId}")
        Map tenantDeny = assertWorkEffortTenant(auth, workEffort, auth.credential)
        if (tenantDeny) return tenantDeny
        Map upsert = ensureSyncArchive(workEffort, payload.woId, 'EXTERNAL', auth.partyId)
        if (upsert.conflict) return fail(409, 40917, upsert.conflictMessage)
        GenericValue sync = upsert.sync

        String idemKey = headerIdemKey() ?: "COMPLETION-${payload.woId}-${payload.reportId}"
        Map idem = checkIdempotency(idemKey, contentHash)
        if (idem.conflict) return idemConflictFail()
        if (idem.replay) return replayFail(idem.existing)

        Map conservation = applyCompletion(sync, workEffort, fgQty, scrapQty, reworkQty, transactionDate, postedToInventory, payload.lotId)

        GenericValue report = insertReport([reportType: 'COMPLETION', workEffortId: workEffortId,
                woId: payload.woId, externalRefId: payload.reportId, idempotencyKey: idemKey,
                contentHash: contentHash, reportTs: transactionDate, payloadJson: rawBody,
                responseCode: 0L, replayCount: 0L,
                processedStatus: conservation.deviation ? 'WARNING' : 'PROCESSED',
                conservationStatus: conservation.status, conservationMessage: conservation.message,
                processingMessage: conservation.postMessage,
                finishedGoodQty: fgQty, scrapQty: scrapQty, reworkQty: reworkQty,
                transactionDate: transactionDate, postedToInventory: postedToInventory ? 'Y' : 'N',
                lotId: payload.lotId])

        Map data = [workEffortId: workEffortId, woId: payload.woId, reportId: payload.reportId,
                    finishedGoodQty: fgQty, scrapQty: scrapQty, reworkQty: reworkQty,
                    postedToInventory: postedToInventory, reportLogId: report.reportLogId,
                    conservationCheck: conservation.status,
                    workOrderStatus: conservation.completed ? 'COMPLETED' : sync.getString('mesStatus')]
        if (conservation.deviation) data.conservationMessage = conservation.message
        if (conservation.inventoryItemId) data.inventoryItemId = conservation.inventoryItemId
        if (conservation.postMessage) data.postMessage = conservation.postMessage
        return ok(data)
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 完工回传处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.2 工时回报
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesReceiveTimeReport() {
    try {
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST', CarpaiMesSupport.PATH_PREFIX + '/time-reports')
        if (!auth.ok) return authFail(auth.reason)
        Map payload = parseBody()
        List missing = requireFields(payload, ['woId', 'workEffortId', 'opSeqId', 'partyId', 'laborHours', 'reportDate'])
        if (missing) return fail(422, 42260, "缺少必填字段: ${missing.join(', ')}")
        Long opSeqId = toLongSafe(payload.opSeqId, 'opSeqId')
        BigDecimal laborHours = CarpaiMesSupport.toBigDecimal(payload.laborHours)
        BigDecimal machineHours = CarpaiMesSupport.toBigDecimal(payload.machineHours)
        if (laborHours == null || laborHours < 0 || (machineHours != null && machineHours < 0)) {
            return fail(422, 42260, 'laborHours/machineHours 必须为非负数字')
        }
        Timestamp reportTs = parseTsSafe(payload.reportDate)
        String rawBody = rawBodyText()
        String contentHash = CarpaiMesSupport.sha256Hex(rawBody)

        GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', payload.workEffortId).queryOne()
        if (!workEffort) return fail(404, 40434, "工单不存在：${payload.workEffortId}")
        Map tenantDeny = assertWorkEffortTenant(auth, workEffort, auth.credential)
        if (tenantDeny) return tenantDeny
        Map upsert = ensureSyncArchive(workEffort, payload.woId, 'EXTERNAL', auth.partyId)
        if (upsert.conflict) return fail(409, 40917, upsert.conflictMessage)
        GenericValue sync = upsert.sync

        String idemKey = headerIdemKey() ?: "TIME-${payload.woId}-${opSeqId}-${payload.partyId}-${payload.reportDate.toString().take(10)}"
        Map idem = checkIdempotency(idemKey, contentHash)
        if (idem.conflict) return idemConflictFail()
        if (idem.replay) return replayFail(idem.existing)

        // TimeEntry.party_id 有外键到 Party：MES 侧操作员可能未在 OFBiz 建档，此时跳过工时落库并在响应注明，避免 MES 无限重试
        String timeEntryId = null
        String skipNote = null
        if (payload.partyId && EntityQuery.use(delegator).from('Party').where('partyId', payload.partyId).queryOne()) {
            timeEntryId = delegator.getNextSeqId('TimeEntry')
            delegator.create(delegator.makeValue('TimeEntry', [
                    timeEntryId: timeEntryId,
                    partyId: payload.partyId,
                    workEffortId: payload.workEffortId,
                    hours: laborHours.doubleValue(),
                    fromDate: reportTs,
                    rateTypeId: 'STANDARD',
            ]))
        } else {
            skipNote = "操作员 ${payload.partyId} 未在 OFBiz 建档，工时未落 TimeEntry（报文已存档）"
        }
        touchSync(sync)
        GenericValue report = insertReport([reportType: 'TIME', workEffortId: payload.workEffortId,
                woId: payload.woId, externalRefId: "TIME-${opSeqId}-${payload.partyId}",
                idempotencyKey: idemKey, contentHash: contentHash, reportTs: reportTs,
                payloadJson: rawBody, responseCode: 0L, replayCount: 0L,
                processedStatus: 'PROCESSED', conservationStatus: 'NA', partyId: auth.partyId,
                opSeqId: opSeqId, operatorPartyId: payload.partyId,
                laborHours: laborHours, machineHours: machineHours, shiftId: payload.shiftId,
                processingMessage: skipNote])

        return ok([reportLogId: report.reportLogId, timeEntryId: timeEntryId,
                   workEffortId: payload.workEffortId, woId: payload.woId,
                   opSeqId: opSeqId, partyId: payload.partyId, laborHours: laborHours,
                   timeEntryPosted: timeEntryId != null, processingMessage: skipNote])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 工时回报处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.3 质量结果回传
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesReceiveQualityResult() {
    try {
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST', CarpaiMesSupport.PATH_PREFIX + '/quality-results')
        if (!auth.ok) return authFail(auth.reason)
        Map payload = parseBody()
        List missing = requireFields(payload, ['woId', 'workEffortId', 'opSeqId', 'inspectionType', 'result', 'inspectorId'])
        if (missing) return fail(422, 42260, "缺少必填字段: ${missing.join(', ')}")
        if (!(payload.inspectionType in CarpaiMesSupport.INSPECTION_TYPES)) {
            return fail(422, 42260, "inspectionType 非法（应为 IQC/IPQC/OQC/FCT）: ${payload.inspectionType}")
        }
        if (!(payload.result in CarpaiMesSupport.QUALITY_RESULTS)) {
            return fail(422, 42260, "result 非法（应为 PASS/FAIL/REWORK）: ${payload.result}")
        }
        Long opSeqId = toLongSafe(payload.opSeqId, 'opSeqId')
        String measurementsJson = null
        if (payload.measurements != null) {
            if (!(payload.measurements instanceof List)) {
                return fail(422, 42260, 'measurements 必须为数组')
            }
            measurementsJson = JsonOutput.toJson(payload.measurements)
        }
        String rawBody = rawBodyText()
        String contentHash = CarpaiMesSupport.sha256Hex(rawBody)

        GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', payload.workEffortId).queryOne()
        if (!workEffort) return fail(404, 40434, "工单不存在：${payload.workEffortId}")
        Map tenantDeny = assertWorkEffortTenant(auth, workEffort, auth.credential)
        if (tenantDeny) return tenantDeny
        Map upsert = ensureSyncArchive(workEffort, payload.woId, 'EXTERNAL', auth.partyId)
        if (upsert.conflict) return fail(409, 40917, upsert.conflictMessage)
        GenericValue sync = upsert.sync

        String traceRef = payload.sn ?: payload.lotId ?: contentHash.take(16)
        String idemKey = headerIdemKey() ?: "QUALITY-${payload.woId}-${opSeqId}-${traceRef}"
        Map idem = checkIdempotency(idemKey, contentHash)
        if (idem.conflict) return idemConflictFail()
        if (idem.replay) return replayFail(idem.existing)

        touchSync(sync)
        GenericValue report = insertReport([reportType: 'QUALITY', workEffortId: payload.workEffortId,
                woId: payload.woId, externalRefId: "QUALITY-${opSeqId}-${traceRef}",
                idempotencyKey: idemKey, contentHash: contentHash, reportTs: UtilDateTime.nowTimestamp(),
                payloadJson: rawBody, responseCode: 0L, replayCount: 0L,
                processedStatus: 'PROCESSED', conservationStatus: 'NA', partyId: auth.partyId,
                opSeqId: opSeqId, inspectionType: payload.inspectionType,
                snId: payload.sn, lotId: payload.lotId, qualityResult: payload.result,
                measurementsJson: measurementsJson, defectCode: payload.defectCode,
                inspectorPartyId: payload.inspectorId])

        // 检验单联动：回传携带 inspectionId/inspectionNo 时挂单推进（优雅降级，不阻塞回传）
        Map attach = CarpaiQcSupport.attachMesQuality(delegator, payload, opSeqId)

        Map data = [reportLogId: report.reportLogId, workEffortId: payload.workEffortId,
                   woId: payload.woId, opSeqId: opSeqId, inspectionType: payload.inspectionType,
                   sn: payload.sn, result: payload.result,
                   inspectionAttached: attach.ok]
        if (attach.ok) {
            Map summary = (Map) attach.summary
            data.inspectionId = summary.inspectionId
            data.inspectionNo = summary.inspectionNo
            data.inspectionStatusId = summary.statusId
            data.inspectionFinalized = summary.finalized
        } else {
            data.inspectionAttachMessage = attach.message
        }
        return ok(data)
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 质量回传处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.4 物料消耗回传（批次精确扣减，原子性：先全量校验后统一扣减）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesReceiveMaterialConsumption() {
    try {
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST', CarpaiMesSupport.PATH_PREFIX + '/material-consumptions')
        if (!auth.ok) return authFail(auth.reason)
        Map payload = parseBody()
        List missing = requireFields(payload, ['woId', 'workEffortId', 'consumptionId', 'issueDate', 'facilityId', 'items'])
        if (missing) return fail(422, 42260, "缺少必填字段: ${missing.join(', ')}")
        if (!(payload.items instanceof List) || ((List) payload.items).isEmpty()) {
            return fail(422, 42260, 'items 必须为非空数组')
        }
        List items = (List) payload.items
        for (int i = 0; i < items.size(); i++) {
            Object rowObj = items.get(i)
            if (!(rowObj instanceof Map)) return fail(422, 42260, "items[${i}] 必须为对象")
            Map row = (Map) rowObj
            List rowMissing = requireFields(row, ['productId', 'lotId', 'quantity'])
            if (rowMissing) return fail(422, 42260, "items[${i}] 缺少必填字段: ${rowMissing.join(', ')}")
            BigDecimal qty = CarpaiMesSupport.toBigDecimal(row.quantity)
            if (qty == null || qty <= 0) return fail(422, 42260, "items[${i}].quantity 必须为正数")
        }
        Timestamp issueTs = parseTsSafe(payload.issueDate)
        String rawBody = rawBodyText()
        String contentHash = CarpaiMesSupport.sha256Hex(rawBody)

        GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', payload.workEffortId).queryOne()
        if (!workEffort) return fail(404, 40434, "工单不存在：${payload.workEffortId}")
        Map tenantDeny = assertWorkEffortTenant(auth, workEffort, auth.credential)
        if (tenantDeny) return tenantDeny
        Map upsert = ensureSyncArchive(workEffort, payload.woId, 'EXTERNAL', auth.partyId)
        if (upsert.conflict) return fail(409, 40917, upsert.conflictMessage)
        GenericValue sync = upsert.sync

        String idemKey = headerIdemKey() ?: "CONSUMPTION-${payload.woId}-${payload.consumptionId}"
        Map idem = checkIdempotency(idemKey, contentHash)
        if (idem.conflict) return idemConflictFail()
        if (idem.replay) return replayFail(idem.existing)

        // 先全量校验批次与库存，任何一项失败整单拒绝（42261），保证原子性
        Map<Integer, GenericValue> resolved = [:]
        Map<Integer, BigDecimal> quantities = [:]
        for (int i = 0; i < items.size(); i++) {
            Map row = (Map) items.get(i)
            BigDecimal qty = CarpaiMesSupport.toBigDecimal(row.quantity)
            GenericValue item = findInventoryItem(row.productId, row.lotId, payload.facilityId)
            if (!item) {
                return fail(422, 42261, "批次不存在：items[${i}] ${row.productId}@${row.lotId}@${payload.facilityId} 无匹配库存项")
            }
            BigDecimal qoh = item.getBigDecimal('quantityOnHandTotal') ?: BigDecimal.ZERO
            if (qoh < qty) {
                return fail(422, 42261, "库存不足：items[${i}] ${row.productId}@${row.lotId} 可用 ${qoh} < 需求 ${qty}")
            }
            resolved.put(i, item)
            quantities.put(i, qty)
        }

        GenericValue report = insertReport([reportType: 'CONSUMPTION', workEffortId: payload.workEffortId,
                woId: payload.woId, externalRefId: payload.consumptionId, idempotencyKey: idemKey,
                contentHash: contentHash, reportTs: issueTs, payloadJson: rawBody,
                responseCode: 0L, replayCount: 0L, processedStatus: 'PROCESSED',
                conservationStatus: 'NA', partyId: auth.partyId,
                facilityId: payload.facilityId, issueDate: issueTs])

        List itemResults = []
        for (int i = 0; i < items.size(); i++) {
            Map row = (Map) items.get(i)
            BigDecimal qty = quantities.get(i)
            GenericValue item = resolved.get(i)
            Map delta = postInventoryDelta(item, qty.negate(), issueTs, payload.workEffortId)
            delegator.create(delegator.makeValue('CarpaiMesBatchIssue', [
                    issueId: delegator.getNextSeqId('CarpaiMesBatchIssue'),
                    reportLogId: report.reportLogId,
                    consumptionId: payload.consumptionId,
                    workEffortId: payload.workEffortId,
                    productId: row.productId,
                    lotId: row.lotId,
                    facilityId: payload.facilityId,
                    quantity: qty,
                    unitId: row.unit,
                    issueDate: issueTs,
                    inventoryItemId: item.getString('inventoryItemId'),
                    quantityOnHandBefore: delta.quantityOnHandBefore,
                    quantityOnHandAfter: delta.quantityOnHandAfter,
                    postStatus: 'POSTED',
            ]))
            itemResults << [productId: row.productId, lotId: row.lotId, quantity: qty,
                            unit: row.unit, inventoryItemId: item.getString('inventoryItemId'),
                            postStatus: 'POSTED']
        }
        touchSync(sync)

        return ok([reportLogId: report.reportLogId, consumptionId: payload.consumptionId,
                   workEffortId: payload.workEffortId, woId: payload.woId, items: itemResults])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 物料消耗回传处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4.5 Webhook 事件推送（按 eventId 幂等 ACK；wo.status.changed 同步档案与工单状态）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesReceiveWebhookEvent() {
    try {
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST', CarpaiMesSupport.PATH_PREFIX + '/webhooks/mes')
        if (!auth.ok) return authFail(auth.reason)
        Map body = parseBody()
        List missing = requireFields(body, ['eventId', 'eventType', 'occurredAt'])
        if (missing) return fail(422, 42260, "缺少必填字段: ${missing.join(', ')}")
        if (!(body.eventType in CarpaiMesSupport.WEBHOOK_EVENT_TYPES)) {
            return fail(422, 42260, "eventType 非法: ${body.eventType}")
        }
        Timestamp occurredAt = parseTsSafe(body.occurredAt)
        String rawBody = rawBodyText()
        String contentHash = CarpaiMesSupport.sha256Hex(rawBody)

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiMesEvent').where('eventId', body.eventId).queryOne()
        if (existing) {
            return fail(409, 40917, 'MES-REPLAY webhook 事件重放（按 eventId 幂等）',
                    [received: true, eventId: body.eventId, isReplay: true,
                     firstReceivedTs: CarpaiMesSupport.formatMesTimestamp(existing.getTimestamp('receivedTs'))])
        }

        Map eventPayload = (body.payload instanceof Map) ? (Map) body.payload : [:]
        // MES-TENANT-1：状态类 webhook 若指向其他租户的工单，拒绝应用（留痕但 applied=false，不回写 WorkEffort）
        Map tenantDeny = null
        String hookWeId = eventPayload.workEffortId ?: body.resource
        if (body.eventType == 'wo.status.changed' && hookWeId && auth.source == 'TENANT') {
            def hookWorkEffort = EntityQuery.use(delegator).from('WorkEffort')
                    .where('workEffortId', hookWeId).queryOne()
            if (hookWorkEffort) {
                tenantDeny = assertWorkEffortTenant(auth, hookWorkEffort, auth.credential)
            }
        }
        Map applied = [applied: false, message: '留痕（非状态类事件）']
        if (body.eventType == 'wo.status.changed') {
            if (tenantDeny) {
                applied = [applied: false, message: tenantDeny.message]
            } else {
                applied = applyWebhookStatusChanged(body, eventPayload, auth.partyId)
            }
        }

        delegator.create(delegator.makeValue('CarpaiMesEvent', [
                eventId: body.eventId,
                eventType: body.eventType,
                occurredAt: occurredAt,
                resourceRef: body.resource,
                payloadJson: body.payload != null ? JsonOutput.toJson(body.payload) : null,
                contentHash: contentHash,
                receivedTs: UtilDateTime.nowTimestamp(),
                processingStatus: applied.applied ? 'APPLIED' : 'ACKED',
                processingMessage: applied.message,
                createdDate: UtilDateTime.nowTimestamp(),
        ]))

        Map data = [received: true, eventId: body.eventId, eventType: body.eventType]
        if (applied.message) data.processingMessage = applied.message
        return ok(data)
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES Webhook 处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 本地查询：工单同步档案
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesGetSyncStatus() {
    try {
        String workEffortId = parameters.workEffortId
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'GET',
                CarpaiMesSupport.PATH_PREFIX + '/work-orders/' + workEffortId + '/sync-status')
        if (!auth.ok) return authFail(auth.reason)
        if (!workEffortId) return fail(422, 42260, '缺少 workEffortId')
        GenericValue sync = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        if (!sync) return fail(404, 40435, "工单同步档案不存在（该工单从未下发/回传）：${workEffortId}")
        return ok([workEffortId: sync.getString('workEffortId'), woId: sync.getString('woId'),
                   productId: sync.getString('productId'), facilityId: sync.getString('facilityId'),
                   quantityToProduce: sync.getBigDecimal('quantityToProduce'),
                   mesStatus: sync.getString('mesStatus'), ofbizStatusId: sync.getString('ofbizStatusId'),
                   goodQtyTotal: sync.getBigDecimal('goodQtyTotal'),
                   scrapQtyTotal: sync.getBigDecimal('scrapQtyTotal'),
                   reworkQtyTotal: sync.getBigDecimal('reworkQtyTotal'),
                   lastReportTs: CarpaiMesSupport.formatMesTimestamp(sync.getTimestamp('lastReportTs')),
                   downloadStatus: sync.getString('downloadStatus'),
                   lastDownloadTs: CarpaiMesSupport.formatMesTimestamp(sync.getTimestamp('lastDownloadTs')),
                   lastDownloadMessage: sync.getString('lastDownloadMessage')])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 同步档案查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3.1 生产订单下发（OFBiz → MES 推送，fail-closed 50205）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesDownloadWorkOrder() {
    try {
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'POST', CarpaiMesSupport.PATH_PREFIX + '/work-order-downloads')
        if (!auth.ok) return authFail(auth.reason)
        Map payload = parseBody()
        String workEffortId = payload.workEffortId
        if (!workEffortId) return fail(422, 42260, '缺少必填字段: workEffortId')
        GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
        if (!workEffort) return fail(404, 40434, "工单不存在：${workEffortId}")
        // 下发方向：租户凭据不允许下发非本租户工单（回传校验的对称面，防凭据被用来触发他厂下发）
        Map tenantDeny = assertWorkEffortTenant(auth, workEffort, auth.credential)
        if (tenantDeny) return tenantDeny
        Map upsert = ensureSyncArchive(workEffort, payload.woId, 'NOT_SENT', resolveManufacturerPartyId(workEffortId))
        if (upsert.conflict) return fail(409, 40917, upsert.conflictMessage)
        GenericValue sync = upsert.sync
        String productId = payload.productId ?: sync.getString('productId') ?: wegsProductId(workEffortId)
        if (!productId) return fail(422, 42260, '无法确定 productId：WorkEffortGoodStandard(ROU_PROD_TEMPLATE) 缺失且请求未传 productId')
        BigDecimal quantity = workEffort.getBigDecimal('quantityToProduce') ?: sync.getBigDecimal('quantityToProduce')
        if (quantity == null) return fail(422, 42260, '工单缺少 quantityToProduce，无法下发')

        Map outPayload = [workEffortId: workEffortId,
                          workEffortTypeId: 'PRODORDER',
                          statusId: CarpaiMesSupport.weprToContractStatus(workEffort.getString('currentStatusId')),
                          productId: productId,
                          facilityId: workEffort.getString('facilityId') ?: sync.getString('facilityId'),
                          quantity: quantity,
                          unit: payload.unit ?: 'PCS',
                          routingId: payload.routingId ?: sync.getString('routingId'),
                          plannedStartDate: CarpaiMesSupport.formatMesTimestamp(workEffort.getTimestamp('estimatedStartDate')),
                          plannedEndDate: CarpaiMesSupport.formatMesTimestamp(workEffort.getTimestamp('estimatedCompletionDate')),
                          priority: workEffort.get('priority'),
                          salesOrderId: payload.salesOrderId,
                          lotControlFlag: payload.lotControlFlag != null ? isTrue(payload.lotControlFlag) : false]
        Map resp = CarpaiMesSupport.callMesApi('POST', '/work-orders', outPayload, "WO-DOWNLOAD-${workEffortId}",
                resolveOutboundCredential(workEffortId))
        if (!resp.ok) {
            markDownload(sync, 'FAILED', "fail-closed: ${resp.reason}")
            return fail(502, 50205, "MES 下发失败（fail-closed）：${resp.reason}，请配置 carpai.mes.endpoint 后重试")
        }
        if (resp.httpStatus >= 400 || resp.body.ok != true) {
            String summary = (resp.raw ?: '').take(200)
            markDownload(sync, 'FAILED', "HTTP ${resp.httpStatus} ${summary}")
            return fail(502, 50205, "MES 下发失败：HTTP ${resp.httpStatus}，响应=${summary}")
        }
        Map mesData = (resp.body.data instanceof Map) ? resp.body.data : [:]
        Timestamp now = UtilDateTime.nowTimestamp()
        sync.setString('woId', mesData.woId)
        String woStatus = mesData.woStatus
        sync.setString('mesStatus', woStatus in CarpaiMesSupport.MES_WO_STATUSES ? woStatus : 'RELEASED')
        sync.setString('productId', productId)
        sync.setString('downloadStatus', 'SENT')
        sync.set('lastDownloadTs', now)
        sync.setString('lastDownloadMessage', 'OK')
        sync.set('updatedDate', now)
        delegator.store(sync)
        return ok([workEffortId: workEffortId, woId: mesData.woId, woStatus: sync.getString('mesStatus'),
                   downloadStatus: 'SENT', mesResponse: mesData])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 下发处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3.5 工单进度拉取（OFBiz → MES，fail-closed 50205）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesGetWorkOrderStatus() {
    try {
        String workEffortId = parameters.workEffortId
        Map auth = CarpaiMesSupport.verifyInboundAuth(delegator, parameters, 'GET',
                CarpaiMesSupport.PATH_PREFIX + '/work-orders/' + workEffortId + '/mes-status')
        if (!auth.ok) return authFail(auth.reason)
        if (!workEffortId) return fail(422, 42260, '缺少 workEffortId')
        GenericValue sync = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        if (!sync) return fail(404, 40435, "工单同步档案不存在（该工单从未下发/回传）：${workEffortId}")
        if (!sync.getString('woId')) {
            return fail(409, 40917, '工单尚未下发 MES（无 woId），请先调用 POST /mes/v1/work-order-downloads')
        }
        // 进度拉取同样按工单租户选出站凭据（MES-TENANT-1）
        Map resp = CarpaiMesSupport.callMesApi('GET', "/work-orders/${sync.getString('woId')}/status", null, null,
                resolveOutboundCredential(workEffortId))
        if (!resp.ok) {
            return fail(502, 50205, "MES 进度查询失败（fail-closed）：${resp.reason}")
        }
        if (resp.httpStatus >= 400 || resp.body.ok != true) {
            return fail(502, 50205, "MES 进度查询失败：HTTP ${resp.httpStatus}，响应=${(resp.raw ?: '').take(200)}")
        }
        Map mesData = (resp.body.data instanceof Map) ? resp.body.data : [:]
        Timestamp now = UtilDateTime.nowTimestamp()
        if (mesData.woStatus in CarpaiMesSupport.MES_WO_STATUSES) {
            sync.setString('mesStatus', mesData.woStatus)
        }
        if (mesData.qtyGood != null) sync.set('goodQtyTotal', CarpaiMesSupport.toBigDecimal(mesData.qtyGood))
        if (mesData.qtyScrap != null) sync.set('scrapQtyTotal', CarpaiMesSupport.toBigDecimal(mesData.qtyScrap))
        if (mesData.lastReportTime) {
            try {
                sync.set('lastReportTs', CarpaiMesSupport.parseMesTimestamp(mesData.lastReportTime.toString()))
            } catch (Exception ignore) {
                // MES 时间字段异常不阻断查询
            }
        }
        sync.set('updatedDate', now)
        delegator.store(sync)
        return ok([workEffortId: workEffortId, woId: sync.getString('woId'), mes: mesData,
                   local: [mesStatus: sync.getString('mesStatus'),
                           goodQtyTotal: sync.getBigDecimal('goodQtyTotal'),
                           scrapQtyTotal: sync.getBigDecimal('scrapQtyTotal')]])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 进度查询处理失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 车间看板聚合（管理端 JWT 会话；只读本地 CarpaiMesWorkOrderSync/CarpaiMesReport，
// 不调 MES 外部接口、不验 HMAC）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesDashboard() {
    try {
        String facilityId = parameters.facilityId?.toString()?.trim()
        String reportType = parameters.reportType?.toString()?.trim()
        if (reportType && !(reportType in CarpaiMesSupport.REPORT_TYPES)) {
            return fail(422, 42260, "reportType 非法：${reportType}（允许 ${CarpaiMesSupport.REPORT_TYPES.join('/')}）")
        }

        // 同步档案聚合（快照口径，按 updatedDate 倒序取全量档案）
        List conditions = []
        if (facilityId) {
            conditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        }
        EntityQuery syncQuery = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
        List<GenericValue> syncs = (conditions ?
                syncQuery.where(EntityCondition.makeCondition(conditions, EntityOperator.AND)) : syncQuery)
                .orderBy('-updatedDate').maxRows(2000).queryList()

        Map<String, Long> byMesStatus = [:]
        Map<String, Long> byDownloadStatus = [:]
        BigDecimal quantityToProduce = BigDecimal.ZERO
        BigDecimal goodQtyTotal = BigDecimal.ZERO
        BigDecimal scrapQtyTotal = BigDecimal.ZERO
        BigDecimal reworkQtyTotal = BigDecimal.ZERO
        long inProgressCount = 0L
        long completedCount = 0L
        for (GenericValue sync in syncs) {
            String mesStatus = sync.getString('mesStatus') ?: 'UNKNOWN'
            byMesStatus.put(mesStatus, (byMesStatus.get(mesStatus) ?: 0L) + 1L)
            String downloadStatus = sync.getString('downloadStatus') ?: 'UNKNOWN'
            byDownloadStatus.put(downloadStatus, (byDownloadStatus.get(downloadStatus) ?: 0L) + 1L)
            if (mesStatus == 'IN_PROGRESS') inProgressCount++
            if (mesStatus == 'COMPLETED') completedCount++
            quantityToProduce = quantityToProduce.add(sync.getBigDecimal('quantityToProduce') ?: BigDecimal.ZERO)
            goodQtyTotal = goodQtyTotal.add(sync.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO)
            scrapQtyTotal = scrapQtyTotal.add(sync.getBigDecimal('scrapQtyTotal') ?: BigDecimal.ZERO)
            reworkQtyTotal = reworkQtyTotal.add(sync.getBigDecimal('reworkQtyTotal') ?: BigDecimal.ZERO)
        }

        // 进行中工单进度（pct = goodQtyTotal/quantityToProduce，最新活动优先，Top 10）
        List<Map> inProgressList = syncs.findAll { it.getString('mesStatus') == 'IN_PROGRESS' }.take(10)
                .collect { GenericValue sync ->
                    BigDecimal plan = sync.getBigDecimal('quantityToProduce') ?: BigDecimal.ZERO
                    BigDecimal good = sync.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO
                    BigDecimal pct = plan > BigDecimal.ZERO ?
                            good.multiply(new BigDecimal('100')).divide(plan, 2, java.math.RoundingMode.HALF_UP) : null
                    [workEffortId   : sync.getString('workEffortId'), woId: sync.getString('woId'),
                     productId      : sync.getString('productId'), facilityId: sync.getString('facilityId'),
                     quantityToProduce: plan, goodQtyTotal: good,
                     scrapQtyTotal  : sync.getBigDecimal('scrapQtyTotal'),
                     reworkQtyTotal : sync.getBigDecimal('reworkQtyTotal'),
                     progressPct    : pct,
                     lastReportTs   : CarpaiMesSupport.formatMesTimestamp(sync.getTimestamp('lastReportTs'))]
                }

        // 最近台账（最新优先，Top 10；facilityId/reportType 可选过滤）
        List reportConditions = []
        if (facilityId) {
            reportConditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        }
        if (reportType) {
            reportConditions.add(EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, reportType))
        }
        EntityQuery reportQuery = EntityQuery.use(delegator).from('CarpaiMesReport')
        List<GenericValue> reports = (reportConditions ?
                reportQuery.where(EntityCondition.makeCondition(reportConditions, EntityOperator.AND)) : reportQuery)
                .orderBy('-reportTs').maxRows(10).queryList()
        List<Map> recentReports = reports.collect { GenericValue r ->
            [reportLogId      : r.getString('reportLogId'), reportType: r.getString('reportType'),
             workEffortId     : r.getString('workEffortId'), woId: r.getString('woId'),
             externalRefId    : r.getString('externalRefId'),
             reportTs         : CarpaiMesSupport.formatMesTimestamp(r.getTimestamp('reportTs')),
             processedStatus  : r.getString('processedStatus'),
             conservationStatus: r.getString('conservationStatus') ?: 'NA']
        }

        return ok([totals          : [workOrders: syncs.size(), inProgress: inProgressCount, completed: completedCount,
                                      quantityToProduce: quantityToProduce, goodQtyTotal: goodQtyTotal,
                                      scrapQtyTotal: scrapQtyTotal, reworkQtyTotal: reworkQtyTotal],
                   byMesStatus     : byMesStatus,
                   byDownloadStatus: byDownloadStatus,
                   inProgressList  : inProgressList,
                   recentReports   : recentReports,
                   facilityId      : facilityId])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 车间看板查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 车间看板：报表台账下钻（分页查询，看板 recentReports 的展开页）
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesListReports() {
    try {
        String reportType = parameters.reportType?.toString()?.trim()
        String workEffortId = parameters.workEffortId?.toString()?.trim()
        String woId = parameters.woId?.toString()?.trim()
        String facilityId = parameters.facilityId?.toString()?.trim()
        String processedStatus = parameters.processedStatus?.toString()?.trim()
        String conservationStatus = parameters.conservationStatus?.toString()?.trim()
        if (reportType && !(reportType in CarpaiMesSupport.REPORT_TYPES)) {
            return fail(422, 42260, "reportType 非法：${reportType}（允许 ${CarpaiMesSupport.REPORT_TYPES.join('/')}）")
        }
        List<String> processedAllowed = ['PROCESSED', 'WARNING', 'FAILED']
        if (processedStatus && !(processedStatus in processedAllowed)) {
            return fail(422, 42260, "processedStatus 非法：${processedStatus}（允许 ${processedAllowed.join('/')}）")
        }
        List<String> conservationAllowed = ['OK', 'DEVIATION', 'NA']
        if (conservationStatus && !(conservationStatus in conservationAllowed)) {
            return fail(422, 42260, "conservationStatus 非法：${conservationStatus}（允许 ${conservationAllowed.join('/')}）")
        }
        Long pageIndex = toLongSafe(parameters.pageIndex, 'pageIndex') ?: 1L
        Long pageSize = toLongSafe(parameters.pageSize, 'pageSize') ?: 20L
        if (pageIndex < 1 || pageSize < 1 || pageSize > 200) {
            return fail(422, 42260, "pageIndex 必须 ≥1，pageSize 允许 1-200")
        }
        Timestamp dateFrom = parameters.dateFrom ? parseTsSafe(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? parseTsSafe(parameters.dateTo) : null

        List conditions = []
        if (reportType) conditions.add(EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, reportType))
        if (workEffortId) conditions.add(EntityCondition.makeCondition('workEffortId', EntityOperator.EQUALS, workEffortId))
        if (woId) conditions.add(EntityCondition.makeCondition('woId', EntityOperator.EQUALS, woId))
        if (facilityId) conditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        if (processedStatus) conditions.add(EntityCondition.makeCondition('processedStatus', EntityOperator.EQUALS, processedStatus))
        if (conservationStatus) conditions.add(EntityCondition.makeCondition('conservationStatus', EntityOperator.EQUALS, conservationStatus))
        if (dateFrom) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL, dateTo))

        // where(null) 触发 Groovy 重载歧义：无条件时走不带 where 的分支
        EntityCondition condition = conditions ? EntityCondition.makeCondition(conditions, EntityOperator.AND) : null
        long total = condition ?
                EntityQuery.use(delegator).from('CarpaiMesReport').where(condition).queryCount() :
                EntityQuery.use(delegator).from('CarpaiMesReport').queryCount()
        // EntityQuery 无 fetchOffset：分页用 maxRows 取前 N 条后内存切片（pageSize ≤ 200，台账量级可控）
        long offset = (pageIndex.intValue() - 1L) * pageSize.intValue()
        List<GenericValue> reports = (condition ?
                EntityQuery.use(delegator).from('CarpaiMesReport').where(condition) :
                EntityQuery.use(delegator).from('CarpaiMesReport'))
                .orderBy('-reportTs', '-reportLogId')
                .maxRows((int) (offset + pageSize)).queryList()
        if (offset > 0) reports = reports.drop((int) offset)
        if (reports.size() > pageSize.intValue()) reports = reports.take(pageSize.intValue())
        List<Map> items = reports.collect { GenericValue r ->
            [reportLogId      : r.getString('reportLogId'), reportType: r.getString('reportType'),
             workEffortId     : r.getString('workEffortId'), woId: r.getString('woId'),
             externalRefId    : r.getString('externalRefId'), facilityId: r.getString('facilityId'),
             reportTs         : CarpaiMesSupport.formatMesTimestamp(r.getTimestamp('reportTs')),
             processedStatus  : r.getString('processedStatus'),
             conservationStatus: r.getString('conservationStatus') ?: 'NA',
             conservationMessage: r.getString('conservationMessage'),
             processingMessage : r.getString('processingMessage'),
             responseCode     : r.getLong('responseCode'),
             replayCount      : r.getLong('replayCount'),
             finishedGoodQty  : r.getBigDecimal('finishedGoodQty'),
             scrapQty         : r.getBigDecimal('scrapQty'),
             reworkQty        : r.getBigDecimal('reworkQty'),
             laborHours       : r.getBigDecimal('laborHours'),
             qualityResult    : r.getString('qualityResult'),
             defectCode       : r.getString('defectCode')]
        }
        return ok([items: items, total: total, pageIndex: pageIndex, pageSize: pageSize,
                   filters: [reportType: reportType, workEffortId: workEffortId, woId: woId,
                             facilityId: facilityId, processedStatus: processedStatus,
                             conservationStatus: conservationStatus]])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 报表台账查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// MES-TENANT-1 租户凭据管理（auth=true 管理端 JWT + 服务层 FULLADMIN 校验；
// 不进 MES HMAC 体系。secret 明文仅入参，回显一律掩码 maskSecret）
// ──────────────────────────────────────────────────────────────────────
// Groovy 脚本顶层不允许 private/static/final 修饰符，用普通顶层常量（编译为脚本字段）
final MES_CREDENTIAL_ADMIN_LOGINS = ['admin', 'FULLADMIN']

private boolean isMesCredentialAdmin() {
    String userLogin = session?.getAttribute('userLogin')?.getString('userLogin')
    // 服务层 auth=true 后 userLogin 必有；FULLADMIN 用户登录名或用户名为 FULLADMIN 占位时放行
    return userLogin in MES_CREDENTIAL_ADMIN_LOGINS
}

private static String maskSecret(String secret) {
    if (!secret) return null
    String s = secret.toString()
    return s.length() <= 8 ? '****' : s.take(4) + '****' + s.takeRight(4)
}

Map carpaiMesCredentialUpsert() {
    try {
        if (!isMesCredentialAdmin()) return fail(403, 40312, '仅 FULLADMIN 可管理 MES 租户凭据')
        String apiKey = parameters.apiKey?.toString()?.trim()
        String apiSecret = parameters.apiSecret?.toString()?.trim()
        String partyId = parameters.partyId?.toString()?.trim()
        if (!apiKey || !apiSecret || !partyId) return fail(422, 42260, '缺少必填字段: apiKey, apiSecret, partyId')
        if (!EntityQuery.use(delegator).from('Party').where('partyId', partyId).queryOne()) {
            return fail(422, 42260, "partyId 未建档：${partyId}")
        }
        String endpoint = parameters.endpoint?.toString()?.trim()
        if (endpoint) {
            try { new URI(endpoint) } catch (Exception ignore) {
                return fail(422, 42260, "endpoint 非法 URI：${endpoint}")
            }
        }
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (facilityId && !EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42260, "facilityId 未建档：${facilityId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String userLogin = session?.getAttribute('userLogin')?.getString('userLogin')
        GenericValue credential = EntityQuery.use(delegator).from('CarpaiMesCredential')
                .where('apiKey', apiKey).queryOne()
        boolean created = credential == null
        if (created) {
            credential = delegator.makeValue('CarpaiMesCredential', [
                    credentialId: delegator.getNextSeqId('CarpaiMesCredential'),
                    apiKey: apiKey, apiSecret: apiSecret, partyId: partyId,
                    endpoint: endpoint, facilityId: facilityId, statusId: 'ACTIVE',
                    remark: parameters.remark?.toString()?.trim(),
                    createdByUserLogin: userLogin, createdDate: now,
                    updatedByUserLogin: userLogin, updatedDate: now,
            ])
        } else {
            credential.set('apiSecret', apiSecret)
            credential.setString('partyId', partyId)
            credential.set('endpoint', endpoint)
            credential.set('facilityId', facilityId)
            credential.setString('statusId', 'ACTIVE')
            if (parameters.remark != null) credential.setString('remark', parameters.remark?.toString()?.trim())
            credential.setString('updatedByUserLogin', userLogin)
            credential.set('updatedDate', now)
        }
        delegator.store(credential)
        return ok([credentialId: credential.credentialId, apiKey: apiKey, apiSecret: maskSecret(apiSecret),
                   partyId: partyId, endpoint: endpoint, facilityId: facilityId,
                   statusId: 'ACTIVE', created: created])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 凭据 upsert 失败: ${e.message}")
    }
}

Map carpaiMesCredentialList() {
    try {
        if (!isMesCredentialAdmin()) return fail(403, 40312, '仅 FULLADMIN 可管理 MES 租户凭据')
        List<GenericValue> credentials = EntityQuery.use(delegator).from('CarpaiMesCredential')
                .orderBy('-updatedDate').queryList()
        return ok([credentials: credentials.collect {
            [credentialId: it.credentialId, apiKey: it.getString('apiKey'),
             apiSecret: maskSecret(it.getString('apiSecret')),
             partyId: it.getString('partyId'), endpoint: it.getString('endpoint'),
             facilityId: it.getString('facilityId'), statusId: it.getString('statusId'),
             remark: it.getString('remark'),
             createdDate: CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('createdDate')),
             updatedDate: CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('updatedDate'))]
        }])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 凭据列表查询失败: ${e.message}")
    }
}

Map carpaiMesCredentialDisable() {
    try {
        if (!isMesCredentialAdmin()) return fail(403, 40312, '仅 FULLADMIN 可管理 MES 租户凭据')
        String credentialId = parameters.credentialId?.toString()?.trim()
        if (!credentialId) return fail(422, 42260, '缺少必填字段: credentialId')
        GenericValue credential = EntityQuery.use(delegator).from('CarpaiMesCredential')
                .where('credentialId', credentialId).queryOne()
        if (!credential) return fail(404, 40442, "凭据不存在：${credentialId}")
        String userLogin = session?.getAttribute('userLogin')?.getString('userLogin')
        credential.setString('statusId', 'DISABLED')
        credential.setString('updatedByUserLogin', userLogin)
        credential.set('updatedDate', UtilDateTime.nowTimestamp())
        delegator.store(credential)
        return ok([credentialId: credentialId, statusId: 'DISABLED', message: '已停用（软删，立即退出入站解析）'])
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES 凭据停用失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 车间看板：SPC 控制图（X-bar/R，子组均值+极差；Westgard 简化判异规则 1/2/5/8）
// metric=MEASURE（默认，CarpaiQcOrderItem.measuredValue 计量值按检验项分组）
// metric=LABOR_HOURS（CarpaiMesReport.laborHours 工时台账按工单分组）
// 控制限：X̄±A2·R̄ / R̄·D4（A2/D4/D3 按子组容量 n 查常量表，n=2..10）；
// 控制限基于全量数据计算（Phase I 口径），供车间电子看板展示与判异追溯。
// ──────────────────────────────────────────────────────────────────────
Map carpaiMesSpc() {
    try {
        String metric = parameters.metric?.toString()?.trim() ?: 'MEASURE'
        if (!(metric in ['MEASURE', 'LABOR_HOURS'])) {
            return fail(422, 42260, "metric 非法：${metric}（允许 MEASURE/LABOR_HOURS）")
        }
        String itemName = parameters.itemName?.toString()?.trim()
        String facilityId = parameters.facilityId?.toString()?.trim()
        String inspectionType = parameters.inspectionType?.toString()?.trim()
        if (inspectionType && !(inspectionType in CarpaiMesSupport.INSPECTION_TYPES)) {
            return fail(422, 42260, "inspectionType 非法：${inspectionType}（允许 ${CarpaiMesSupport.INSPECTION_TYPES.join('/')}）")
        }
        Long subgroupSize = toLongSafe(parameters.subgroupSize, 'subgroupSize') ?: 5L
        if (subgroupSize < 2 || subgroupSize > 10) {
            return fail(422, 42260, "subgroupSize 允许 2-10")
        }
        Timestamp dateFrom = parameters.dateFrom ? parseTsSafe(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? parseTsSafe(parameters.dateTo) : null

        // 1) 取计量样本（升序），每条带分组键与时间戳
        List<Map> samples = []
        if (metric == 'MEASURE') {
            List<GenericValue> orderConditions = []
            if (inspectionType) orderConditions.add(EntityCondition.makeCondition('inspectionType', EntityOperator.EQUALS, inspectionType))
            if (facilityId) orderConditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
            if (dateFrom) orderConditions.add(EntityCondition.makeCondition('actualEndTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
            if (dateTo) orderConditions.add(EntityCondition.makeCondition('actualEndTs', EntityOperator.LESS_THAN_EQUAL, dateTo))
            List<GenericValue> orders = EntityQuery.use(delegator).from('CarpaiQcOrder')
                    .where(orderConditions ? EntityCondition.makeCondition(orderConditions, EntityOperator.AND) : null)
                    .orderBy('-actualEndTs').maxRows(500).queryList()
            if (orders) {
                List itemConditions = [EntityCondition.makeCondition('inspectionId',
                        EntityOperator.IN, orders.collect { it.getString('inspectionId') })]
                if (itemName) itemConditions.add(EntityCondition.makeCondition('itemName', EntityOperator.EQUALS, itemName))
                else itemConditions.add(EntityCondition.makeCondition('verdict', EntityOperator.EQUALS, 'PASS'))
                List<GenericValue> records = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                        .where(EntityCondition.makeCondition(itemConditions, EntityOperator.AND))
                        .orderBy('recordedTs').maxRows(5000).queryList()
                for (GenericValue r in records) {
                    BigDecimal mv = r.getBigDecimal('measuredValue')
                    if (mv != null) {
                        samples.add([groupKey: r.getString('itemName'), ts: r.getTimestamp('recordedTs'), value: mv])
                    }
                }
            }
        } else {
            List conditions = [EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'TIME')]
            if (facilityId) conditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
            if (dateFrom) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
            if (dateTo) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL, dateTo))
            List<GenericValue> reports = EntityQuery.use(delegator).from('CarpaiMesReport')
                    .where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
                    .orderBy('reportTs').maxRows(5000).queryList()
            for (GenericValue r in reports) {
                BigDecimal lh = r.getBigDecimal('laborHours')
                if (lh != null) {
                    samples.add([groupKey: r.getString('workEffortId') ?: 'ALL', ts: r.getTimestamp('reportTs'), value: lh])
                }
            }
        }

        // 2) 分组成子组：同组键内按时间序切块；不足整组容量的尾块丢弃
        Map<String, List<Map>> grouped = samples.groupBy { it.groupKey ?: 'ALL' }
        if (!grouped) {
            return fail(422, 42263, "SPC 样本不足（无 ${metric == 'MEASURE' ? 'measuredValue' : 'laborHours'} 计量数据）")
        }
        // A2/D3/D4 常量表（GB/T 4091，n=2..10）
        Map<Integer, List<BigDecimal>> COEF = [
                2 : [1.880D, 0.0D, 3.267D], 3 : [1.023D, 0.0D, 2.574D], 4 : [0.729D, 0.0D, 2.282D],
                5 : [0.577D, 0.0D, 2.114D], 6 : [0.483D, 0.0D, 2.004D], 7 : [0.419D, 0.076D, 1.924D],
                8 : [0.373D, 0.136D, 1.864D], 9 : [0.337D, 0.184D, 1.816D], 10: [0.308D, 0.223D, 1.777D],
        ]
        int n = subgroupSize.intValue()
        BigDecimal a2 = COEF[n][0], d3 = COEF[n][1], d4 = COEF[n][2]

        List<Map> subgroupViews = []
        List<BigDecimal> allMeans = []
        List<BigDecimal> allRanges = []
        for (Map.Entry<String, List<Map>> entry in grouped.sort { it.key }) {
            List<Map> groupSamples = entry.value.sort { a, b ->
                int c = (a.ts <=> b.ts) ?: 0
                return c
            }
            int full = groupSamples.size().intdiv(n)
            for (int i = 0; i < full; i++) {
                List<BigDecimal> subgroup = groupSamples.drop(i * n).take(n).collect { it.value }
                BigDecimal xbar = subgroup.inject(BigDecimal.ZERO) { BigDecimal s, BigDecimal v -> s + v } / n
                BigDecimal r = subgroup.max() - subgroup.min()
                allMeans.add(xbar)
                allRanges.add(r)
                subgroupViews.add([index: allMeans.size(), groupKey: entry.key,
                                   n: n, xbar: CarpaiQcSupport.roundScale(xbar, 4),
                                   range: CarpaiQcSupport.roundScale(r, 4),
                                   subgroupTs: CarpaiMesSupport.formatMesTimestamp(groupSamples.get(i * n).get('ts') as Timestamp),
                                   values: subgroup.collect { CarpaiQcSupport.roundScale(it, 4) }])
            }
        }
        if (allMeans.size() < 2) {
            return fail(422, 42263, "SPC 子组不足（需 ≥2 个完整子组，当前 ${allMeans.size()} 个，样本 ${samples.size()} 条，子组容量 ${n}）")
        }

        // 3) 控制限（全量 Phase I）：X̄̄±A2·R̄ / R̄·D3..D4
        BigDecimal grandMean = allMeans.inject(BigDecimal.ZERO) { BigDecimal s, BigDecimal v -> s + v } / allMeans.size()
        BigDecimal rBar = allRanges.inject(BigDecimal.ZERO) { BigDecimal s, BigDecimal v -> s + v } / allRanges.size()
        BigDecimal uclX = grandMean + a2 * rBar
        BigDecimal lclX = grandMean - a2 * rBar
        BigDecimal uclR = d4 * rBar
        BigDecimal lclR = d3 * rBar

        // 4) 判异规则（简化 Westgard）：规则1 单点超限 / 规则2 连续9点同侧 /
        //    规则5 连续3点中2点同侧超2σ / 规则8 连续8点在中心线两侧±1σ内（分层）
        //    注：Groovy/JDK8 下 List.drop(int,int) 不可用，窗口切片统一用 subList
        BigDecimal sigma = rBar / d2(n)
        List<Map> alarms = []
        List<BigDecimal> means = allMeans
        means.eachWithIndex { BigDecimal x, int i ->
            int pos = i + 1
            if (x > uclX || x < lclX) {
                alarms.add([rule: 'R1_OUT_OF_CONTROL', index: pos, groupKey: subgroupViews[i].groupKey,
                            message: "X-bar=${x} 超出控制限 [${CarpaiQcSupport.roundScale(lclX, 4)}, ${CarpaiQcSupport.roundScale(uclX, 4)}]"])
            }
            if (i >= 8 && means.subList(i - 8, i + 1).every { it > grandMean }) {
                alarms.add([rule: 'R2_NINE_ABOVE', index: pos, groupKey: subgroupViews[i].groupKey,
                            message: "连续9点位于中心线上方（${grandMean}）"])
            }
            if (i >= 8 && means.subList(i - 8, i + 1).every { it < grandMean }) {
                alarms.add([rule: 'R2_NINE_BELOW', index: pos, groupKey: subgroupViews[i].groupKey,
                            message: "连续9点位于中心线下方（${grandMean}）"])
            }
            if (i >= 2) {
                List<BigDecimal> window = means.subList(i - 2, i + 1)
                BigDecimal twoSigma = 2 * sigma
                if (window.count { it > grandMean + twoSigma } >= 2 ||
                        window.count { it < grandMean - twoSigma } >= 2) {
                    alarms.add([rule: 'R5_TWO_OF_THREE_BEYOND_2SIGMA', index: pos, groupKey: subgroupViews[i].groupKey,
                                message: "连续3点中2点超中心线 ±2σ"])
                }
            }
            if (i >= 7) {
                List<BigDecimal> window = means.subList(i - 7, i + 1)
                BigDecimal oneSigma = sigma
                if (window.every { Math.abs(it - grandMean) < oneSigma }) {
                    alarms.add([rule: 'R8_STRATIFICATION_8_WITHIN_1SIGMA', index: pos, groupKey: subgroupViews[i].groupKey,
                                message: "连续8点落在中心线 ±1σ 内（分层迹象）"])
                }
            }
        }

        return ok([metric: metric, itemName: itemName ?: null, facilityId: facilityId ?: null,
                   subgroupSize: n,
                   stats: [subgroups: allMeans.size(), samples: samples.size(),
                           grandMean: CarpaiQcSupport.roundScale(grandMean, 4),
                           rBar: CarpaiQcSupport.roundScale(rBar, 4),
                           sigma: sigma == null ? null : CarpaiQcSupport.roundScale(sigma, 4)],
                   controlLimits: [uclX: CarpaiQcSupport.roundScale(uclX, 4),
                                   lclX: CarpaiQcSupport.roundScale(lclX, 4),
                                   centerLine: CarpaiQcSupport.roundScale(grandMean, 4),
                                   uclR: CarpaiQcSupport.roundScale(uclR, 4),
                                   lclR: CarpaiQcSupport.roundScale(lclR, 4),
                                   centerR: CarpaiQcSupport.roundScale(rBar, 4)],
                   subgroups: subgroupViews,
                   alarms: alarms])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, MODULE())
        return fail(500, 50001, "MES SPC 控制图计算失败: ${e.message}")
    }
}

/** SPC 常量 d2(n)（子组极差均值与标准差换算，n=2..10）。 */
private BigDecimal d2(int n) {
    switch (n) {
        case 2: return new BigDecimal('1.128')
        case 3: return new BigDecimal('1.693')
        case 4: return new BigDecimal('2.059')
        case 5: return new BigDecimal('2.326')
        case 6: return new BigDecimal('2.534')
        case 7: return new BigDecimal('2.704')
        case 8: return new BigDecimal('2.847')
        case 9: return new BigDecimal('2.970')
        case 10: return new BigDecimal('3.078')
        default: throw new IllegalArgumentException("subgroupSize 允许 2-10: ${n}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 私有工具
// ──────────────────────────────────────────────────────────────────────

private String MODULE() {
    return CarpaiMesSupport.MODULE
}

/** data 内的 GString 若透传给 Jackson，会按 bean 反射走进 Groovy 元类并触发 JDK 模块封锁异常；
 *  servicedef OUT 校验只强转顶层标量，Map 内部原样透传，故在信封组装处统一清洗。 */
private Object sanitizeForJson(Object v) {
    if (v == null || v instanceof String || v instanceof Number || v instanceof Boolean) return v
    if (v instanceof GString) return v.toString()
    if (v instanceof Map) {
        Map out = new LinkedHashMap()
        ((Map) v).each { k, val -> out.put(String.valueOf(k), sanitizeForJson(val)) }
        return out
    }
    if (v instanceof Collection) {
        List out = []
        ((Collection) v).each { val -> out.add(sanitizeForJson(val)) }
        return out
    }
    return v.toString()
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: sanitizeForJson(data)]
}

private Map fail(int httpStatus, int code, String message, Map data = null) {
    Map result = new LinkedHashMap()
    result.put('code', code)
    result.put('message', message ?: 'error')
    result.put('httpResponseStatus', httpStatus)
    result.put('data', data != null ? sanitizeForJson(data) : null)
    return result
}

private Map authFail(String reason) {
    return fail(401, 40107, "MES 鉴权失败：${reason}")
}

private Map idemConflictFail() {
    return fail(409, 40917, '幂等键冲突：相同 Idempotency-Key 已绑定不同报文（重试须保持报文逐字节一致）')
}

private Map replayFail(GenericValue existing) {
    Map data = [isReplay: true,
                reportLogId: existing.getString('reportLogId'),
                reportType: existing.getString('reportType'),
                externalRefId: existing.getString('externalRefId'),
                firstProcessedTs: CarpaiMesSupport.formatMesTimestamp(existing.getTimestamp('createdDate')),
                conservationCheck: existing.getString('conservationStatus') ?: 'NA',
                responseCode: existing.getLong('responseCode') ?: 0L]
    return fail(409, 40917, 'MES-REPLAY 幂等重放：返回首次处理结果，不重复入账', data)
}

private String rawBodyText() {
    Object body = parameters.body
    return (body instanceof String) ? body : (body != null ? body.toString() : '')
}

private String headerIdemKey() {
    return CarpaiMesSupport.headerVal(parameters, 'Idempotency-Key')
}

private boolean isTrue(Object value) {
    if (value == null) return false
    if (value instanceof Boolean) return (Boolean) value
    return 'true'.equalsIgnoreCase(value.toString().trim())
}

private Map parseBody() {
    String raw = rawBodyText()
    if (!raw) return [:]
    Object parsed = new JsonSlurper().parseText(raw)
    if (!(parsed instanceof Map)) {
        throw new IllegalArgumentException('请求体必须是 JSON 对象')
    }
    return (Map) parsed
}

private List requireFields(Map payload, List fields) {
    return fields.findAll { payload.get(it) == null || ''.equals(payload.get(it)) }
}

private Timestamp parseTsSafe(Object value) {
    if (value == null) return null
    return CarpaiMesSupport.parseMesTimestamp(value.toString())
}

private Long toLongSafe(Object value, String field) {
    if (value == null) return null
    if (value instanceof Number) return ((Number) value).longValue()
    try {
        return Long.parseLong(value.toString().trim())
    } catch (Exception e) {
        throw new IllegalArgumentException("${field} 必须为整数: ${value}")
    }
}

private Map ensureSyncArchive(GenericValue workEffort, String woId, String initialDownloadStatus = 'EXTERNAL', String tenantPartyId = null) {
    GenericValue sync = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
            .where('workEffortId', workEffort.getString('workEffortId')).queryOne()
    Timestamp now = UtilDateTime.nowTimestamp()
    if (sync == null) {
        sync = delegator.makeValue('CarpaiMesWorkOrderSync', [
                syncId: delegator.getNextSeqId('CarpaiMesWorkOrderSync'),
                workEffortId: workEffort.getString('workEffortId'),
                woId: woId,
                productId: wegsProductId(workEffort.getString('workEffortId')),
                facilityId: workEffort.getString('facilityId'),
                quantityToProduce: workEffort.getBigDecimal('quantityToProduce'),
                mesStatus: CarpaiMesSupport.weprToMesStatus(workEffort.getString('currentStatusId')),
                ofbizStatusId: workEffort.getString('currentStatusId'),
                goodQtyTotal: BigDecimal.ZERO,
                scrapQtyTotal: BigDecimal.ZERO,
                reworkQtyTotal: BigDecimal.ZERO,
                downloadStatus: initialDownloadStatus,
                partyId: tenantPartyId,
                createdDate: now,
                updatedDate: now,
        ])
        delegator.create(sync)
        return [sync: sync, conflict: false]
    }
    // MES-TENANT-1：档案已有行但缺租户锚点时回填（历史行/实例级期建的档案）
    if (tenantPartyId && !sync.getString('partyId')) {
        sync.setString('partyId', tenantPartyId)
        sync.set('updatedDate', now)
        delegator.store(sync)
    }
    String existingWoId = sync.getString('woId')
    if (existingWoId && woId && existingWoId != woId) {
        return [sync: sync, conflict: true,
                conflictMessage: "工单映射冲突：档案 woId=${existingWoId} 与回传 woId=${woId} 不一致"]
    }
    if (!existingWoId && woId) {
        sync.setString('woId', woId)
        sync.set('updatedDate', now)
        delegator.store(sync)
    }
    return [sync: sync, conflict: false]
}

private void touchSync(GenericValue sync) {
    sync.set('lastReportTs', UtilDateTime.nowTimestamp())
    sync.set('updatedDate', UtilDateTime.nowTimestamp())
    delegator.store(sync)
}

private void markDownload(GenericValue sync, String status, String message) {
    sync.setString('downloadStatus', status)
    sync.set('lastDownloadTs', UtilDateTime.nowTimestamp())
    sync.setString('lastDownloadMessage', message)
    sync.set('updatedDate', UtilDateTime.nowTimestamp())
    delegator.store(sync)
}

private String wegsProductId(String workEffortId) {
    GenericValue wegs = EntityQuery.use(delegator).from('WorkEffortGoodStandard')
            .where([workEffortId: workEffortId, workEffortGoodStdTypeId: 'ROU_PROD_TEMPLATE'])
            .orderBy('-fromDate').queryFirst()
    return wegs?.getString('productId')
}

private Map checkIdempotency(String idemKey, String contentHash) {
    GenericValue existing = EntityQuery.use(delegator).from('CarpaiMesReport')
            .where('idempotencyKey', idemKey).queryFirst()
    if (existing == null) return [replay: false, conflict: false]
    if (existing.getString('contentHash') != contentHash) return [replay: false, conflict: true]
    existing.set('replayCount', (existing.getLong('replayCount') ?: 0L) + 1L)
    existing.set('lastReceivedTs', UtilDateTime.nowTimestamp())
    delegator.store(existing)
    return [replay: true, existing: existing]
}

private GenericValue insertReport(Map fields) {
    Timestamp now = UtilDateTime.nowTimestamp()
    Map values = new LinkedHashMap()
    values.put('reportLogId', delegator.getNextSeqId('CarpaiMesReport'))
    values.put('createdDate', now)
    values.put('lastReceivedTs', now)
    values.putAll(fields)
    GenericValue report = delegator.makeValue('CarpaiMesReport', values)
    delegator.create(report)
    return report
}

private GenericValue findInventoryItem(String productId, String lotId, String facilityId) {
    Map where = [productId: productId, facilityId: facilityId]
    if (lotId) where.lotId = lotId
    return EntityQuery.use(delegator).from('InventoryItem').where(where)
            .orderBy('-datetimeReceived').queryFirst()
}

private GenericValue findOrCreateInventoryItem(String productId, String lotId, String facilityId) {
    GenericValue item = findInventoryItem(productId, lotId, facilityId)
    if (item) return item
    // InventoryItem.lotId 存在外键 inv_item_lot：MES 回传的批次若未建档，先补 Lot 档案再建库存项
    if (lotId && !EntityQuery.use(delegator).from('Lot').where('lotId', lotId).queryOne()) {
        delegator.create(delegator.makeValue('Lot', [
                lotId: lotId,
                creationDate: UtilDateTime.nowTimestamp(),
                quantity: BigDecimal.ZERO,
        ]))
    }
    item = delegator.makeValue('InventoryItem', [
            inventoryItemId: delegator.getNextSeqId('InventoryItem'),
            inventoryItemTypeId: 'NON_SERIAL_INV_ITEM',
            productId: productId,
            lotId: lotId,
            facilityId: facilityId,
            statusId: 'INV_AVAILABLE',
            datetimeReceived: UtilDateTime.nowTimestamp(),
            quantityOnHandTotal: BigDecimal.ZERO,
            availableToPromiseTotal: BigDecimal.ZERO,
    ])
    delegator.create(item)
    return item
}

private Map postInventoryDelta(GenericValue item, BigDecimal delta, Timestamp effectiveDate, String workEffortId) {
    BigDecimal qohBefore = item.getBigDecimal('quantityOnHandTotal') ?: BigDecimal.ZERO
    BigDecimal atpBefore = item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO
    item.set('quantityOnHandTotal', qohBefore + delta)
    item.set('availableToPromiseTotal', atpBefore + delta)
    delegator.store(item)
    delegator.create(delegator.makeValue('InventoryItemDetail', [
            inventoryItemId: item.getString('inventoryItemId'),
            inventoryItemDetailSeqId: delegator.getNextSeqId('InventoryItemDetail'),
            effectiveDate: effectiveDate ?: UtilDateTime.nowTimestamp(),
            quantityOnHandDiff: delta,
            availableToPromiseDiff: delta,
            workEffortId: workEffortId,
            description: 'MES integration posting',
    ]))
    return [quantityOnHandBefore: qohBefore, quantityOnHandAfter: qohBefore + delta]
}

/** 完工落账：守恒对账 + 成品入库 + WorkEffort/档案状态推进。 */
private Map applyCompletion(GenericValue sync, GenericValue workEffort, BigDecimal fgQty, BigDecimal scrapQty,
                            BigDecimal reworkQty, Timestamp transactionDate, boolean postedToInventory, String lotId) {
    BigDecimal plan = sync.getBigDecimal('quantityToProduce') ?: workEffort.getBigDecimal('quantityToProduce')
    BigDecimal goodTotal = (sync.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO) + fgQty
    BigDecimal scrapTotal = (sync.getBigDecimal('scrapQtyTotal') ?: BigDecimal.ZERO) + scrapQty
    BigDecimal reworkTotal = (sync.getBigDecimal('reworkQtyTotal') ?: BigDecimal.ZERO) + reworkQty
    BigDecimal cumulative = goodTotal + scrapTotal + reworkTotal
    boolean deviation = plan != null && cumulative > plan
    String status = deviation ? 'DEVIATION' : 'OK'
    String message = deviation ? "MES-CONSERVATION 守恒偏差：累计产出(合格${goodTotal}+报废${scrapTotal}+返工${reworkTotal})=${cumulative} 超过计划量 ${plan}" : null

    String inventoryItemId = null
    String postMessage = null
    if (postedToInventory && fgQty > 0) {
        String productId = sync.getString('productId') ?: wegsProductId(sync.getString('workEffortId'))
        String facilityId = workEffort.getString('facilityId') ?: sync.getString('facilityId')
        if (!productId || !facilityId) {
            postMessage = 'MES-CONSERVATION 缺少 productId/facilityId，成品入库跳过'
        } else {
            GenericValue item = findOrCreateInventoryItem(productId, lotId, facilityId)
            if (item != null) {
                postInventoryDelta(item, fgQty, transactionDate, sync.getString('workEffortId'))
                inventoryItemId = item.getString('inventoryItemId')
            } else {
                postMessage = 'MES-CONSERVATION 无法定位/创建库存项，成品入库跳过'
            }
        }
    }

    boolean completed = plan != null && goodTotal + scrapTotal >= plan
    sync.set('goodQtyTotal', goodTotal)
    sync.set('scrapQtyTotal', scrapTotal)
    sync.set('reworkQtyTotal', reworkTotal)
    sync.set('lastReportTs', UtilDateTime.nowTimestamp())
    sync.set('updatedDate', UtilDateTime.nowTimestamp())
    sync.setString('mesStatus', completed ? 'COMPLETED' : CarpaiMesSupport.weprToMesStatus(workEffort.getString('currentStatusId')))
    sync.setString('ofbizStatusId', workEffort.getString('currentStatusId'))
    delegator.store(sync)
    if (completed && workEffort.getString('currentStatusId') != 'WEPR_COMPLETE') {
        workEffort.setString('currentStatusId', 'WEPR_COMPLETE')
        workEffort.set('actualCompletionDate', transactionDate)
        workEffort.set('quantityProduced', goodTotal)
        workEffort.set('quantityRejected', scrapTotal)
        delegator.store(workEffort)
    }
    return [status: status, message: message, deviation: deviation, completed: completed,
            inventoryItemId: inventoryItemId, postMessage: postMessage]
}

/** webhook wo.status.changed：同步档案 mesStatus 并回写 WorkEffort（不从 WEPR_COMPLETE 降级）。 */
private Map applyWebhookStatusChanged(Map body, Map eventPayload, String tenantPartyId = null) {
    String weId = eventPayload.workEffortId ?: body.resource
    if (!weId) return [applied: false, message: '无 workEffortId/resource，仅留痕']
    GenericValue workEffort = EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', weId).queryOne()
    if (!workEffort) return [applied: false, message: "WorkEffort 不存在：${weId}，仅留痕"]
    Map upsert = ensureSyncArchive(workEffort, eventPayload.woId, 'EXTERNAL', tenantPartyId)
    if (upsert.conflict) return [applied: false, message: upsert.conflictMessage]
    GenericValue sync = upsert.sync
    String mesStatus = eventPayload.woStatus
    if (!(mesStatus in CarpaiMesSupport.MES_WO_STATUSES)) {
        return [applied: false, message: "未知 woStatus=${mesStatus}，仅留痕"]
    }
    sync.setString('mesStatus', mesStatus)
    sync.set('updatedDate', UtilDateTime.nowTimestamp())
    delegator.store(sync)
    Map mesToWepr = ['RELEASED': 'WEPR_PLANNING', 'IN_PROGRESS': 'WEPR_IN_PROGRESS',
                     'COMPLETED': 'WEPR_COMPLETE', 'ON_HOLD': 'WEPR_ON_HOLD', 'SCRAPPED': 'WEPR_CANCELLED']
    String target = mesToWepr[mesStatus]
    if (target && workEffort.getString('currentStatusId') != target
            && workEffort.getString('currentStatusId') != 'WEPR_COMPLETE') {
        workEffort.setString('currentStatusId', target)
        delegator.store(workEffort)
    }
    return [applied: true, message: "mesStatus=${mesStatus} 已同步"]
}
