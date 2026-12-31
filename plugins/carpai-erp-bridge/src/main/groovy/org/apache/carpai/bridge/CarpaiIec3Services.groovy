/*
 * CarpAI IE 第三组服务：工位状态抽样 · OEE 线级下钻（日历化）· 标准成本差异自动对账 · 动作时间库
 * （管理端 REST /ie/v1/*，IE-COST-3，spec：.trae/specs/ie-cost-mapping/spec-ie-cost-3.md）。
 *
 * 服务分层（对应 servicedef/ie3-services.xml）：
 *   - 工位抽样：carpaiIec3RecordWorkstationSample / carpaiIec3ListWorkstationSamples
 *   - OEE 线级：carpaiIec3GetLineOee（日历化可用分钟，线级三因子）
 *   - 自动对账：carpaiIec3ReconcileCostVariance（实际侧自动取数 UPSERT CarpaiCostVariance）
 *   - 动作库  ：carpaiIec3SaveActionStd / carpaiIec3ListActionStds
 *
 * 鉴权：REST 层 auth=true（OFBiz JWT/Basic 会话）+ 服务层写权限校验（复用 CarpaiIecSupport.isIecWriter）。
 * 错误码（error-codes.md §2.20）：40315 非写权限、40446 产线不存在、40451 工位抽样不存在、
 *   40452 动作标准不存在、40925 actionCode 唯一键冲突、42267 参数非法（facility/product/
 *   varianceType 不存在或非法）、42270 OEE/对账窗口或数据非法、42271 抽样/动作标准参数非法、
 *   42272 对账实际侧无数据或标准侧不可推导。
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.math.RoundingMode
import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// 工位状态抽样
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec3RecordWorkstationSample() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可登记工位抽样')
    }
    try {
        String sampleId = parameters.sampleId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (sampleId) {
            row = EntityQuery.use(delegator).from('CarpaiWorkstationSample')
                    .where('sampleId', sampleId).queryOne()
            if (!row) {
                return fail(404, 40451, "工位抽样记录不存在：${sampleId}")
            }
        } else {
            String facilityId = parameters.facilityId?.toString()?.trim()
            if (!facilityId) {
                return fail(422, 42271, 'facilityId 必填（工位/设备）')
            }
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42267, "工厂/设备不存在：${facilityId}")
            }
            String sampleStatus = CarpaiIecSupport.normalizeUpper(parameters.sampleStatus)
            if (!sampleStatus || !(sampleStatus in CarpaiIecSupport.WS_SAMPLE_STATUSES)) {
                return fail(422, 42271, "sampleStatus 必填且非法（应为 ${CarpaiIecSupport.WS_SAMPLE_STATUSES.join('/')}）: ${parameters.sampleStatus}")
            }
            Timestamp sampleTime = CarpaiIecSupport.parseDateTime(parameters.sampleTime, 'sampleTime')
            if (sampleTime == null) {
                return fail(422, 42271, 'sampleTime 必填（抽样时刻）')
            }
            String lineId = parameters.lineId?.toString()?.trim() ?: null
            if (lineId &&
                    !EntityQuery.use(delegator).from('CarpaiManufacturingLine').where('lineId', lineId).queryOne()) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            String sampleType = CarpaiIecSupport.normalizeUpper(parameters.sampleType) ?: 'WS_SAMPLE_MANUAL'
            if (!(sampleType in CarpaiIecSupport.SAMPLE_TYPES)) {
                return fail(422, 42271, "sampleType 非法（应为 ${CarpaiIecSupport.SAMPLE_TYPES.join('/')}）: ${parameters.sampleType}")
            }
            row = delegator.makeValue('CarpaiWorkstationSample', [
                    sampleId          : delegator.getNextSeqId('CarpaiWorkstationSample'),
                    facilityId        : facilityId,
                    lineId            : lineId,
                    workEffortId      : parameters.workEffortId?.toString()?.trim() ?: null,
                    workerUserLogin   : parameters.workerUserLogin?.toString()?.trim() ?: null,
                    sampleStatus      : sampleStatus,
                    sampleType        : sampleType,
                    sampleTime        : sampleTime,
                    operatorUserLogin : parameters.operatorUserLogin?.toString()?.trim() ?: null,
                    remarks           : parameters.remarks?.toString() ?: null,
                    createdByUserLogin: userLoginId,
                    createdDate       : UtilDateTime.nowTimestamp(),
            ])
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiWorkstationSample', [sampleId: row.sampleId])
        boolean any = false
        if (parameters.facilityId?.toString()?.trim()) {
            String facId = parameters.facilityId.toString().trim()
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facId).queryOne()) {
                return fail(422, 42267, "工厂/设备不存在：${facId}")
            }
            update.set('facilityId', facId); any = true
        }
        if (parameters.lineId != null) {
            String lineId = parameters.lineId.toString().trim() ?: null
            if (lineId &&
                    !EntityQuery.use(delegator).from('CarpaiManufacturingLine').where('lineId', lineId).queryOne()) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            update.set('lineId', lineId); any = true
        }
        if (parameters.workEffortId != null) {
            update.set('workEffortId', parameters.workEffortId.toString().trim() ?: null); any = true
        }
        if (parameters.workerUserLogin != null) {
            update.set('workerUserLogin', parameters.workerUserLogin.toString().trim() ?: null); any = true
        }
        if (parameters.sampleStatus != null) {
            String sampleStatus = CarpaiIecSupport.normalizeUpper(parameters.sampleStatus)
            if (!(sampleStatus in CarpaiIecSupport.WS_SAMPLE_STATUSES)) {
                return fail(422, 42271, "sampleStatus 非法（应为 ${CarpaiIecSupport.WS_SAMPLE_STATUSES.join('/')}）: ${parameters.sampleStatus}")
            }
            update.set('sampleStatus', sampleStatus); any = true
        }
        if (parameters.sampleType != null) {
            String sampleType = CarpaiIecSupport.normalizeUpper(parameters.sampleType)
            if (!(sampleType in CarpaiIecSupport.SAMPLE_TYPES)) {
                return fail(422, 42271, "sampleType 非法（应为 ${CarpaiIecSupport.SAMPLE_TYPES.join('/')}）: ${parameters.sampleType}")
            }
            update.set('sampleType', sampleType); any = true
        }
        if (parameters.sampleTime != null) {
            Timestamp sampleTime = CarpaiIecSupport.parseDateTime(parameters.sampleTime, 'sampleTime')
            if (sampleTime == null) {
                return fail(422, 42271, 'sampleTime 必填（抽样时刻）')
            }
            update.set('sampleTime', sampleTime); any = true
        }
        if (parameters.operatorUserLogin != null) {
            update.set('operatorUserLogin', parameters.operatorUserLogin.toString().trim() ?: null); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiWorkstationSample')
                .where('sampleId', row.sampleId).queryOne()
        return ok([sample: CarpaiIecSupport.sampleView(row)], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42271, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "工位抽样保存失败: ${e.message}")
    }
}

Map carpaiIec3ListWorkstationSamples() {
    try {
        List conditions = []
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.lineId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('lineId', parameters.lineId.toString().trim()))
        }
        if (parameters.workEffortId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('workEffortId', parameters.workEffortId.toString().trim()))
        }
        if (parameters.sampleStatus?.toString()?.trim()) {
            String sampleStatus = CarpaiIecSupport.normalizeUpper(parameters.sampleStatus)
            if (!(sampleStatus in CarpaiIecSupport.WS_SAMPLE_STATUSES)) {
                return fail(422, 42271, "sampleStatus 非法（应为 ${CarpaiIecSupport.WS_SAMPLE_STATUSES.join('/')}）: ${parameters.sampleStatus}")
            }
            conditions.add(EntityCondition.makeCondition('sampleStatus', sampleStatus))
        }
        if (parameters.sampleType?.toString()?.trim()) {
            String sampleType = CarpaiIecSupport.normalizeUpper(parameters.sampleType)
            if (!(sampleType in CarpaiIecSupport.SAMPLE_TYPES)) {
                return fail(422, 42271, "sampleType 非法（应为 ${CarpaiIecSupport.SAMPLE_TYPES.join('/')}）: ${parameters.sampleType}")
            }
            conditions.add(EntityCondition.makeCondition('sampleType', sampleType))
        }
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru')
        if (windowFrom != null) {
            conditions.add(EntityCondition.makeCondition('sampleTime', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom))
        }
        if (windowThru != null) {
            conditions.add(EntityCondition.makeCondition('sampleTime', EntityOperator.LESS_THAN_EQUAL_TO, windowThru))
        }
        if (windowFrom != null && windowThru != null && !windowThru.after(windowFrom)) {
            return fail(422, 42271, '窗口非法：windowThru 必须晚于 windowFrom')
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiWorkstationSample')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('-sampleTime')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        for (GenericValue row in rows) {
            items.add(CarpaiIecSupport.sampleView(row))
        }
        // 状态聚合对当前过滤集（不分页，全量）按 sampleStatus 计数
        Map<String, Long> statusCounts = [:]
        long totalCount = total
        for (String status in CarpaiIecSupport.WS_SAMPLE_STATUSES) {
            List statusConds = new ArrayList(conditions)
            statusConds.add(EntityCondition.makeCondition('sampleStatus', status))
            long count = EntityQuery.use(delegator).from('CarpaiWorkstationSample')
                    .where(EntityCondition.makeCondition(statusConds, EntityOperator.AND)).queryCount()
            if (count > 0) {
                statusCounts.put(status, count)
            }
        }
        Map statusSummary = [:]
        for (String status in statusCounts.keySet().sort()) {
            long count = statusCounts.get(status)
            BigDecimal pct = totalCount > 0 ?
                    BigDecimal.valueOf(count).divide(BigDecimal.valueOf(totalCount), 4, RoundingMode.HALF_UP)
                            .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP) :
                    BigDecimal.ZERO
            statusSummary.put(status, [count: count, pct: pct])
        }
        BigDecimal workPct = totalCount > 0 && statusCounts.get('WS_SAMPLE_WORKING') != null ?
                BigDecimal.valueOf(statusCounts.get('WS_SAMPLE_WORKING')).divide(BigDecimal.valueOf(totalCount), 4, RoundingMode.HALF_UP)
                        .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP) :
                BigDecimal.ZERO
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex,
                   statusSummary: statusSummary, workPct: workPct])
    } catch (IllegalArgumentException e) {
        return fail(422, 42271, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "工位抽样查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// OEE 线级下钻（日历化可用分钟）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec3GetLineOee() {
    try {
        String lineId = parameters.lineId?.toString()?.trim()
        if (!lineId) {
            return fail(422, 42267, 'lineId 必填')
        }
        GenericValue line = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
                .where('lineId', lineId).queryOne()
        if (!line) {
            return fail(404, 40446, "产线不存在：${lineId}")
        }
        String facilityId = line.getString('facilityId')
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru') ?: now
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        if (windowFrom == null) {
            windowFrom = new Timestamp(now.getTime() - 7L * 24 * 60 * 60 * 1000)
        }
        if (!windowThru.after(windowFrom)) {
            return fail(422, 42270, 'OEE 窗口非法：windowThru 必须晚于 windowFrom')
        }
        // ① 时间开动率：1 − 停机并集/日历化可用分钟（FacilityCalendar→TechDataCalendar→周容量逐日折算）
        Map cal = CarpaiIecSupport.calendarAvailableMinutes(delegator, facilityId, windowFrom, windowThru)
        BigDecimal availableMinutes = cal.minutes
        if (availableMinutes <= BigDecimal.ZERO) {
            return fail(422, 42270, 'OEE 窗口可用分钟 ≤ 0，无法计算')
        }
        List conditions = [
                EntityCondition.makeCondition('facilityId', facilityId),
                EntityCondition.makeCondition('thruDate', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom),
                EntityCondition.makeCondition('fromDate', EntityOperator.LESS_THAN_EQUAL_TO, windowThru),
        ]
        List<GenericValue> raw = EntityQuery.use(delegator).from('CarpaiDowntime')
                .where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
                .queryList()
        List<Timestamp[]> clipped = []
        for (GenericValue row in raw) {
            Timestamp a = row.getTimestamp('fromDate')
            Timestamp b = row.getTimestamp('thruDate')
            if (a == null || b == null || !b.after(a)) {
                continue
            }
            if (a.before(windowFrom)) {
                a = windowFrom
            }
            if (b.after(windowThru)) {
                b = windowThru
            }
            if (b.after(a)) {
                clipped.add([a, b] as Timestamp[])
            }
        }
        BigDecimal downtimeMinutes = CarpaiIecSupport.unionMinutes(clipped)
        if (downtimeMinutes > availableMinutes) {
            downtimeMinutes = availableMinutes
        }
        BigDecimal runMinutes = availableMinutes.subtract(downtimeMinutes)
        BigDecimal availabilityPct = runMinutes.divide(availableMinutes, 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)

        // 窗口内该 facility 工单累计产量（lastReportTs 在窗口）
        BigDecimal goodQty = BigDecimal.ZERO
        BigDecimal scrapQty = BigDecimal.ZERO
        BigDecimal reworkQty = BigDecimal.ZERO
        List syncConds = [
                EntityCondition.makeCondition('facilityId', facilityId),
                EntityCondition.makeCondition('lastReportTs', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom),
                EntityCondition.makeCondition('lastReportTs', EntityOperator.LESS_THAN_EQUAL_TO, windowThru),
        ]
        List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where(EntityCondition.makeCondition(syncConds, EntityOperator.AND))
                .queryList()
        for (GenericValue sync in syncs) {
            goodQty = goodQty.add(sync.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO)
            scrapQty = scrapQty.add(sync.getBigDecimal('scrapQtyTotal') ?: BigDecimal.ZERO)
            reworkQty = reworkQty.add(sync.getBigDecimal('reworkQtyTotal') ?: BigDecimal.ZERO)
        }

        // ② 性能率：min(1, 合格/理论应产)；理论应产 = run ÷ Σ本线工序 CT（无 CT → 100 不计算）
        BigDecimal performancePct = new BigDecimal('100.00')
        boolean performanceComputed = false
        BigDecimal sumCT = BigDecimal.ZERO
        List<GenericValue> ops = EntityQuery.use(delegator).from('CarpaiLineOperation')
                .where('lineId', lineId).queryList()
        for (GenericValue op in ops) {
            if (op.getBigDecimal('cycleTimeStd') != null) {
                sumCT = sumCT.add(op.getBigDecimal('cycleTimeStd'))
            }
        }
        if (sumCT > BigDecimal.ZERO && runMinutes > BigDecimal.ZERO) {
            BigDecimal theoretical = runMinutes.divide(sumCT, 6, RoundingMode.HALF_UP)
            BigDecimal perf = goodQty.divide(theoretical, 6, RoundingMode.HALF_UP)
            if (perf.compareTo(BigDecimal.ONE) > 0) {
                perf = BigDecimal.ONE
            }
            performancePct = perf.multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)
            performanceComputed = true
        }

        // ③ 良率：good/(good+scrap+rework)
        BigDecimal producedTotal = goodQty.add(scrapQty).add(reworkQty)
        if (producedTotal <= BigDecimal.ZERO) {
            return fail(422, 42270, "OEE 良率不可计算：窗口内 facility ${facilityId} 无产量数据（good+scrap+rework=0）")
        }
        BigDecimal qualityPct = goodQty.divide(producedTotal, 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)

        // OEE = 三因子乘积
        BigDecimal oeePct = availabilityPct.multiply(performancePct).multiply(qualityPct)
                .divide(new BigDecimal('10000'), 4, RoundingMode.HALF_UP)
        return ok([lineId             : lineId,
                   facilityId         : facilityId,
                   windowFrom         : windowFrom,
                   windowThru         : windowThru,
                   availableMinutes   : availableMinutes,
                   downtimeMinutes    : downtimeMinutes,
                   runMinutes         : runMinutes,
                   goodQty            : goodQty,
                   scrapQty           : scrapQty,
                   reworkQty          : reworkQty,
                   availabilityPct    : availabilityPct,
                   performancePct     : performancePct,
                   performanceComputed: performanceComputed,
                   qualityPct         : qualityPct,
                   oeePct             : oeePct,
                   calendarConfigured : cal.configured])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "线级 OEE 计算失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 标准成本差异自动对账（实际侧自动取数）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec3ReconcileCostVariance() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可执行差异对账')
    }
    try {
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42267, 'productId 必填')
        }
        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(422, 42267, "产品不存在：${productId}")
        }
        String varianceType = CarpaiIecSupport.normalizeUpper(parameters.varianceType)
        if (!varianceType || !(varianceType in CarpaiIecSupport.VARIANCE_TYPES)) {
            return fail(422, 42267, "varianceType 非法（应为 ${CarpaiIecSupport.VARIANCE_TYPES.join('/')}）: ${parameters.varianceType}")
        }
        String workEffortId = parameters.workEffortId?.toString()?.trim() ?: null
        if (workEffortId &&
                !EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', workEffortId).queryOne()) {
            return fail(422, 42267, "工单不存在：${workEffortId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru') ?: now
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        if (windowFrom == null) {
            windowFrom = new Timestamp(now.getTime() - 30L * 24 * 60 * 60 * 1000)
        }
        if (!windowThru.after(windowFrom)) {
            return fail(422, 42267, '窗口非法：windowThru 必须晚于 windowFrom')
        }
        BigDecimal stdAmountIn = CarpaiIecSupport.toBigDecimal(parameters.stdAmount, 'stdAmount')
        BigDecimal stdQtyIn = CarpaiIecSupport.toBigDecimal(parameters.stdQty, 'stdQty')
        BigDecimal rateActualIn = CarpaiIecSupport.toBigDecimal(parameters.rateActual, 'rateActual')
        Timestamp asOfDate = CarpaiIecSupport.parseDateTime(parameters.asOfDate, 'asOfDate') ?: UtilDateTime.nowTimestamp()

        // ── 实际侧自动取数（按类型） ──
        BigDecimal actualAmount
        BigDecimal stdAmount
        BigDecimal actualHours = null
        BigDecimal stdHours = null
        BigDecimal rateStd = null
        BigDecimal rateActual = null
        Map sources = [:]
        BigDecimal qty = null
        if (varianceType == 'MATERIAL_PRICE' || varianceType == 'MATERIAL_QTY') {
            // qty = Σ CarpaiMesBatchIssue(postStatus='POSTED') 窗口无关（消耗即已发生）
            List issueConds = [
                    EntityCondition.makeCondition('postStatus', 'POSTED'),
                    EntityCondition.makeCondition('productId', productId),
            ]
            if (workEffortId) {
                issueConds.add(EntityCondition.makeCondition('workEffortId', workEffortId))
            }
            List<GenericValue> issues = EntityQuery.use(delegator).from('CarpaiMesBatchIssue')
                    .where(EntityCondition.makeCondition(issueConds, EntityOperator.AND)).queryList()
            qty = BigDecimal.ZERO
            for (GenericValue issue in issues) {
                qty = qty.add(issue.getBigDecimal('quantity') ?: BigDecimal.ZERO)
            }
            if (qty <= BigDecimal.ZERO) {
                return fail(422, 42272, "对账不可计算：无已 POSTED 物料消耗（CarpaiMesBatchIssue）：product=${productId}" +
                        (workEffortId ? " workEffort=${workEffortId}" : ''))
            }
            // actualUnit = 最新 CarpaiCostSnapshot(PURCHASE/LANDED) 加权均价
            // 多条件合并为单个 EntityCondition（EntityQuery.where 每次调用覆盖上一次条件）
            List<GenericValue> snapshots = EntityQuery.use(delegator).from('CarpaiCostSnapshot')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('productId', productId),
                            EntityCondition.makeCondition('costDomain', EntityOperator.IN, ['PURCHASE', 'LANDED'])],
                            EntityOperator.AND))
                    .orderBy('-createdDate').queryList()
            BigDecimal actualUnit = snapshots ? snapshots.first().getBigDecimal('weightedAvgUnitCost') : null
            if (actualUnit == null) {
                return fail(422, 42272, "对账不可计算：缺实际单价（CarpaiCostSnapshot PURCHASE/LANDED 最新加权均价）：product=${productId}")
            }
            // stdUnit = CostComponent material 型（EST_STD_MAT_COST 优先，否则最新 fromDate）
            BigDecimal stdUnit = resolveStdMaterialUnitCost(productId)
            if (stdUnit == null) {
                return fail(422, 42272, "对账不可计算：缺标准价（CostComponent material 型）：product=${productId}，可显式传 stdAmount 兜底")
            }
            sources.put('actualFrom', 'CarpaiMesBatchIssue(POSTED qty) × CarpaiCostSnapshot(最新 PURCHASE/LANDED 加权均价)')
            sources.put('stdFrom', 'CostComponent(material 型) × ' + (varianceType == 'MATERIAL_PRICE' ? '实际qty' : '标准qty'))
            sources.put('qty', qty)
            if (varianceType == 'MATERIAL_PRICE') {
                actualAmount = qty.multiply(actualUnit).setScale(2, RoundingMode.HALF_UP)
                stdAmount = qty.multiply(stdUnit).setScale(2, RoundingMode.HALF_UP)
            } else {
                BigDecimal stdQty = stdQtyIn
                if (stdQty == null && workEffortId) {
                    stdQty = EntityQuery.use(delegator).from('WorkEffort')
                            .where('workEffortId', workEffortId).queryOne()?.getBigDecimal('quantityProduced')
                }
                if (stdQty == null) {
                    return fail(422, 42272, "对账不可计算：MATERIAL_QTY 需传 stdQty 或带 workEffortId（取 quantityProduced）")
                }
                actualAmount = qty.multiply(stdUnit).setScale(2, RoundingMode.HALF_UP)
                stdAmount = stdQty.multiply(stdUnit).setScale(2, RoundingMode.HALF_UP)
                sources.put('stdQty', stdQty)
            }
        } else if (varianceType == 'LABOR_RATE' || varianceType == 'LABOR_EFF') {
            // workEffortIds：显式传入优先；否则经 CarpaiMesWorkOrderSync by productId
            List<String> effortIds = []
            if (workEffortId) {
                effortIds.add(workEffortId)
            } else {
                List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                        .where('productId', productId).queryList()
                effortIds = syncs.collect { it.getString('workEffortId') }
            }
            if (effortIds.isEmpty()) {
                return fail(422, 42272, "对账不可计算：无工时归因工单（传 workEffortId 或补 CarpaiMesWorkOrderSync）：product=${productId}")
            }
            // actualHours = Σ CarpaiMesReport(TIME, 窗口) laborHours
            List rptConds = [
                    EntityCondition.makeCondition('reportType', 'TIME'),
                    EntityCondition.makeCondition('workEffortId', EntityOperator.IN, effortIds),
                    EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom),
                    EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL_TO, windowThru),
            ]
            List<GenericValue> reports = EntityQuery.use(delegator).from('CarpaiMesReport')
                    .where(EntityCondition.makeCondition(rptConds, EntityOperator.AND)).queryList()
            actualHours = BigDecimal.ZERO
            for (GenericValue report in reports) {
                actualHours = actualHours.add(report.getBigDecimal('laborHours') ?: BigDecimal.ZERO)
            }
            if (actualHours <= BigDecimal.ZERO) {
                return fail(422, 42272, "对账不可计算：窗口内无工时回传（CarpaiMesReport TIME）：workEfforts=${effortIds.join(',')}")
            }
            // stdRate = 首条 ACTIVE 标准路线 ratePerHour
            // 注意：EntityQuery.where(...) 每次调用会覆盖上一次条件，多条件必须合并为一个 EntityCondition
            List<GenericValue> stdOps = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('productId', productId),
                            EntityCondition.makeCondition('statusId', 'IEC_STD_ACTIVE')],
                            EntityOperator.AND))
                    .orderBy('opSeqId').queryList()
            if (stdOps.isEmpty()) {
                return fail(422, 42272, "对账不可计算：产品 ${productId} 无 ACTIVE 标准路线（CarpaiStdRoute），标准费率/小时不可推导")
            }
            rateStd = stdOps.first().getBigDecimal('ratePerHour')
            if (rateStd == null) {
                return fail(422, 42272, "对账不可计算：ACTIVE 标准路线缺 ratePerHour：product=${productId}")
            }
            rateActual = rateActualIn != null ? rateActualIn : rateStd
            // 注意：sources 值必须用字符串拼接（GString 序列化会触发 Jackson 反射异常）
            sources.put('actualFrom', 'CarpaiMesReport(TIME, 窗口内 ΣlaborHours=' + actualHours + 'h)')
            sources.put('stdFrom', 'CarpaiStdRoute(ACTIVE 首条 ratePerHour=' + rateStd + ')')
            sources.put('hours', actualHours)
            if (varianceType == 'LABOR_RATE') {
                actualAmount = actualHours.multiply(rateActual).setScale(2, RoundingMode.HALF_UP)
                stdAmount = actualHours.multiply(rateStd).setScale(2, RoundingMode.HALF_UP)
            } else {
                stdHours = deriveStdHours(productId, workEffortId)
                if (stdHours == null || stdHours <= BigDecimal.ZERO) {
                    return fail(422, 42272, "对账不可计算：LABOR_EFF 标准小时不可推导（无 ACTIVE 路线 stdMinutes 或工单无产量）")
                }
                actualAmount = actualHours.multiply(rateStd).setScale(2, RoundingMode.HALF_UP)
                stdAmount = stdHours.multiply(rateStd).setScale(2, RoundingMode.HALF_UP)
            }
        } else {
            // OVERHEAD：Σ AcctgTransEntry（workEffort 关联 + 窗口内 + 借方）
            List<String> transIds = []
            List<GenericValue> transList = EntityQuery.use(delegator).from('AcctgTrans')
                    .where('workEffortId', workEffortId ?: '___NONE___').queryList()
            for (GenericValue trans in transList) {
                Timestamp transDate = trans.getTimestamp('transactionDate')
                if (transDate != null && !transDate.before(windowFrom) && !transDate.after(windowThru)) {
                    transIds.add(trans.getString('acctgTransId'))
                }
            }
            BigDecimal actualSum = BigDecimal.ZERO
            if (transIds) {
                List<GenericValue> entries = EntityQuery.use(delegator).from('AcctgTransEntry')
                        .where(EntityCondition.makeCondition('acctgTransId', EntityOperator.IN, transIds))
                        .where('debitCreditFlag', 'D').queryList()
                for (GenericValue entry in entries) {
                    actualSum = actualSum.add(entry.getBigDecimal('amount') ?: BigDecimal.ZERO)
                }
            }
            if (actualSum <= BigDecimal.ZERO) {
                return fail(422, 42272, "对账不可计算：窗口内无借方费用分录（AcctgTrans/AcctgTransEntry，workEffort 关联）：" +
                        (workEffortId ? "workEffort=${workEffortId}" : '未传 workEffortId'))
            }
            actualAmount = actualSum.setScale(2, RoundingMode.HALF_UP)
            sources.put('actualFrom', 'AcctgTransEntry(workEffort 关联+窗口+借方) Σamount')
            stdAmount = stdAmountIn
            if (stdAmount == null) {
                stdAmount = resolveStdOverheadCost(productId, workEffortId)
                if (stdAmount == null) {
                    return fail(422, 42272, "对账不可计算：OVERHEAD 标准额不可推导（缺 CostComponent overhead 型），请显式传 stdAmount")
                }
                sources.put('stdFrom', 'CostComponent(overhead 型)')
            } else {
                sources.put('stdFrom', 'stdAmount 显式传入')
            }
        }
        // MATERIAL 类型 stdAmount 显式传入时优先
        if (stdAmountIn != null) {
            sources.put('stdFrom', 'stdAmount 显式传入（优先于推导）')
            stdAmount = stdAmountIn
        }
        if (stdAmount < BigDecimal.ZERO) {
            return fail(422, 42267, 'stdAmount 不能为负数')
        }
        BigDecimal amount = actualAmount.subtract(stdAmount).setScale(2, RoundingMode.HALF_UP)

        // UPSERT 唯一键 (workEffortId, productId, varianceType)，存在则覆盖重算
        // 多条件合并为单个 EntityCondition（EntityQuery.where 每次调用覆盖上一次条件）
        List<GenericValue> existingList = EntityQuery.use(delegator).from('CarpaiCostVariance')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('productId', productId),
                        EntityCondition.makeCondition('varianceType', varianceType)],
                        EntityOperator.AND))
                .queryList()
        GenericValue existing = null
        for (GenericValue row in existingList) {
            if ((row.getString('workEffortId') ?: '') == (workEffortId ?: '')) {
                existing = row
                break
            }
        }
        GenericValue row
        boolean recalculated = false
        if (existing) {
            recalculated = true
            GenericValue update = delegator.makeValue('CarpaiCostVariance', [varianceId: existing.varianceId])
            update.set('actualAmount', actualAmount)
            update.set('stdAmount', stdAmount)
            update.set('amount', amount)
            update.set('asOfDate', asOfDate)
            if (actualHours != null) {
                update.set('actualHours', actualHours)
            }
            if (stdHours != null) {
                update.set('stdHours', stdHours)
            }
            if (rateStd != null) {
                update.set('rateStd', rateStd)
            }
            if (rateActual != null) {
                update.set('rateActual', rateActual)
            }
            if (parameters.remarks != null) {
                update.set('remarks', parameters.remarks.toString())
            }
            update.store()
            row = EntityQuery.use(delegator).from('CarpaiCostVariance')
                    .where('varianceId', existing.varianceId).queryOne()
        } else {
            row = delegator.makeValue('CarpaiCostVariance', [
                    varianceId  : delegator.getNextSeqId('CarpaiCostVariance'),
                    productId   : productId,
                    workEffortId: workEffortId,
                    varianceType: varianceType,
                    stdAmount   : stdAmount,
                    actualAmount: actualAmount,
                    amount      : amount,
                    asOfDate    : asOfDate,
            ])
            if (actualHours != null) {
                row.set('actualHours', actualHours)
            }
            if (stdHours != null) {
                row.set('stdHours', stdHours)
            }
            if (rateStd != null) {
                row.set('rateStd', rateStd)
            }
            if (rateActual != null) {
                row.set('rateActual', rateActual)
            }
            if (parameters.remarks != null) {
                row.set('remarks', parameters.remarks.toString())
            }
            row.set('createdByUserLogin', userLoginId)
            row.set('createdDate', UtilDateTime.nowTimestamp())
            row.create()
        }
        return ok([variance: varianceView(row), recalculated: recalculated, sources: sources],
                recalculated ? 200 : 201)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "成本差异对账失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 动作时间库（MTM/MOD 式）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec3SaveActionStd() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可维护动作标准')
    }
    try {
        String actionStdId = parameters.actionStdId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (actionStdId) {
            row = EntityQuery.use(delegator).from('CarpaiActionStd')
                    .where('actionStdId', actionStdId).queryOne()
            if (!row) {
                return fail(404, 40452, "动作标准不存在：${actionStdId}")
            }
        } else {
            String actionCode = parameters.actionCode?.toString()?.trim()
            BigDecimal standardTime = CarpaiIecSupport.toBigDecimal(parameters.standardTime, 'standardTime')
            if (!actionCode) {
                return fail(422, 42271, 'actionCode 必填（MTM/MOD 动作码）')
            }
            if (standardTime == null || standardTime <= BigDecimal.ZERO) {
                return fail(422, 42271, "standardTime 必填且必须为正数（分钟/次）: ${parameters.standardTime}")
            }
            if (EntityQuery.use(delegator).from('CarpaiActionStd')
                    .where('actionCode', actionCode).queryCount() > 0) {
                return fail(409, 40925, "动作标准冲突：actionCode=${actionCode} 已存在")
            }
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId) ?: 'ACTION_STD_ACTIVE'
            if (!(statusId in CarpaiIecSupport.ACTION_STD_STATUSES)) {
                return fail(422, 42271, "statusId 非法（应为 ${CarpaiIecSupport.ACTION_STD_STATUSES.join('/')}）: ${parameters.statusId}")
            }
            Long unitCount = CarpaiIecSupport.toLong(parameters.unitCount, 'unitCount') ?: 1L
            if (unitCount <= 0L) {
                return fail(422, 42271, "unitCount 必须为正整数: ${parameters.unitCount}")
            }
            row = delegator.makeValue('CarpaiActionStd', [
                    actionStdId       : delegator.getNextSeqId('CarpaiActionStd'),
                    actionCode        : actionCode,
                    actionName        : parameters.actionName?.toString()?.trim() ?: actionCode,
                    standardTime      : standardTime,
                    unitCount         : unitCount,
                    actionGroup       : parameters.actionGroup?.toString()?.trim() ?: null,
                    statusId          : statusId,
                    remarks           : parameters.remarks?.toString() ?: null,
                    createdByUserLogin: userLoginId,
                    createdDate       : UtilDateTime.nowTimestamp(),
            ])
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiActionStd', [actionStdId: row.actionStdId])
        boolean any = false
        if (parameters.actionName?.toString()?.trim()) {
            update.set('actionName', parameters.actionName.toString().trim()); any = true
        }
        if (parameters.standardTime != null) {
            BigDecimal standardTime = CarpaiIecSupport.toBigDecimal(parameters.standardTime, 'standardTime')
            if (standardTime == null || standardTime <= BigDecimal.ZERO) {
                return fail(422, 42271, "standardTime 必须为正数（分钟/次）: ${parameters.standardTime}")
            }
            update.set('standardTime', standardTime); any = true
        }
        if (parameters.unitCount != null) {
            Long unitCount = CarpaiIecSupport.toLong(parameters.unitCount, 'unitCount')
            if (unitCount == null || unitCount <= 0L) {
                return fail(422, 42271, "unitCount 必须为正整数: ${parameters.unitCount}")
            }
            update.set('unitCount', unitCount); any = true
        }
        if (parameters.actionGroup != null) {
            update.set('actionGroup', parameters.actionGroup.toString().trim() ?: null); any = true
        }
        if (parameters.statusId != null) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.ACTION_STD_STATUSES)) {
                return fail(422, 42271, "statusId 非法（应为 ${CarpaiIecSupport.ACTION_STD_STATUSES.join('/')}）: ${parameters.statusId}")
            }
            update.set('statusId', statusId); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiActionStd')
                .where('actionStdId', row.actionStdId).queryOne()
        return ok([actionStd: CarpaiIecSupport.actionStdView(row)], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42271, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "动作标准保存失败: ${e.message}")
    }
}

Map carpaiIec3ListActionStds() {
    try {
        // actionStdId 单查（REST /action-stds/{actionStdId} 复用本服务）
        String singleId = parameters.actionStdId?.toString()?.trim()
        if (singleId) {
            GenericValue row = EntityQuery.use(delegator).from('CarpaiActionStd')
                    .where('actionStdId', singleId).queryOne()
            if (!row) {
                return fail(404, 40452, "动作标准不存在：${singleId}")
            }
            return ok([items: [CarpaiIecSupport.actionStdView(row)], count: 1L,
                       pageSize: 1, pageIndex: 1L])
        }
        // actionCode 单查（不存在 40452）
        String actionCode = parameters.actionCode?.toString()?.trim()
        if (actionCode) {
            GenericValue row = EntityQuery.use(delegator).from('CarpaiActionStd')
                    .where('actionCode', actionCode).queryOne()
            if (!row) {
                return fail(404, 40452, "动作标准不存在：actionCode=${actionCode}")
            }
            return ok([items: [CarpaiIecSupport.actionStdView(row)], count: 1L,
                       pageSize: 1, pageIndex: 1L])
        }
        List conditions = []
        if (parameters.actionGroup?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('actionGroup', parameters.actionGroup.toString().trim()))
        }
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.ACTION_STD_STATUSES)) {
                return fail(422, 42271, "statusId 非法（应为 ${CarpaiIecSupport.ACTION_STD_STATUSES.join('/')}）: ${parameters.statusId}")
            }
            conditions.add(EntityCondition.makeCondition('statusId', statusId))
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiActionStd')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('actionCode')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        for (GenericValue row in rows) {
            items.add(CarpaiIecSupport.actionStdView(row))
        }
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex])
    } catch (IllegalArgumentException e) {
        return fail(422, 42271, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "动作标准查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 私有辅助（脚本内方法；delegator/parameters 由 OFBiz Groovy 引擎绑定；
// 注意：脚本顶层字段仅 run() 可见，故日志模块名/枚举常量统一放 CarpaiIecSupport）
// ──────────────────────────────────────────────────────────────────────
private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

/**
 * 标准物料单价推导：CostComponent(productId, costComponentTypeId 含 MAT) 最新一条 cost。
 * EST_STD_MAT_COST 优先，其余 material 型按 fromDate 取最新。
 */
private BigDecimal resolveStdMaterialUnitCost(String productId) {
    List<GenericValue> comps = EntityQuery.use(delegator).from('CostComponent')
            .where('productId', productId).queryList()
    List<GenericValue> materialComps = []
    for (GenericValue comp in comps) {
        String typeId = comp.getString('costComponentTypeId')
        if (typeId && typeId.toUpperCase().contains('MAT')) {
            materialComps.add(comp)
        }
    }
    if (materialComps.isEmpty()) {
        return null
    }
    GenericValue stdType = null
    GenericValue latest = null
    for (GenericValue comp in materialComps) {
        if (comp.getString('costComponentTypeId') == 'EST_STD_MAT_COST') {
            stdType = comp
        }
        if (latest == null || (comp.getTimestamp('fromDate') != null &&
                latest.getTimestamp('fromDate') != null &&
                comp.getTimestamp('fromDate').after(latest.getTimestamp('fromDate')))) {
            latest = comp
        }
    }
    GenericValue chosen = stdType != null ? stdType : latest
    return chosen?.getBigDecimal('cost')
}

/**
 * 标准制造费用推导：CostComponent(productId|workEffortId, costComponentTypeId 含 OVERHEAD) 最新一条 cost。
 */
private BigDecimal resolveStdOverheadCost(String productId, String workEffortId) {
    List<GenericValue> comps = EntityQuery.use(delegator).from('CostComponent')
            .where('productId', productId).queryList()
    if (workEffortId) {
        List<GenericValue> effortComps = EntityQuery.use(delegator).from('CostComponent')
                .where('workEffortId', workEffortId).queryList()
        for (GenericValue comp in effortComps) {
            if (!comps.contains(comp)) {
                comps.add(comp)
            }
        }
    }
    GenericValue latest = null
    for (GenericValue comp in comps) {
        String typeId = comp.getString('costComponentTypeId')
        if (typeId && typeId.toUpperCase().contains('OVERHEAD')) {
            if (latest == null || (comp.getTimestamp('fromDate') != null &&
                    latest.getTimestamp('fromDate') != null &&
                    comp.getTimestamp('fromDate').after(latest.getTimestamp('fromDate')))) {
                latest = comp
            }
        }
    }
    return latest?.getBigDecimal('cost')
}

/**
 * LABOR_EFF 标准小时推导（同 IEC-2）：ACTIVE 路线标准件时（Σ stdMinutes×laborCount / 60 小时/件）× 产量。
 * 带 workEffortId 时取该工单 quantityProduced；无工单时按单件标准小时返回（产量=1）。
 */
private BigDecimal deriveStdHours(String productId, String workEffortId) {
    // 多条件合并为单个 EntityCondition（EntityQuery.where 每次调用覆盖上一次条件）
    List<GenericValue> stdOps = EntityQuery.use(delegator).from('CarpaiStdRoute')
            .where(EntityCondition.makeCondition([
                    EntityCondition.makeCondition('productId', productId),
                    EntityCondition.makeCondition('statusId', 'IEC_STD_ACTIVE')],
                    EntityOperator.AND)).queryList()
    if (stdOps.isEmpty()) {
        return null
    }
    BigDecimal minutesPerPiece = BigDecimal.ZERO
    for (GenericValue op in stdOps) {
        BigDecimal minutes = op.getBigDecimal('stdMinutes') ?: BigDecimal.ZERO
        long laborCount = op.getLong('laborCount') ?: 1L
        minutesPerPiece = minutesPerPiece.add(minutes.multiply(new BigDecimal(laborCount)))
    }
    BigDecimal produced = BigDecimal.ONE
    if (workEffortId) {
        GenericValue effort = EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', workEffortId).queryOne()
        produced = effort?.getBigDecimal('quantityProduced') ?: BigDecimal.ZERO
    }
    return minutesPerPiece.multiply(produced).divide(new BigDecimal('60'), 6, RoundingMode.HALF_UP)
}

/** 成本差异视图。 */
private Map varianceView(GenericValue row) {
    if (row == null) {
        return null
    }
    return [
            varianceId  : row.varianceId,
            productId   : row.productId,
            workEffortId: row.workEffortId,
            varianceType: row.varianceType,
            stdAmount   : row.stdAmount,
            actualAmount: row.actualAmount,
            stdHours    : row.stdHours,
            actualHours : row.actualHours,
            rateStd     : row.rateStd,
            rateActual  : row.rateActual,
            amount      : row.amount,
            asOfDate    : row.asOfDate,
            remarks     : row.remarks,
            createdByUserLogin: row.createdByUserLogin,
            createdDate : row.createdDate,
    ]
}
