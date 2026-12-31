/*
 * CarpAI IE 第二组服务：产线拓扑/节拍 · 线平衡 · OEE · 人效 · 标准成本差异 · 防错 · TPM 点检
 * （管理端 REST /ie/v1/*，IE-COST-2，spec：.trae/specs/ie-cost-mapping/spec-ie-cost-2.md）。
 *
 * 服务分层（对应 servicedef/ie2-services.xml）：
 *   - 产线    ：carpaiIec2SaveLine / carpaiIec2SaveLineOperation / carpaiIec2ListLines
 *   - 线平衡  ：carpaiIec2GetLineBalance（ΣCT/(N×maxCT)，瓶颈工序）
 *   - OEE     ：carpaiIec2GetOee（时间开动率×性能率×良率，facility 级）
 *   - 人效    ：carpaiIec2GetLaborEfficiency（标准小时 vs 实际小时，产品级）
 *   - 成本差异：carpaiIec2CalculateCostVariance（5 类型 UPSERT）/ carpaiIec2ListCostVariances
 *   - 防错/TPM：carpaiIec2SavePokaYoke / carpaiIec2ListPokaYokes /
 *               carpaiIec2RecordInspection / carpaiIec2ListInspections
 *
 * 鉴权：REST 层 auth=true（OFBiz JWT/Basic 会话）+ 服务层写权限校验（复用 CarpaiIecSupport.isIecWriter）。
 * 错误码（error-codes.md §2.19）：40315 非写权限、40446 产线不存在、40447 线工序不存在、
 *   40448 防错检查点不存在、40449 点检记录不存在、40450 成本差异行不存在、40924 唯一键冲突、
 *   42267 参数非法、42268 线平衡不可计算、42269 人效不可计算、42270 OEE/差异数据非法。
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
// 产线拓扑 / 节拍
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2SaveLine() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可维护产线')
    }
    try {
        String lineId = parameters.lineId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (lineId) {
            row = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
                    .where('lineId', lineId).queryOne()
            if (!row) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
        } else {
            String lineName = parameters.lineName?.toString()?.trim()
            String facilityId = parameters.facilityId?.toString()?.trim()
            if (!lineName) {
                return fail(422, 42267, 'lineName 必填')
            }
            if (!facilityId) {
                return fail(422, 42267, 'facilityId 必填')
            }
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42267, "工厂/车间不存在：${facilityId}")
            }
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId) ?: 'LINE_STATUS_ACTIVE'
            if (!(statusId in CarpaiIecSupport.LINE_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 LINE_STATUS_ACTIVE/LINE_STATUS_DISABLED）: ${parameters.statusId}")
            }
            row = delegator.makeValue('CarpaiManufacturingLine', [
                    lineId      : delegator.getNextSeqId('CarpaiManufacturingLine'),
                    lineName    : lineName,
                    facilityId  : facilityId,
                    statusId    : statusId,
            ])
            row.create()
            created = true
        }

        // 节拍重算：availableMinutesPerDay 与 dailyDemand 均传（或已有值+本次新传其一）→ 可用÷需求
        BigDecimal available = CarpaiIecSupport.toBigDecimal(parameters.availableMinutesPerDay, 'availableMinutesPerDay')
        BigDecimal demand = CarpaiIecSupport.toBigDecimal(parameters.dailyDemand, 'dailyDemand')
        if (available == null) {
            available = row.getBigDecimal('availableMinutesPerDay')
        }
        if (demand == null) {
            demand = row.getBigDecimal('dailyDemand')
        }
        BigDecimal takt = CarpaiIecSupport.toBigDecimal(parameters.taktMinutesPerPiece, 'taktMinutesPerPiece')
        String taktComputed = row.getString('taktComputed')
        if (available != null && demand != null) {
            if (available <= BigDecimal.ZERO || demand <= BigDecimal.ZERO) {
                return fail(422, 42267, 'availableMinutesPerDay 与 dailyDemand 必须为正数（节拍=可用÷需求）')
            }
            takt = available.divide(demand, 6, RoundingMode.HALF_UP)
            taktComputed = 'Y'
        } else if (takt == null) {
            takt = row.getBigDecimal('taktMinutesPerPiece')
        }

        String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
        GenericValue update = delegator.makeValue('CarpaiManufacturingLine', [lineId: row.lineId])
        boolean any = false
        if (parameters.lineName?.toString()?.trim()) {
            update.set('lineName', parameters.lineName.toString().trim()); any = true
        }
        if (parameters.facilityId?.toString()?.trim()) {
            String facId = parameters.facilityId.toString().trim()
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facId).queryOne()) {
                return fail(422, 42267, "工厂/车间不存在：${facId}")
            }
            update.set('facilityId', facId); any = true
        }
        if (parameters.availableMinutesPerDay != null) {
            update.set('availableMinutesPerDay', available); any = true
        }
        if (parameters.dailyDemand != null) {
            update.set('dailyDemand', demand); any = true
        }
        if (takt != null) {
            update.set('taktMinutesPerPiece', takt); any = true
        }
        if (taktComputed != null) {
            update.set('taktComputed', taktComputed); any = true
        }
        if (statusId) {
            if (!(statusId in CarpaiIecSupport.LINE_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 LINE_STATUS_ACTIVE/LINE_STATUS_DISABLED）: ${parameters.statusId}")
            }
            update.set('statusId', statusId); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (created) {
            update.set('createdByUserLogin', userLoginId)
            update.set('createdDate', UtilDateTime.nowTimestamp())
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
                .where('lineId', row.lineId).queryOne()
        return ok([line: lineView(row), taktComputed: (row.getString('taktComputed') == 'Y')], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "产线保存失败: ${e.message}")
    }
}

Map carpaiIec2SaveLineOperation() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可维护线工序')
    }
    try {
        String lineOpId = parameters.lineOpId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (lineOpId) {
            row = EntityQuery.use(delegator).from('CarpaiLineOperation')
                    .where('lineOpId', lineOpId).queryOne()
            if (!row) {
                return fail(404, 40447, "线工序不存在：${lineOpId}")
            }
        } else {
            String lineId = parameters.lineId?.toString()?.trim()
            if (!lineId) {
                return fail(422, 42267, 'lineId 必填')
            }
            if (!EntityQuery.use(delegator).from('CarpaiManufacturingLine').where('lineId', lineId).queryOne()) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            Long opSeqId = CarpaiIecSupport.toLong(parameters.opSeqId, 'opSeqId')
            if (opSeqId == null || opSeqId < 0) {
                return fail(422, 42267, "opSeqId 必填（≥0 整数，建议 010/020 步进 10）: ${parameters.opSeqId}")
            }
            // 多条件合并为单个 EntityCondition（EntityQuery.where 每次调用覆盖上一次条件）
            if (EntityQuery.use(delegator).from('CarpaiLineOperation')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('lineId', lineId),
                            EntityCondition.makeCondition('opSeqId', opSeqId)],
                            EntityOperator.AND)).queryCount() > 0) {
                return fail(409, 40924, "线工序冲突：lineId=${lineId} opSeqId=${opSeqId} 已存在")
            }
            BigDecimal ct = CarpaiIecSupport.toBigDecimal(parameters.cycleTimeStd, 'cycleTimeStd')
            if (ct != null && ct <= BigDecimal.ZERO) {
                return fail(422, 42267, "cycleTimeStd 必须为正数（分钟/件）: ${parameters.cycleTimeStd}")
            }
            String workstationFacilityId = parameters.workstationFacilityId?.toString()?.trim() ?: null
            if (workstationFacilityId &&
                    !EntityQuery.use(delegator).from('Facility').where('facilityId', workstationFacilityId).queryOne()) {
                return fail(422, 42267, "工位不存在：${workstationFacilityId}")
            }
            Long laborCount = CarpaiIecSupport.toLong(parameters.laborCount, 'laborCount') ?: 1L
            row = delegator.makeValue('CarpaiLineOperation', [
                    lineOpId    : delegator.getNextSeqId('CarpaiLineOperation'),
                    lineId      : lineId,
                    opSeqId     : opSeqId,
                    operationName: parameters.operationName?.toString()?.trim() ?: "工序${String.format('%03d', opSeqId)}",
                    cycleTimeStd: ct,
                    laborCount  : laborCount,
                    workstationFacilityId: workstationFacilityId,
                    remarks     : parameters.remarks?.toString() ?: null,
                    createdByUserLogin: userLoginId,
                    createdDate : UtilDateTime.nowTimestamp(),
            ])
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiLineOperation', [lineOpId: row.lineOpId])
        boolean any = false
        if (parameters.operationName?.toString()?.trim()) {
            update.set('operationName', parameters.operationName.toString().trim()); any = true
        }
        if (parameters.cycleTimeStd != null) {
            BigDecimal ct = CarpaiIecSupport.toBigDecimal(parameters.cycleTimeStd, 'cycleTimeStd')
            if (ct == null || ct <= BigDecimal.ZERO) {
                return fail(422, 42267, "cycleTimeStd 必须为正数（分钟/件）: ${parameters.cycleTimeStd}")
            }
            update.set('cycleTimeStd', ct); any = true
        }
        if (parameters.laborCount != null) {
            Long laborCount = CarpaiIecSupport.toLong(parameters.laborCount, 'laborCount')
            if (laborCount == null || laborCount < 1) {
                return fail(422, 42267, "laborCount 必须为正整数: ${parameters.laborCount}")
            }
            update.set('laborCount', laborCount); any = true
        }
        if (parameters.workstationFacilityId != null) {
            String ws = parameters.workstationFacilityId.toString().trim()
            if (ws && !EntityQuery.use(delegator).from('Facility').where('facilityId', ws).queryOne()) {
                return fail(422, 42267, "工位不存在：${ws}")
            }
            update.set('workstationFacilityId', ws ?: null); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiLineOperation')
                .where('lineOpId', row.lineOpId).queryOne()
        return ok([lineOp: lineOpView(row)], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "线工序保存失败: ${e.message}")
    }
}

Map carpaiIec2ListLines() {
    try {
        String lineId = parameters.lineId?.toString()?.trim()
        if (lineId) {
            GenericValue row = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
                    .where('lineId', lineId).queryOne()
            if (!row) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            return ok([line: lineWithOps(row)])
        }
        List conditions = []
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.LINE_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 LINE_STATUS_ACTIVE/LINE_STATUS_DISABLED）: ${parameters.statusId}")
            }
            conditions.add(EntityCondition.makeCondition('statusId', statusId))
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('lineId')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        for (GenericValue row in rows) {
            items.add(lineWithOps(row))
        }
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex])
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "产线列表查询失败: ${e.message}")
    }
}

Map carpaiIec2GetLineBalance() {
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
        List<GenericValue> ops = EntityQuery.use(delegator).from('CarpaiLineOperation')
                .where('lineId', lineId).orderBy('opSeqId').queryList()
        // 有效 CT 工序（CT 缺失的不计入，ctComplete 标记数据完整度）
        List<GenericValue> validOps = []
        for (GenericValue op in ops) {
            if (op.getBigDecimal('cycleTimeStd') != null) {
                validOps.add(op)
            }
        }
        if (validOps.isEmpty()) {
            return fail(422, 42268, "线平衡不可计算：线 ${lineId} 无工序或 CT（cycleTimeStd）数据全空")
        }
        boolean ctComplete = validOps.size() == ops.size()
        BigDecimal sumCT = BigDecimal.ZERO
        BigDecimal maxCT = BigDecimal.ZERO
        GenericValue bottleneck = null
        for (GenericValue op in validOps) {
            BigDecimal ct = op.getBigDecimal('cycleTimeStd')
            sumCT = sumCT.add(ct)
            if (ct.compareTo(maxCT) > 0) {
                maxCT = ct
                bottleneck = op
            }
        }
        long n = validOps.size()
        BigDecimal balancePct = sumCT.divide(new BigDecimal(n).multiply(maxCT), 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)
        BigDecimal takt = line.getBigDecimal('taktMinutesPerPiece')
        List opViews = []
        for (GenericValue op in validOps) {
            BigDecimal ratio = op.getBigDecimal('cycleTimeStd')
                    .divide(maxCT, 4, RoundingMode.HALF_UP)
                    .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)
            opViews.add([opSeqId      : op.opSeqId,
                         operationName: op.operationName,
                         cycleTimeStd : op.cycleTimeStd,
                         ratioPct     : ratio])
        }
        return ok([lineId             : lineId,
                   opCount            : n,
                   ctComplete         : ctComplete,
                   sumCycleTime       : sumCT,
                   maxCycleTime       : maxCT,
                   balancePct         : balancePct,
                   bottleneckOpSeqId  : bottleneck.opSeqId,
                   taktMinutesPerPiece: takt,
                   bottleneckExceedsTakt: (takt != null && maxCT.compareTo(takt) > 0),
                   operations         : opViews])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "线平衡计算失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// OEE 三因子（facility 级）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2GetOee() {
    try {
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (!facilityId) {
            return fail(422, 42267, 'facilityId 必填')
        }
        if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42267, "工厂/设备不存在：${facilityId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru') ?: now
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        if (windowFrom == null) {
            windowFrom = new Timestamp(now.getTime() - 7L * 24 * 60 * 60 * 1000)
        }
        if (!windowThru.after(windowFrom)) {
            return fail(422, 42270, 'OEE 窗口非法：windowThru 必须晚于 windowFrom')
        }
        // ① 时间开动率：1 − 停机并集/可用分钟（IE-COST-3 起日历化：TechDataCalendar 周容量逐日折算，
        // 无日历配置回退窗口自然分钟且 calendarConfigured=false）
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

        // ② 性能率：min(1, 实际合格/理论应产)；理论应产 = runMinutes ÷ ΣCT（lineId 提供 CT，缺 CT 时 100 不计算）
        BigDecimal performancePct = new BigDecimal('100.00')
        boolean performanceComputed = false
        String lineId = parameters.lineId?.toString()?.trim()
        if (lineId) {
            GenericValue line = EntityQuery.use(delegator).from('CarpaiManufacturingLine')
                    .where('lineId', lineId).queryOne()
            if (!line) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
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
        return ok([facilityId         : facilityId,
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
        return fail(500, 50001, "OEE 计算失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 产品级人效（标准小时 vs 实际小时）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2GetLaborEfficiency() {
    try {
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42267, 'productId 必填')
        }
        List<GenericValue> stdOps = EntityQuery.use(delegator).from('CarpaiStdRoute')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('productId', productId),
                        EntityCondition.makeCondition('statusId', 'IEC_STD_ACTIVE')],
                        EntityOperator.AND))
                .orderBy('opSeqId').queryList()
        if (stdOps.isEmpty()) {
            return fail(422, 42269, "人效不可计算：产品 ${productId} 无 ACTIVE 标准工时（CarpaiStdRoute）")
        }
        // 标准件时（小时/件）= Σ(stdMinutes×laborCount)/60
        BigDecimal stdMinutesPerPiece = BigDecimal.ZERO
        for (GenericValue op in stdOps) {
            BigDecimal minutes = op.getBigDecimal('stdMinutes') ?: BigDecimal.ZERO
            long laborCount = op.getLong('laborCount') ?: 1L
            stdMinutesPerPiece = stdMinutesPerPiece.add(minutes.multiply(new BigDecimal(laborCount)))
        }
        stdMinutesPerPiece = stdMinutesPerPiece.divide(new BigDecimal('60'), 6, RoundingMode.HALF_UP)

        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru') ?: now
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        if (windowFrom == null) {
            windowFrom = new Timestamp(now.getTime() - 30L * 24 * 60 * 60 * 1000)
        }
        if (!windowThru.after(windowFrom)) {
            return fail(422, 42267, '窗口非法：windowThru 必须晚于 windowFrom')
        }

        // 产品 → 工单（经 CarpaiMesWorkOrderSync 关联，WorkEffort 无 productId 字段）
        List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where('productId', productId).queryList()
        if (syncs.isEmpty()) {
            return fail(422, 42269, "人效不可计算：产品 ${productId} 无 MES 工单（CarpaiMesWorkOrderSync），实际人工小时为 0")
        }
        List<String> workEffortIds = syncs.collect { it.getString('workEffortId') }

        // 实际人工小时：窗口内 TIME 回传 ΣlaborHours
        List rptConds = [
                EntityCondition.makeCondition('reportType', 'TIME'),
                EntityCondition.makeCondition('workEffortId', EntityOperator.IN, workEffortIds),
                EntityCondition.makeCondition('reportTs', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom),
                EntityCondition.makeCondition('reportTs', EntityOperator.LESS_THAN_EQUAL_TO, windowThru),
        ]
        List<GenericValue> reports = EntityQuery.use(delegator).from('CarpaiMesReport')
                .where(EntityCondition.makeCondition(rptConds, EntityOperator.AND)).queryList()
        BigDecimal actualHours = BigDecimal.ZERO
        for (GenericValue report in reports) {
            actualHours = actualHours.add(report.getBigDecimal('laborHours') ?: BigDecimal.ZERO)
        }
        if (actualHours <= BigDecimal.ZERO) {
            return fail(422, 42269, "人效不可计算：产品 ${productId} 窗口内实际人工小时 ≤ 0（无 TIME 回传）")
        }

        // 标准小时 = 产量合计 × 标准件时
        BigDecimal produced = BigDecimal.ZERO
        List<GenericValue> efforts = EntityQuery.use(delegator).from('WorkEffort')
                .where(EntityCondition.makeCondition('workEffortId', EntityOperator.IN, workEffortIds)).queryList()
        for (GenericValue effort in efforts) {
            produced = produced.add(effort.getBigDecimal('quantityProduced') ?: BigDecimal.ZERO)
        }
        BigDecimal stdHours = produced.multiply(stdMinutesPerPiece).setScale(4, RoundingMode.HALF_UP)
        BigDecimal efficiencyPct = stdHours.divide(actualHours, 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal('100')).setScale(2, RoundingMode.HALF_UP)

        // 人工成本：首条 ACTIVE 工序时薪 × 实际小时
        BigDecimal ratePerHour = stdOps.first().getBigDecimal('ratePerHour')
        BigDecimal laborCost = ratePerHour == null ? null
                : actualHours.multiply(ratePerHour).setScale(2, RoundingMode.HALF_UP)
        return ok([productId           : productId,
                   windowFrom          : windowFrom,
                   windowThru          : windowThru,
                   producedQty         : produced,
                   actualHours         : actualHours,
                   stdHours            : stdHours,
                   standardMinutesPerPiece: stdMinutesPerPiece,
                   efficiencyPct       : efficiencyPct,
                   ratePerHour         : ratePerHour,
                   laborCost           : laborCost])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "人效计算失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 标准成本差异（价/量/效率五类，UPSERT 重算）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2CalculateCostVariance() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可计算/登记成本差异')
    }
    try {
        String productId = parameters.productId?.toString()?.trim()
        String varianceType = CarpaiIecSupport.normalizeUpper(parameters.varianceType)
        if (!productId) {
            return fail(422, 42267, 'productId 必填')
        }
        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(422, 42267, "产品不存在：${productId}")
        }
        if (!varianceType || !(varianceType in CarpaiIecSupport.VARIANCE_TYPES)) {
            return fail(422, 42267, "varianceType 非法（应为 ${CarpaiIecSupport.VARIANCE_TYPES.join('/')}）: ${parameters.varianceType}")
        }
        BigDecimal actualAmount = CarpaiIecSupport.toBigDecimal(parameters.actualAmount, 'actualAmount')
        if (actualAmount == null) {
            return fail(422, 42267, 'actualAmount 必填（实际金额）')
        }
        if (actualAmount < BigDecimal.ZERO) {
            return fail(422, 42267, 'actualAmount 不能为负数')
        }
        String workEffortId = parameters.workEffortId?.toString()?.trim() ?: null
        if (workEffortId &&
                !EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', workEffortId).queryOne()) {
            return fail(422, 42267, "工单不存在：${workEffortId}")
        }
        // 标准金额：LABOR_EFF 可省（由 ACTIVE 标准路线推导 stdHours×ratePerHour），其余必填
        BigDecimal stdAmount = CarpaiIecSupport.toBigDecimal(parameters.stdAmount, 'stdAmount')
        BigDecimal stdHours = CarpaiIecSupport.toBigDecimal(parameters.stdHours, 'stdHours')
        if (stdAmount == null && varianceType == 'LABOR_EFF') {
            stdHours = deriveStdHours(productId, workEffortId)
            if (stdHours != null) {
                BigDecimal rate = CarpaiIecSupport.toBigDecimal(parameters.rateStd, 'rateStd')
                if (rate == null) {
                    List<GenericValue> stdOps = EntityQuery.use(delegator).from('CarpaiStdRoute')
                            .where(EntityCondition.makeCondition([
                                    EntityCondition.makeCondition('productId', productId),
                                    EntityCondition.makeCondition('statusId', 'IEC_STD_ACTIVE')],
                                    EntityOperator.AND))
                            .orderBy('opSeqId').queryList()
                    rate = stdOps ? stdOps.first().getBigDecimal('ratePerHour') : null
                }
                if (rate != null) {
                    stdAmount = stdHours.multiply(rate).setScale(2, RoundingMode.HALF_UP)
                }
            }
        }
        if (stdAmount == null) {
            return fail(422, 42267, "stdAmount 必填（${varianceType} 类型无法自动推导标准金额，请显式传入）")
        }
        if (stdAmount < BigDecimal.ZERO) {
            return fail(422, 42267, 'stdAmount 不能为负数')
        }
        BigDecimal amount = actualAmount.subtract(stdAmount)
        Timestamp asOfDate = CarpaiIecSupport.parseDateTime(parameters.asOfDate, 'asOfDate') ?: UtilDateTime.nowTimestamp()

        // 唯一键 (workEffortId, productId, varianceType)：存在则覆盖重算（UPSERT）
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
            row = existing
            GenericValue update = delegator.makeValue('CarpaiCostVariance', [varianceId: row.varianceId])
            update.set('actualAmount', actualAmount)
            update.set('stdAmount', stdAmount)
            update.set('amount', amount)
            update.set('asOfDate', asOfDate)
            BigDecimal actualHours = CarpaiIecSupport.toBigDecimal(parameters.actualHours, 'actualHours')
            if (actualHours != null) {
                update.set('actualHours', actualHours)
            }
            if (stdHours != null) {
                update.set('stdHours', stdHours)
            }
            BigDecimal rateStd = CarpaiIecSupport.toBigDecimal(parameters.rateStd, 'rateStd')
            if (rateStd != null) {
                update.set('rateStd', rateStd)
            }
            BigDecimal rateActual = CarpaiIecSupport.toBigDecimal(parameters.rateActual, 'rateActual')
            if (rateActual != null) {
                update.set('rateActual', rateActual)
            }
            if (parameters.remarks != null) {
                update.set('remarks', parameters.remarks.toString())
            }
            update.store()
            row = EntityQuery.use(delegator).from('CarpaiCostVariance')
                    .where('varianceId', row.varianceId).queryOne()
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
            BigDecimal actualHours = CarpaiIecSupport.toBigDecimal(parameters.actualHours, 'actualHours')
            if (actualHours != null) {
                row.set('actualHours', actualHours)
            }
            if (stdHours != null) {
                row.set('stdHours', stdHours)
            }
            BigDecimal rateStd = CarpaiIecSupport.toBigDecimal(parameters.rateStd, 'rateStd')
            if (rateStd != null) {
                row.set('rateStd', rateStd)
            }
            BigDecimal rateActual = CarpaiIecSupport.toBigDecimal(parameters.rateActual, 'rateActual')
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
        return ok([variance: varianceView(row), recalculated: recalculated], recalculated ? 200 : 201)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "成本差异计算失败: ${e.message}")
    }
}

Map carpaiIec2ListCostVariances() {
    try {
        List conditions = []
        if (parameters.productId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('productId', parameters.productId.toString().trim()))
        }
        if (parameters.workEffortId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('workEffortId', parameters.workEffortId.toString().trim()))
        }
        if (parameters.varianceType?.toString()?.trim()) {
            String varianceType = CarpaiIecSupport.normalizeUpper(parameters.varianceType)
            if (!(varianceType in CarpaiIecSupport.VARIANCE_TYPES)) {
                return fail(422, 42267, "varianceType 非法（应为 ${CarpaiIecSupport.VARIANCE_TYPES.join('/')}）: ${parameters.varianceType}")
            }
            conditions.add(EntityCondition.makeCondition('varianceType', varianceType))
        }
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru')
        if (windowFrom != null) {
            conditions.add(EntityCondition.makeCondition('asOfDate', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom))
        }
        if (windowThru != null) {
            conditions.add(EntityCondition.makeCondition('asOfDate', EntityOperator.LESS_THAN_EQUAL_TO, windowThru))
        }
        if (windowFrom != null && windowThru != null && !windowThru.after(windowFrom)) {
            return fail(422, 42267, '窗口非法：windowThru 必须晚于 windowFrom')
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiCostVariance')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('-asOfDate')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        BigDecimal totalAmount = BigDecimal.ZERO
        for (GenericValue row in rows) {
            items.add(varianceView(row))
            totalAmount = totalAmount.add(row.getBigDecimal('amount') ?: BigDecimal.ZERO)
        }
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex,
                   totalAmount: totalAmount.setScale(2, RoundingMode.HALF_UP)])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "成本差异查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 防错检查点（配置 + 执行留痕）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2SavePokaYoke() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可维护防错检查点')
    }
    try {
        String checkpointId = parameters.checkpointId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (checkpointId) {
            row = EntityQuery.use(delegator).from('CarpaiPokaYokeCheck')
                    .where('checkpointId', checkpointId).queryOne()
            if (!row) {
                return fail(404, 40448, "防错检查点不存在：${checkpointId}")
            }
        } else {
            String lineId = parameters.lineId?.toString()?.trim()
            if (!lineId) {
                return fail(422, 42267, 'lineId 必填')
            }
            if (!EntityQuery.use(delegator).from('CarpaiManufacturingLine').where('lineId', lineId).queryOne()) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            Long opSeqId = CarpaiIecSupport.toLong(parameters.opSeqId, 'opSeqId')
            if (opSeqId == null || opSeqId < 0) {
                return fail(422, 42267, "opSeqId 必填（≥0 整数）: ${parameters.opSeqId}")
            }
            String checkType = CarpaiIecSupport.normalizeUpper(parameters.checkType)
            if (!checkType || !(checkType in CarpaiIecSupport.CHECK_TYPES)) {
                return fail(422, 42267, "checkType 非法（应为 ${CarpaiIecSupport.CHECK_TYPES.join('/')}）: ${parameters.checkType}")
            }
            // 多条件合并为单个 EntityCondition（EntityQuery.where 每次调用覆盖上一次条件）
            if (EntityQuery.use(delegator).from('CarpaiPokaYokeCheck')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('lineId', lineId),
                            EntityCondition.makeCondition('opSeqId', opSeqId),
                            EntityCondition.makeCondition('checkType', checkType)],
                            EntityOperator.AND)).queryCount() > 0) {
                return fail(409, 40924, "防错检查点冲突：lineId=${lineId} opSeqId=${opSeqId} checkType=${checkType} 已存在")
            }
            String failureAction = CarpaiIecSupport.normalizeUpper(parameters.failureAction) ?: 'ALARM'
            if (!(failureAction in CarpaiIecSupport.FAILURE_ACTIONS)) {
                return fail(422, 42267, "failureAction 非法（应为 ${CarpaiIecSupport.FAILURE_ACTIONS.join('/')}）: ${parameters.failureAction}")
            }
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId) ?: 'CHECK_STATUS_ACTIVE'
            if (!(statusId in CarpaiIecSupport.CHECK_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 CHECK_STATUS_ACTIVE/CHECK_STATUS_DISABLED）: ${parameters.statusId}")
            }
            row = delegator.makeValue('CarpaiPokaYokeCheck', [
                    checkpointId: delegator.getNextSeqId('CarpaiPokaYokeCheck'),
                    lineId      : lineId,
                    opSeqId     : opSeqId,
                    checkType   : checkType,
                    failureAction: failureAction,
                    statusId    : statusId,
                    failCount   : 0L,
            ])
            if (parameters.checkItemName?.toString()?.trim()) {
                row.set('checkItemName', parameters.checkItemName.toString().trim())
            }
            if (parameters.remarks != null) {
                row.set('remarks', parameters.remarks.toString())
            }
            row.set('createdByUserLogin', userLoginId)
            row.set('createdDate', UtilDateTime.nowTimestamp())
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiPokaYokeCheck', [checkpointId: row.checkpointId])
        boolean any = false
        if (parameters.checkItemName?.toString()?.trim()) {
            update.set('checkItemName', parameters.checkItemName.toString().trim()); any = true
        }
        if (parameters.failureAction != null) {
            String failureAction = CarpaiIecSupport.normalizeUpper(parameters.failureAction)
            if (!(failureAction in CarpaiIecSupport.FAILURE_ACTIONS)) {
                return fail(422, 42267, "failureAction 非法（应为 ${CarpaiIecSupport.FAILURE_ACTIONS.join('/')}）: ${parameters.failureAction}")
            }
            update.set('failureAction', failureAction); any = true
        }
        if (parameters.statusId != null) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.CHECK_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 CHECK_STATUS_ACTIVE/CHECK_STATUS_DISABLED）: ${parameters.statusId}")
            }
            update.set('statusId', statusId); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        // 执行语义：lastCheckResult 传 PASS/FAIL → 留痕；FAIL 时 failCount+1 并回 failureAction
        String lastCheckResult = CarpaiIecSupport.normalizeUpper(parameters.lastCheckResult)
        String returnedFailureAction = null
        if (lastCheckResult) {
            if (!(lastCheckResult in CarpaiIecSupport.CHECK_RESULTS)) {
                return fail(422, 42267, "lastCheckResult 非法（应为 CHECK_RESULT_PASS/CHECK_RESULT_FAIL）: ${parameters.lastCheckResult}")
            }
            update.set('lastCheckResult', lastCheckResult)
            update.set('lastCheckedDate', UtilDateTime.nowTimestamp())
            if (lastCheckResult == 'CHECK_RESULT_FAIL') {
                long newFailCount = (row.getLong('failCount') ?: 0L) + 1L
                update.set('failCount', newFailCount)
                returnedFailureAction = row.getString('failureAction')
            }
            any = true
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiPokaYokeCheck')
                .where('checkpointId', row.checkpointId).queryOne()
        return ok([checkpoint: checkpointView(row), failureActionOnFail: returnedFailureAction], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "防错检查点保存失败: ${e.message}")
    }
}

Map carpaiIec2ListPokaYokes() {
    try {
        List conditions = []
        if (parameters.lineId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('lineId', parameters.lineId.toString().trim()))
        }
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.CHECK_STATUSES)) {
                return fail(422, 42267, "statusId 非法（应为 CHECK_STATUS_ACTIVE/CHECK_STATUS_DISABLED）: ${parameters.statusId}")
            }
            conditions.add(EntityCondition.makeCondition('statusId', statusId))
        }
        if (parameters.checkType?.toString()?.trim()) {
            String checkType = CarpaiIecSupport.normalizeUpper(parameters.checkType)
            if (!(checkType in CarpaiIecSupport.CHECK_TYPES)) {
                return fail(422, 42267, "checkType 非法（应为 ${CarpaiIecSupport.CHECK_TYPES.join('/')}）: ${parameters.checkType}")
            }
            conditions.add(EntityCondition.makeCondition('checkType', checkType))
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiPokaYokeCheck')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('lineId', 'opSeqId', 'checkType')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        for (GenericValue row in rows) {
            items.add(checkpointView(row))
        }
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "防错检查点查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// TPM 点检（登记 + 执行 + 周期推导）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec2RecordInspection() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可登记/执行 TPM 点检')
    }
    try {
        String inspectionId = parameters.inspectionId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (inspectionId) {
            row = EntityQuery.use(delegator).from('CarpaiAssetInspection')
                    .where('inspectionId', inspectionId).queryOne()
            if (!row) {
                return fail(404, 40449, "点检记录不存在：${inspectionId}")
            }
        } else {
            String facilityId = parameters.facilityId?.toString()?.trim()
            String periodType = CarpaiIecSupport.normalizeUpper(parameters.periodType)
            if (!facilityId) {
                return fail(422, 42267, 'facilityId 必填')
            }
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42267, "设施不存在：${facilityId}")
            }
            if (!periodType || !(periodType in CarpaiIecSupport.INSPECT_PERIODS)) {
                return fail(422, 42267, "periodType 非法（应为 ${CarpaiIecSupport.INSPECT_PERIODS.join('/')}）: ${parameters.periodType}")
            }
            String assetId = parameters.assetId?.toString()?.trim() ?: null
            if (assetId &&
                    !EntityQuery.use(delegator).from('FixedAsset').where('fixedAssetId', assetId).queryOne()) {
                return fail(422, 42267, "固定资产不存在：${assetId}")
            }
            row = delegator.makeValue('CarpaiAssetInspection', [
                    inspectionId: delegator.getNextSeqId('CarpaiAssetInspection'),
                    facilityId  : facilityId,
                    periodType  : periodType,
            ])
            if (assetId) {
                row.set('assetId', assetId)
            }
            if (parameters.checkItemName?.toString()?.trim()) {
                row.set('checkItemName', parameters.checkItemName.toString().trim())
            }
            if (parameters.remarks != null) {
                row.set('remarks', parameters.remarks.toString())
            }
            // 首次登记：可选 result 留痕 + 按周期推导下次应检
            Timestamp now = UtilDateTime.nowTimestamp()
            String result = CarpaiIecSupport.normalizeUpper(parameters.result)
            if (result) {
                if (!(result in CarpaiIecSupport.INSPECT_RESULTS)) {
                    return fail(422, 42267, "result 非法（应为 ${CarpaiIecSupport.INSPECT_RESULTS.join('/')}）: ${parameters.result}")
                }
                row.set('result', result)
                row.set('lastInspectionDate', now)
            }
            // 计划登记：下次应检日期按周期推导（有本次结果则自 now，否则自 now 排下一周期）
            row.set('nextInspectionDate', nextInspectionDate(periodType, now))
            if (parameters.operatorUserLogin?.toString()?.trim()) {
                row.set('operatorUserLogin', parameters.operatorUserLogin.toString().trim())
            }
            row.set('createdByUserLogin', userLoginId)
            row.set('createdDate', now)
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiAssetInspection', [inspectionId: row.inspectionId])
        boolean any = false
        if (created) {
            // 创建路径字段已在 makeValue 设置，无需 update
            return ok([inspection: inspectionView(row)], 201)
        }
        // 执行语义：result 传 → 更新 result/lastInspectionDate=now，nextInspectionDate 按周期重新推导
        String result = CarpaiIecSupport.normalizeUpper(parameters.result)
        if (result) {
            if (!(result in CarpaiIecSupport.INSPECT_RESULTS)) {
                return fail(422, 42267, "result 非法（应为 ${CarpaiIecSupport.INSPECT_RESULTS.join('/')}）: ${parameters.result}")
            }
            Timestamp now = UtilDateTime.nowTimestamp()
            update.set('result', result)
            update.set('lastInspectionDate', now)
            String periodType = row.getString('periodType')
            update.set('nextInspectionDate', nextInspectionDate(periodType, now))
            any = true
        }
        if (parameters.operatorUserLogin?.toString()?.trim()) {
            update.set('operatorUserLogin', parameters.operatorUserLogin.toString().trim()); any = true
        }
        if (parameters.checkItemName?.toString()?.trim()) {
            update.set('checkItemName', parameters.checkItemName.toString().trim()); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (any) {
            update.store()
        }
        row = EntityQuery.use(delegator).from('CarpaiAssetInspection')
                .where('inspectionId', row.inspectionId).queryOne()
        return ok([inspection: inspectionView(row)], 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "TPM 点检登记失败: ${e.message}")
    }
}

Map carpaiIec2ListInspections() {
    try {
        List conditions = []
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.assetId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('assetId', parameters.assetId.toString().trim()))
        }
        if (parameters.periodType?.toString()?.trim()) {
            String periodType = CarpaiIecSupport.normalizeUpper(parameters.periodType)
            if (!(periodType in CarpaiIecSupport.INSPECT_PERIODS)) {
                return fail(422, 42267, "periodType 非法（应为 ${CarpaiIecSupport.INSPECT_PERIODS.join('/')}）: ${parameters.periodType}")
            }
            conditions.add(EntityCondition.makeCondition('periodType', periodType))
        }
        Long dueWithinDays = CarpaiIecSupport.toLong(parameters.dueWithinDays, 'dueWithinDays')
        if (dueWithinDays != null) {
            if (dueWithinDays < 0) {
                return fail(422, 42267, "dueWithinDays 必须为 ≥0 整数: ${parameters.dueWithinDays}")
            }
            Timestamp due = new Timestamp(UtilDateTime.nowTimestamp().getTime() + dueWithinDays * 24L * 60 * 60 * 1000)
            conditions.add(EntityCondition.makeCondition('nextInspectionDate', EntityOperator.LESS_THAN_EQUAL_TO, due))
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiAssetInspection')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('nextInspectionDate')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        List items = []
        for (GenericValue row in rows) {
            items.add(inspectionView(row))
        }
        return ok([items: items, count: total, pageSize: limit, pageIndex: pageIndex])
    } catch (IllegalArgumentException e) {
        return fail(422, 42267, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "TPM 点检查询失败: ${e.message}")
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
 * LABOR_EFF 标准小时推导：ACTIVE 路线标准件时（Σ stdMinutes×laborCount / 60 小时/件）× 产量。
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

/** 按点检周期推导下次应检日期（东八区，保持时刻）。 */
private Timestamp nextInspectionDate(String periodType, Timestamp base) {
    java.time.ZoneId zone = java.time.ZoneId.of('Asia/Shanghai')
    java.time.LocalDateTime dt = java.time.LocalDateTime.ofInstant(base.toInstant(), zone)
    java.time.LocalDateTime next
    switch (periodType) {
        case 'DAILY': next = dt.plusDays(1); break
        case 'WEEKLY': next = dt.plusWeeks(1); break
        case 'MONTHLY': next = dt.plusMonths(1); break
        case 'QUARTERLY': next = dt.plusMonths(3); break
        case 'YEARLY': next = dt.plusYears(1); break
        default: return null
    }
    return new Timestamp(next.atZone(zone).toInstant().toEpochMilli())
}

/** 产线视图。 */
private Map lineView(GenericValue row) {
    if (row == null) {
        return null
    }
    return [
            lineId               : row.lineId,
            lineName             : row.lineName,
            facilityId           : row.facilityId,
            taktMinutesPerPiece  : row.taktMinutesPerPiece,
            availableMinutesPerDay: row.availableMinutesPerDay,
            dailyDemand          : row.dailyDemand,
            taktComputed         : (row.getString('taktComputed') == 'Y'),
            statusId             : row.statusId,
            remarks              : row.remarks,
            createdByUserLogin   : row.createdByUserLogin,
            createdDate          : row.createdDate,
    ]
}

/** 产线视图 + 工序展开。 */
private Map lineWithOps(GenericValue row) {
    Map view = lineView(row)
    List<GenericValue> ops = EntityQuery.use(delegator).from('CarpaiLineOperation')
            .where('lineId', row.lineId).orderBy('opSeqId').queryList()
    List opList = []
    for (GenericValue op in ops) {
        opList.add(lineOpView(op))
    }
    view.put('operations', opList)
    return view
}

/** 线工序视图。 */
private Map lineOpView(GenericValue row) {
    if (row == null) {
        return null
    }
    return [
            lineOpId             : row.lineOpId,
            lineId               : row.lineId,
            opSeqId              : row.opSeqId,
            operationName        : row.operationName,
            cycleTimeStd         : row.cycleTimeStd,
            laborCount           : row.laborCount,
            workstationFacilityId: row.workstationFacilityId,
            remarks              : row.remarks,
            createdByUserLogin   : row.createdByUserLogin,
            createdDate          : row.createdDate,
    ]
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

/** 防错检查点视图。 */
private Map checkpointView(GenericValue row) {
    if (row == null) {
        return null
    }
    return [
            checkpointId    : row.checkpointId,
            lineId          : row.lineId,
            opSeqId         : row.opSeqId,
            checkType       : row.checkType,
            checkItemName   : row.checkItemName,
            failureAction   : row.failureAction,
            statusId        : row.statusId,
            lastCheckResult : row.lastCheckResult,
            lastCheckedDate : row.lastCheckedDate,
            failCount       : row.failCount,
            remarks         : row.remarks,
            createdByUserLogin: row.createdByUserLogin,
            createdDate     : row.createdDate,
    ]
}

/** TPM 点检视图。 */
private Map inspectionView(GenericValue row) {
    if (row == null) {
        return null
    }
    return [
            inspectionId        : row.inspectionId,
            assetId             : row.assetId,
            facilityId          : row.facilityId,
            periodType          : row.periodType,
            checkItemName       : row.checkItemName,
            lastInspectionDate  : row.lastInspectionDate,
            nextInspectionDate  : row.nextInspectionDate,
            result              : row.result,
            operatorUserLogin   : row.operatorUserLogin,
            remarks             : row.remarks,
            createdByUserLogin  : row.createdByUserLogin,
            createdDate         : row.createdDate,
    ]
}
