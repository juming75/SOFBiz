/*
 * 工效分析切片（追赶3，订阅版 v1 内容）：
 * carpaiEfficiencyStation  单工位（工单）工效：按工序聚合 TIME 台账 + CarpaiStdRoute 标准工时对比 + 按日效率曲线
 * carpaiEfficiencyOverview 工效总览：按操作员/班组(shiftId)聚合工时、产出、停机分钟与效率
 *
 * 数据源：CarpaiMesReport（TIME/COMPLETION 台账）+ CarpaiStdRoute（IE 标准工时）+ CarpaiDowntime（停机台账）。
 * 效率口径：实际工时 vs 标准工时。工序标准工时 = CarpaiStdRoute.stdMinutes（分钟/件），
 * 理论总工时 = goodQty × stdMinutes × laborCount / 60（小时）；效率% = 理论总工时 / 实际工时 × 100。
 * 无标准工时数据时 efficiencyPct=null（不编造）。错误码复用 42260/40434/50001，不新增。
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
// 工位工效明细：workEffortId 必填（单工单口径）
// ──────────────────────────────────────────────────────────────────────
Map carpaiEfficiencyStation() {
    try {
        String workEffortId = parameters.workEffortId?.toString()?.trim()
        if (!workEffortId) return fail(422, 42260, 'workEffortId 必填')

        GenericValue sync = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where('workEffortId', workEffortId).queryOne()
        if (!sync) return fail(404, 40434, "工单不存在：${workEffortId}")

        // TIME 台账（responseCode=0 计入；显式链式调用避免 EntityQuery 静态类型泛型推断差异）
        List<GenericValue> timeRows = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('workEffortId', EntityOperator.EQUALS, workEffortId),
                        EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'TIME'),
                        EntityCondition.makeCondition('responseCode', EntityOperator.EQUALS, 0L),
                ], EntityOperator.AND))
                .orderBy('reportTs').maxRows(2000).queryList()

        // 按工序聚合：实际工时/人数/ machineHours + 完成量（goodQty）
        Map<Long, Map> byOp = [:]
        BigDecimal totalLabor = BigDecimal.ZERO
        BigDecimal totalMachine = BigDecimal.ZERO
        for (GenericValue r in timeRows) {
            Long op = r.getLong('opSeqId') ?: 0L
            BigDecimal labor = r.getBigDecimal('laborHours') ?: BigDecimal.ZERO
            BigDecimal machine = r.getBigDecimal('machineHours') ?: BigDecimal.ZERO
            Map agg = byOp.computeIfAbsent(op) { [opSeqId: it, laborHours: BigDecimal.ZERO,
                    machineHours: BigDecimal.ZERO, reports: 0L, operators: [] as Set] }
            agg.laborHours = agg.laborHours.add(labor)
            agg.machineHours = agg.machineHours.add(machine)
            agg.reports = agg.reports + 1L
            String party = r.getString('operatorPartyId')
            if (party) agg.operators.add(party)
            totalLabor = totalLabor.add(labor)
            totalMachine = totalMachine.add(machine)
        }

        // 标准工时：产品 ACTIVE 版本按 opSeqId 对齐
        String productId = sync.getString('productId')
        Map<Long, GenericValue> stdByOp = [:]
        if (productId) {
            List<GenericValue> stds = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('productId', EntityOperator.EQUALS, productId),
                            EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'IEC_STD_ACTIVE'),
                    ], EntityOperator.AND))
                    .orderBy('opSeqId').maxRows(200).queryList()
            for (GenericValue s in stds) {
                Long key = (s.getLong('opSeqId') ?: 0L)
                stdByOp.put(key, s)
            }
        }

        // 完成量按工序暂不可分（COMPLETION 台账无 opSeqId 口径），以 goodQtyTotal 做单工序口径的总对比
        BigDecimal goodQty = sync.getBigDecimal('goodQtyTotal') ?: BigDecimal.ZERO

        // 工序级效率
        List<Map> operations = byOp.keySet().sort().collect { Long op ->
            Map agg = byOp.get(op)
            GenericValue std = stdByOp.get(op)
            BigDecimal stdMinutes = std?.getBigDecimal('stdMinutes')
            BigDecimal laborCount = std?.getBigDecimal('laborCount') ?: BigDecimal.ONE
            BigDecimal stdTotalHours = null
            if (stdMinutes != null && goodQty > BigDecimal.ZERO) {
                stdTotalHours = stdMinutes.multiply(goodQty).multiply(laborCount)
                        .divide(new BigDecimal('60'), 4, java.math.RoundingMode.HALF_UP)
            }
            BigDecimal effPct = null
            if (stdTotalHours != null && agg.laborHours > BigDecimal.ZERO) {
                effPct = stdTotalHours.multiply(new BigDecimal('100')).divide(agg.laborHours, 2, java.math.RoundingMode.HALF_UP)
            }
            [opSeqId        : op,
             operationName  : std?.getString('operationName'),
             laborHours     : agg.laborHours,
             machineHours   : agg.machineHours,
             reportCount    : agg.reports,
             operatorCount  : agg.operators.size(),
             stdMinutesPerPc: stdMinutes,
             stdTotalHours  : stdTotalHours,
             efficiencyPct  : effPct]
        }

        // 工单级效率（总标准工时 vs 总实际工时）
        BigDecimal stdTotalAll = null
        if (stdByOp && goodQty > BigDecimal.ZERO) {
            stdTotalAll = stdByOp.values().inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue s ->
                BigDecimal m = s.getBigDecimal('stdMinutes') ?: BigDecimal.ZERO
                BigDecimal c = s.getBigDecimal('laborCount') ?: BigDecimal.ONE
                acc.add(m.multiply(goodQty).multiply(c))
            }.divide(new BigDecimal('60'), 4, java.math.RoundingMode.HALF_UP)
        }
        BigDecimal overallPct = (stdTotalAll != null && totalLabor > BigDecimal.ZERO) ?
                stdTotalAll.multiply(new BigDecimal('100')).divide(totalLabor, 2, java.math.RoundingMode.HALF_UP) : null

        // 按日效率曲线：日实际工时 + 日完成量（COMPLETION 台账 finishedGoodQty 按日聚合）
        List<GenericValue> compRows = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('workEffortId', EntityOperator.EQUALS, workEffortId),
                        EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'COMPLETION'),
                        EntityCondition.makeCondition('responseCode', EntityOperator.EQUALS, 0L),
                ], EntityOperator.AND))
                .orderBy('reportTs').maxRows(2000).queryList()
        Map<String, BigDecimal> byDayGood = [:]
        for (GenericValue r in compRows) {
            String day = (r.getTimestamp('reportTs') ?: r.getTimestamp('transactionDate'))?.toString()?.take(10)
            if (day) byDayGood.put(day, (byDayGood.get(day) ?: BigDecimal.ZERO).add(r.getBigDecimal('finishedGoodQty') ?: BigDecimal.ZERO))
        }
        Map<String, BigDecimal> byDayLabor = [:]
        for (GenericValue r in timeRows) {
            String day = r.getTimestamp('reportTs')?.toString()?.take(10)
            if (day) byDayLabor.put(day, (byDayLabor.get(day) ?: BigDecimal.ZERO).add(r.getBigDecimal('laborHours') ?: BigDecimal.ZERO))
        }
        Set<String> days = (byDayGood.keySet() + byDayLabor.keySet()).sort()
        List<Map> daily = days.collect { String day ->
            BigDecimal good = byDayGood.get(day) ?: BigDecimal.ZERO
            BigDecimal labor = byDayLabor.get(day) ?: BigDecimal.ZERO
            BigDecimal dayPct = null
            if (stdTotalAll != null && good > BigDecimal.ZERO && labor > BigDecimal.ZERO) {
                // 日占比近似：日完成量/总完成量 × 总标准工时 → 与日工时对比
                BigDecimal dayStd = stdTotalAll.multiply(good)
                        .divide(goodQty, 4, java.math.RoundingMode.HALF_UP)
                dayPct = dayStd.multiply(new BigDecimal('100')).divide(labor, 2, java.math.RoundingMode.HALF_UP)
            }
            [day: day, goodQty: good, laborHours: labor, efficiencyPct: dayPct]
        }

        // 停机分钟（工单归因）
        List<GenericValue> downs = EntityQuery.use(delegator).from('CarpaiDowntime')
                .where('workEffortId', workEffortId).maxRows(500).queryList()
        BigDecimal downtimeMinutes = downs.inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue d ->
            acc.add(d.getBigDecimal('quantity') ?: BigDecimal.ZERO)
        }

        return ok([workEffortId    : workEffortId, woId: sync.getString('woId'),
                   productId       : productId, facilityId: sync.getString('facilityId'),
                   goodQtyTotal    : goodQty,
                   laborHoursTotal : totalLabor, machineHoursTotal: totalMachine,
                   operatorCount   : (timeRows.collect { it.getString('operatorPartyId') }.findAll { it } as Set).size(),
                   stdTotalHours   : stdTotalAll,
                   efficiencyPct   : overallPct,
                   downtimeMinutes : downtimeMinutes,
                   hasStdRoute     : !stdByOp.isEmpty(),
                   operations      : operations, daily: daily])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "工位工效查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 工效总览：dateFrom/dateTo 可选，按操作员与班组（shiftId）两个维度聚合
// ──────────────────────────────────────────────────────────────────────
Map carpaiEfficiencyOverview() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()

        List conditions = [EntityCondition.makeCondition('reportType', EntityOperator.EQUALS, 'TIME'),
                           EntityCondition.makeCondition('responseCode', EntityOperator.EQUALS, 0L)]
        if (dateFrom) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) conditions.add(EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL, dateTo))
        if (facilityId) conditions.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))

        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
                .orderBy('reportTs').maxRows(5000).queryList()

        Map<String, Map> byParty = [:]
        Map<String, Map> byShift = [:]
        BigDecimal laborTotal = BigDecimal.ZERO
        BigDecimal machineTotal = BigDecimal.ZERO
        Set<String> workEfforts = [] as Set
        for (GenericValue r in rows) {
            BigDecimal labor = r.getBigDecimal('laborHours') ?: BigDecimal.ZERO
            BigDecimal machine = r.getBigDecimal('machineHours') ?: BigDecimal.ZERO
            laborTotal = laborTotal.add(labor)
            machineTotal = machineTotal.add(machine)
            if (r.getString('workEffortId')) workEfforts.add(r.getString('workEffortId'))
            String party = r.getString('operatorPartyId') ?: '(未指定)'
            Map p = byParty.computeIfAbsent(party) { [partyId: it, laborHours: BigDecimal.ZERO, reports: 0L, workEffortIds: [] as Set] }
            p.laborHours = p.laborHours.add(labor)
            p.reports = p.reports + 1L
            if (r.getString('workEffortId')) p.workEffortIds.add(r.getString('workEffortId'))
            String shift = r.getString('shiftId') ?: '(未排班)'
            Map s = byShift.computeIfAbsent(shift) { [shiftId: it, laborHours: BigDecimal.ZERO, reports: 0L, workEffortIds: [] as Set] }
            s.laborHours = s.laborHours.add(labor)
            s.reports = s.reports + 1L
            if (r.getString('workEffortId')) s.workEffortIds.add(r.getString('workEffortId'))
        }

        // 停机分钟汇总（同期）
        List downConds = []
        if (dateFrom) downConds.add(EntityCondition.makeCondition('fromDate', EntityOperator.GREATER_THAN_EQUAL, dateFrom))
        if (dateTo) downConds.add(EntityCondition.makeCondition('fromDate', EntityOperator.LESS_THAN_EQUAL, dateTo))
        if (facilityId) downConds.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> downs = downConds ?
                EntityQuery.use(delegator).from('CarpaiDowntime')
                        .where(EntityCondition.makeCondition(downConds, EntityOperator.AND)).maxRows(2000).queryList() :
                EntityQuery.use(delegator).from('CarpaiDowntime').maxRows(2000).queryList()
        BigDecimal downtimeMinutes = downs.inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue d ->
            acc.add(d.getBigDecimal('quantity') ?: BigDecimal.ZERO)
        }

        List<Map> byPartyList = byParty.values().collect { Map p ->
            [partyId: p.partyId, laborHours: p.laborHours, reportCount: p.reports, workOrderCount: p.workEffortIds.size()]
        }.sort { -it.laborHours }
        List<Map> byShiftList = byShift.values().collect { Map s ->
            [shiftId: s.shiftId, laborHours: s.laborHours, reportCount: s.reports, workOrderCount: s.workEffortIds.size()]
        }.sort { -it.laborHours }

        return ok([laborHoursTotal  : laborTotal, machineHoursTotal: machineTotal,
                   reportCount      : rows.size(), workOrderCount: workEfforts.size(),
                   downtimeMinutes  : downtimeMinutes,
                   filters          : [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                                       dateTo: CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId],
                   byParty          : byPartyList, byShift: byShiftList])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "工效总览查询失败: ${e.message}")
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