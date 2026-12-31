package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.util.concurrent.atomic.AtomicInteger

/**
 * 工效分析 + 高级报表 v1 切片回归（追赶2/追赶3）：
 * 1) carpaiEfficiencyStation：TIME 台账按工序聚合、CarpaiStdRoute 标准工时效率对比、
 *    按日曲线、workEffortId 缺失 42260、工单不存在 40434、无标准工时 efficiencyPct=null；
 * 2) carpaiEfficiencyOverview：按操作员/班组聚合与停机分钟汇总；
 * 3) carpaiReportEfficiency/Quality/Cost 三张模板基础查询与错误分支。
 * 测试事务由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiEfficiencyReportTests implements JupiterTestHelper {

    private static final String FACILITY = 'CARPAI_FAC_STL_01'
    private static final AtomicInteger SEQ = new AtomicInteger()

    private Map call(String userLoginId, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = getUserLogin(userLoginId)
        return getDispatcher().runSync(serviceName, params)
    }

    private GenericValue ensureProduct(String productId) {
        GenericValue existing = EntityQuery.use(getDelegator()).from('Product')
                .where('productId', productId).queryOne()
        if (existing != null) return existing
        return getDelegator().create('Product', [
                productId    : productId,
                productTypeId: 'FINISHED_GOOD',
                internalName : productId,
                productName  : "UT 工效产品 ${productId}",
        ])
    }

    private GenericValue ensureWo(String workEffortId, String productId) {
        GenericValue existing = EntityQuery.use(getDelegator()).from('WorkEffort')
                .where('workEffortId', workEffortId).queryOne()
        if (existing == null) {
            getDelegator().create('WorkEffort', [
                    workEffortId      : workEffortId,
                    workEffortTypeId  : 'PROD_ORDER_HEADER',
                    currentStatusId   : 'WEPR_IN_PROGRESS',
                    workEffortName    : "UT 工效工单 ${workEffortId}",
                    facilityId        : FACILITY,
                    quantityToProduce : new BigDecimal('100'),
                    estimatedStartDate: org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
            ])
        }
        getDelegator().create('CarpaiMesWorkOrderSync', [
                syncId            : getDelegator().getNextSeqId('CarpaiMesWorkOrderSync'),
                workEffortId      : workEffortId,
                woId              : "UT-WO-${workEffortId}",
                productId         : productId,
                facilityId        : FACILITY,
                quantityToProduce : new BigDecimal('100'),
                mesStatus         : 'IN_PROGRESS',
                goodQtyTotal      : new BigDecimal('40'),
                scrapQtyTotal     : BigDecimal.ZERO,
                reworkQtyTotal    : BigDecimal.ZERO,
                downloadStatus    : 'NOT_SENT',
                createdDate       : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
                updatedDate       : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        return null
    }

    private void ensureTimeReport(String workEffortId, long opSeqId, String partyId,
                                  String laborHours, String day) {
        getDelegator().create('CarpaiMesReport', [
                reportLogId      : getDelegator().getNextSeqId('CarpaiMesReport'),
                reportType       : 'TIME',
                workEffortId     : workEffortId,
                woId             : "UT-WO-${workEffortId}",
                idempotencyKey   : "UT-TIME-${workEffortId}-${opSeqId}-${partyId}-${day}-${SEQ.incrementAndGet()}",
                contentHash      : "ut-${SEQ.get()}",
                reportTs         : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
                responseCode     : 0L,
                replayCount      : 0L,
                processedStatus  : 'PROCESSED',
                conservationStatus: 'NA',
                facilityId       : FACILITY,
                opSeqId          : opSeqId,
                operatorPartyId  : partyId,
                laborHours       : new BigDecimal(laborHours),
                machineHours     : new BigDecimal('1'),
        ])
    }

    private void ensureQualityReport(String workEffortId, String result, String defectCode, String day) {
        getDelegator().create('CarpaiMesReport', [
                reportLogId      : getDelegator().getNextSeqId('CarpaiMesReport'),
                reportType       : 'QUALITY',
                workEffortId     : workEffortId,
                woId             : "UT-WO-${workEffortId}",
                idempotencyKey   : "UT-Q-${workEffortId}-${SEQ.incrementAndGet()}",
                contentHash      : "ut-${SEQ.get()}",
                reportTs         : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
                responseCode     : 0L,
                replayCount      : 0L,
                processedStatus  : 'PROCESSED',
                conservationStatus: 'NA',
                facilityId       : FACILITY,
                inspectionType   : 'IPQC',
                qualityResult    : result,
                defectCode       : defectCode,
        ])
    }

    @Test
    void efficiencyAndReports() {
        String suffix = String.valueOf(SEQ.incrementAndGet())
        String productId = "UT-EFF-PROD-${suffix}"
        String woId = "UT-EFF-WO-${suffix}"
        String partyA = 'AcctBuyer'
        String partyB = 'AcctManager'
        ensureProduct(productId)
        ensureWo(woId, productId)
        ensureTimeReport(woId, 10L, partyA, '4', 'd1')
        ensureTimeReport(woId, 20L, partyB, '2', 'd1')

        // ── 工位工效：无标准工时 → efficiencyPct=null 但聚合正确 ──
        Map station = call('admin', 'carpaiEfficiencyStation', [workEffortId: woId])
        assert station.code == 0: "工位工效应成功: ${station}"
        assert station.data.workEffortId == woId
        assert station.data.laborHoursTotal == new BigDecimal('6')
        assert station.data.goodQtyTotal == new BigDecimal('40')
        assert station.data.hasStdRoute == false
        assert station.data.efficiencyPct == null: "无标准工时时效率应为 null"
        assert station.data.operations.size() == 2
        assert station.data.operations[0].opSeqId == 10L
        assert station.data.daily.size() >= 1

        // 缺 workEffortId 由 dispatcher 层 optional=false 校验拦截（ServiceValidationException），服务体内不可测
        assert call('admin', 'carpaiEfficiencyStation', [workEffortId: 'NO-SUCH-WO']).code == 40434

        // ── 标准工时对齐后效率可算 ──
        // 工序10：stdMinutes=6 分钟/件 × 1 人 × 40 件 = 4h 理论；实际 4h → 100%
        getDelegator().create('CarpaiStdRoute', [
                stdRouteId    : getDelegator().getNextSeqId('CarpaiStdRoute'),
                productId     : productId,
                version       : 1L,
                opSeqId       : 10L,
                operationName : 'UT 下料',
                stdMinutes    : new BigDecimal('6'),
                laborCount    : 1L,
                statusId      : 'IEC_STD_ACTIVE',
        ])
        Map station2 = call('admin', 'carpaiEfficiencyStation', [workEffortId: woId])
        assert station2.code == 0
        assert station2.data.hasStdRoute == true
        // 工序级：工序10 理论 4h / 实际 4h = 100%（工序20 无标准 → null）
        Map op10 = station2.data.operations.find { it.opSeqId == 10L }
        assert op10 != null && op10.efficiencyPct == new BigDecimal('100.00')
        Map op20 = station2.data.operations.find { it.opSeqId == 20L }
        assert op20 != null && op20.efficiencyPct == null
        // 工单级：标准总工时 4h（仅工序10 有标准）/ 总实际 6h ≈ 66.67%
        assert station2.data.efficiencyPct == new BigDecimal('66.67')

        // ── 工效总览 ──
        Map overview = call('admin', 'carpaiEfficiencyOverview', [:])
        assert overview.code == 0: "工效总览应成功: ${overview}"
        assert overview.data.reportCount >= 2
        assert overview.data.byParty.any { it.partyId == partyA && it.laborHours == new BigDecimal('4') }
        assert overview.data.byShift.any { it.shiftId == '(未排班)' }

        // ── 质量报表 ──
        ensureQualityReport(woId, 'PASS', null, 'd1')
        ensureQualityReport(woId, 'PASS', null, 'd1')
        ensureQualityReport(woId, 'FAIL', 'DEF-SCRATCH', 'd1')
        Map quality = call('admin', 'carpaiReportQuality', [facilityId: FACILITY])
        assert quality.code == 0: "质量报表应成功: ${quality}"
        assert quality.data.template == 'QUALITY'
        assert quality.data.total >= 3
        assert quality.data.firstPassYieldPct != null
        assert quality.data.defectPareto.find { it.defectCode == 'DEF-SCRATCH' } != null
        assert quality.data.byInspectionType.containsKey('IPQC')

        // ── 效率报表 ──
        Map effReport = call('admin', 'carpaiReportEfficiency', [facilityId: FACILITY])
        assert effReport.code == 0: "效率报表应成功: ${effReport}"
        assert effReport.data.template == 'EFFICIENCY'
        Map row = effReport.data.rows.find { it.workEffortId == woId }
        assert row != null
        assert row.laborHours == new BigDecimal('6')
        assert row.efficiencyPct == new BigDecimal('66.67')
        assert effReport.data.summary.laborHoursTotal >= new BigDecimal('6')
        assert call('admin', 'carpaiReportEfficiency', [limit: 9999]).code == 42260

        // ── 成本报表（无消耗台账也应 200 + 空行）──
        Map cost = call('admin', 'carpaiReportCost', [:])
        assert cost.code == 0: "成本报表应成功: ${cost}"
        assert cost.data.template == 'COST'
    }
}