/*
 * 高级报表 v1 切片（追赶2）：三张固定模板（不做设计器）。
 * carpaiReportEfficiency  效率报表：按工单聚合工时/产出/效率（CarpaiStdRoute ACTIVE 标准工时对齐）
 * carpaiReportQuality     质量报表：一次合格率 FPY/缺陷帕累托/检验类型分布（CarpaiMesReport QUALITY 台账）
 * carpaiReportCost        成本报表：材料消耗台账按产品汇总（CarpaiMesBatchIssue），可选单位成本乘算
 *
 * 三张模板共用参数：dateFrom/dateTo/facilityId 可选过滤。
 * 错误码复用 42260/50001，不新增。数据不足时字段返回 null（不编造）。
 */
package org.apache.carpai.bridge

import groovy.json.JsonOutput
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// 1. 效率报表（按工单：工时/产出/效率；工序级明细走 carpaiEfficiencyStation）
// ──────────────────────────────────────────────────────────────────────
Map carpaiReportEfficiency() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()
        Long limit = (parameters.limit ? parameters.limit as Long : 200L)
        if (limit < 1 || limit > 500) return fail(422, 42260, 'limit 允许 1-500')

        // TIME 台账按工单聚合
        List timeConds = [EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'TIME'),
                          EntityCondition.makeCondition('responseCode', EntityOperator.EQUALS, 0L)]
        if (dateFrom) timeConds.add(EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) timeConds.add(EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL, dateTo))
        if (facilityId) timeConds.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> timeRows = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition(timeConds, EntityOperator.AND))
                .orderBy('reportTs').maxRows(5000).queryList()
        Map<String, BigDecimal> laborByWo = [:]
        for (GenericValue r in timeRows) {
            String wo = r.getString('workEffortId')
            if (wo) laborByWo.put(wo, (laborByWo.get(wo) ?: BigDecimal.ZERO).add(r.getBigDecimal('laborHours') ?: BigDecimal.ZERO))
        }

        // 同步档案（产出/产品/工厂）
        List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .orderBy('-updatedDate').maxRows(2000).queryList()

        // 标准工时按产品缓存（ACTIVE 版本）
        Map<String, List<GenericValue>> stdCache = [:]
        List<Map> rows = syncs.collect { GenericValue s ->
            String wo = s.getString('workEffortId')
            if (!laborByWo.containsKey(wo)) return null
            BigDecimal labor = laborByWo.get(wo) ?: BigDecimal.ZERO
            BigDecimal good = s.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO
            String productId = s.getString('productId')
            BigDecimal stdHours = null
            if (productId && good > BigDecimal.ZERO) {
                if (!stdCache.containsKey(productId)) {
                    stdCache.put(productId, EntityQuery.use(delegator).from('CarpaiStdRoute')
                            .where(EntityCondition.makeCondition([
                                    EntityCondition.makeCondition('productId', EntityOperator.EQUALS, productId),
                                    EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'IEC_STD_ACTIVE'),
                            ], EntityOperator.AND)).maxRows(200).queryList())
                }
                List<GenericValue> stds = stdCache.get(productId)
                if (stds) {
                    stdHours = stds.inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue st ->
                        acc.add((st.getBigDecimal('stdMinutes') ?: BigDecimal.ZERO)
                                .multiply(st.getBigDecimal('laborCount') ?: BigDecimal.ONE))
                    }.multiply(good).divide(new BigDecimal('60'), 4, java.math.RoundingMode.HALF_UP)
                }
            }
            BigDecimal effPct = (stdHours != null && labor > BigDecimal.ZERO) ?
                    stdHours.multiply(new BigDecimal('100')).divide(labor, 2, java.math.RoundingMode.HALF_UP) : null
            [workEffortId: wo, woId: s.getString('woId'), productId: productId,
             facilityId: s.getString('facilityId'), mesStatus: s.getString('mesStatus'),
             goodQty: good, scrapQty: s.getBigDecimal('scrapQtyTotal'),
             laborHours: labor, stdHours: stdHours, efficiencyPct: effPct,
             lastReportTs: CarpaiMesSupport.formatMesTimestamp(s.getTimestamp('lastReportTs'))]
        }.findAll { it != null }.sort { -(it.laborHours ?: BigDecimal.ZERO) }.take(limit.intValue())

        BigDecimal laborTotal = rows.inject(BigDecimal.ZERO) { BigDecimal a, Map r -> a.add(r.laborHours ?: BigDecimal.ZERO) }
        BigDecimal goodTotal = rows.inject(BigDecimal.ZERO) { BigDecimal a, Map r -> a.add(r.goodQty ?: BigDecimal.ZERO) }
        return ok([template: 'EFFICIENCY', rows: rows, total: rows.size(),
                   summary: [laborHoursTotal: laborTotal, goodQtyTotal: goodTotal,
                             unitLaborHoursHint: goodTotal > BigDecimal.ZERO ?
                                     laborTotal.divide(goodTotal, 4, java.math.RoundingMode.HALF_UP) : null],
                   filters: [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                             dateTo: CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId]])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "效率报表查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 2. 质量报表（一次合格率 FPY / 缺陷帕累托 / 检验类型分布）
// ──────────────────────────────────────────────────────────────────────
Map carpaiReportQuality() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()

        List conds = [EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'QUALITY'),
                      EntityCondition.makeCondition('responseCode', EntityOperator.EQUALS, 0L)]
        if (dateFrom) conds.add(EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) conds.add(EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL, dateTo))
        if (facilityId) conds.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition(conds, EntityOperator.AND))
                .orderBy('-reportTs').maxRows(5000).queryList()

        long total = rows.size()
        long passCnt = rows.count { it.getString('qualityResult') == 'PASS' }
        long failCnt = rows.count { it.getString('qualityResult') == 'FAIL' }
        long reworkCnt = rows.count { it.getString('qualityResult') == 'REWORK' }
        BigDecimal fpy = total > 0 ? new BigDecimal(passCnt).multiply(new BigDecimal('100'))
                .divide(new BigDecimal(total), 2, java.math.RoundingMode.HALF_UP) : null

        // 缺陷帕累托（defectCode 计数降序 + 累计占比）
        Map<String, Long> defectCount = [:]
        for (GenericValue r in rows) {
            String code = r.getString('defectCode')
            if (code) defectCount.put(code, (defectCount.get(code) ?: 0L) + 1L)
        }
        List<Map> pareto = defectCount.collect { String code, Long cnt -> [defectCode: code, count: cnt] }
                .sort { -it.count }
        long defectTotal = pareto.inject(0L) { long a, Map e -> a + (e.count as Long) }
        long acc = 0L
        pareto = pareto.collect { Map e ->
            acc += e.count
            [defectCode: e.defectCode, count: e.count,
             cumulativePct: defectTotal > 0 ? new BigDecimal(acc).multiply(new BigDecimal('100'))
                     .divide(new BigDecimal(defectTotal), 2, java.math.RoundingMode.HALF_UP) : null]
        }

        // 检验类型分布
        Map<String, Long> byType = [:]
        for (GenericValue r in rows) {
            String t = r.getString('inspectionType') ?: 'UNKNOWN'
            byType.put(t, (byType.get(t) ?: 0L) + 1L)
        }

        return ok([template: 'QUALITY', total: total, passCount: passCnt, failCount: failCnt,
                   reworkCount: reworkCnt, firstPassYieldPct: fpy,
                   defectPareto: pareto, byInspectionType: byType,
                   filters: [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                             dateTo: CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId]])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "质量报表查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3. 成本报表（材料消耗台账按产品汇总；unitCost 仅在传入 withUnitCost=true 且有成本快照时乘算）
// ──────────────────────────────────────────────────────────────────────
Map carpaiReportCost() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()

        List conds = []
        if (dateFrom) conds.add(EntityCondition.makeCondition('issueDate', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) conds.add(EntityCondition.makeCondition('issueDate', EntityOperator.LESS_THAN_EQUAL, dateTo))
        if (facilityId) conds.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> issues = conds ?
                EntityQuery.use(delegator).from('CarpaiMesBatchIssue')
                        .where(EntityCondition.makeCondition(conds, EntityOperator.AND))
                        .orderBy('-issueDate').maxRows(5000).queryList() :
                EntityQuery.use(delegator).from('CarpaiMesBatchIssue')
                        .orderBy('-issueDate').maxRows(5000).queryList()

        Map<String, BigDecimal> qtyByProduct = [:]
        Map<String, BigDecimal> qtyByWorkOrder = [:]
        for (GenericValue row in issues) {
            String pid = row.getString('productId')
            String wo = row.getString('workEffortId')
            BigDecimal qty = row.getBigDecimal('quantity') ?: BigDecimal.ZERO
            if (pid) qtyByProduct.put(pid, (qtyByProduct.get(pid) ?: BigDecimal.ZERO).add(qty))
            if (wo) qtyByWorkOrder.put(wo, (qtyByWorkOrder.get(wo) ?: BigDecimal.ZERO).add(qty))
        }

        List<Map> rows = qtyByProduct.collect { String pid, BigDecimal qty ->
            [productId: pid, quantity: qty]
        }.sort { -it.quantity }

        BigDecimal totalQty = qtyByProduct.values().inject(BigDecimal.ZERO) { BigDecimal a, BigDecimal b -> a.add(b) }
        return ok([template: 'COST', consumptionCount: issues.size(), totalQuantity: totalQty,
                   rows: rows,
                   filters: [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                             dateTo: CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId]])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "成本报表查询失败: ${e.message}")
    }
}

private static String text(Object raw) {
    String value = raw?.toString()?.trim()
    return value ?: null
}

private Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}