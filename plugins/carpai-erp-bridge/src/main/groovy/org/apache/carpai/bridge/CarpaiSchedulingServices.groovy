/*
 * 排产（PS）基础排班切片（第二优先第 1/2 项，路线约束见 docs/blueprints/mes-ps-scheduling.md）：
 *   carpaiSchedulingLoadOverview 有限产能负荷总览：工位×日窗口的人/机负荷 vs 容量、利用率、超载预警
 *   carpaiSchedulingWarnings     预警清单：超载（OVERLOAD）/ 缺口（UNDERSTAFF）/ 无排班（NO_ASSIGN）
 *   carpaiSchedulingBoard        排班表：日/周窗口的「日期×班次×工位」分配矩阵（PS 基础排班看板）
 *   carpaiSchedulingAssignSave   排班分配保存（幂等 upsert：同工位+班次+日期+人员/设备 → 覆盖）
 *
 * 人机混合产能口径（不照搬重型全自动 SFC/APS 模型）：
 *   - MACHINE 关键节点：容量 = machineCapacityHours（机时/班），负荷 = 分配 plannedHours；
 *   - MANUAL 半机械化：容量 = 排班人数 × 班次净工时 hoursPerShift（人数不足记 UNDERSTAFF 缺口），
 *     负荷 = 分配 plannedHours 合计；
 *   - HYBRID：人侧按 MANUAL 口径 + 机侧按 MACHINE 口径分别评估；
 *   - 效率修正因子 efficiencyPct 来自工效分析切片（CarpaiStdRoute 标准工时 vs 实测），
 *     无数据时按 100% 提示（不编造）。
 * 错误码复用 42260/42263/40434/50001，不新增。APS 工序级排程/方案版本为第三阶段预留。
 */
package org.apache.carpai.bridge

import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.math.RoundingMode
import java.nio.charset.StandardCharsets
import java.sql.Timestamp
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// ──────────────────────────────────────────────────────────────────────
// 有限产能负荷总览：按工位汇总人/机负荷与容量
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingLoadOverview() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (dateFrom && dateTo && dateFrom.after(dateTo)) {
            return fail(422, 42260, 'dateFrom 不能晚于 dateTo')
        }

        List condList = [EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'PS_WS_ACTIVE')]
        if (facilityId) condList.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> stations = EntityQuery.use(delegator).from('CarpaiWorkstation')
                .where(EntityCondition.makeCondition(condList, EntityOperator.AND))
                .orderBy('workstationCode').maxRows(500).queryList()

        List<GenericValue> assigns = queryAssignsInWindow(dateFrom, dateTo)
        // 分配按工位分组
        Map<String, List<GenericValue>> byStation = [:].withDefault { [] }
        for (GenericValue a in assigns) {
            byStation.put(a.getString('workstationId'), byStation.get(a.getString('workstationId')) + [a])
        }

        // 班次时长字典（容量计算用）
        Map<String, BigDecimal> shiftHours = [:]
        for (GenericValue s in EntityQuery.use(delegator).from('CarpaiShiftTemplate')
                .where('statusId', 'PS_SHIFT_ACTIVE').maxRows(50).queryList()) {
            shiftHours.put(s.getString('shiftCode'), s.getBigDecimal('hoursPerShift') ?: new BigDecimal('8'))
        }

        List<Map> rows = stations.collect { GenericValue ws ->
            buildStationLoad(ws, byStation.get(ws.getString('workstationId')) ?: [], shiftHours)
        }
        List<Map> overloaded = rows.findAll { it.status == 'OVERLOAD' }
        List<Map> understaffed = rows.findAll { it.status == 'UNDERSTAFF' }

        return ok([window      : [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                                  dateTo  : CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId],
                   stationCount: rows.size(),
                   overloadCount   : overloaded.size(),
                   understaffCount : understaffed.size(),
                   stations      : rows])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "负荷总览查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 预警清单：超载 / 人员缺口 / 无排班（提示性，不做优化求解）
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingWarnings() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()

        Map overview = carpaiSchedulingLoadOverview()
        if (overview.code != 0) return overview
        List<Map> warnings = []
        for (Map st in overview.data.stations) {
            if (st.status == 'OVERLOAD') {
                warnings.add([type: 'OVERLOAD', severity: 'HIGH', workstationId: st.workstationId,
                              workstationCode: st.workstationCode,
                              message: "负荷 ${st.loadHours}h 超容量 ${st.capacityHours}h（利用率 ${st.utilizationPct}%）",
                              utilizationPct: st.utilizationPct])
            } else if (st.status == 'UNDERSTAFF') {
                warnings.add([type: 'UNDERSTAFF', severity: 'MEDIUM', workstationId: st.workstationId,
                              workstationCode: st.workstationCode,
                              message: "排班人数 ${st.assignedHeadcount} 低于标准 ${st.stdHeadcount}",
                              assignedHeadcount: st.assignedHeadcount, stdHeadcount: st.stdHeadcount])
            } else if (st.status == 'NO_ASSIGN') {
                warnings.add([type: 'NO_ASSIGN', severity: 'LOW', workstationId: st.workstationId,
                              workstationCode: st.workstationCode,
                              message: '窗口内无任何排班分配'])
            }
        }
        return ok([warningCount: warnings.size(), warnings: warnings])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "预警查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 排班表：日/周窗口「日期×班次×工位」分配矩阵（PS 基础排班看板数据源）
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingBoard() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()
        // 缺省窗口：今天起 7 天
        if (!dateFrom) dateFrom = truncateDay(new Timestamp(System.currentTimeMillis()))
        if (!dateTo) {
            java.util.Calendar cal = java.util.Calendar.getInstance()
            cal.setTime(dateFrom)
            cal.add(java.util.Calendar.DAY_OF_MONTH, 6)
            dateTo = truncateDay(cal.getTime())
        }
        if (dateFrom.after(dateTo)) return fail(422, 42260, 'dateFrom 不能晚于 dateTo')

        List condList = [EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'PS_WS_ACTIVE')]
        if (facilityId) condList.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> stations = EntityQuery.use(delegator).from('CarpaiWorkstation')
                .where(EntityCondition.makeCondition(condList, EntityOperator.AND))
                .orderBy('workstationCode').maxRows(500).queryList()
        Map<String, Map> stationIndex = [:]
        for (GenericValue ws in stations) {
            stationIndex.put(ws.getString('workstationId'),
                    [workstationId: ws.getString('workstationId'), workstationCode: ws.getString('workstationCode'),
                     workstationName: ws.getString('workstationName'), resourceType: ws.getString('resourceType')])
        }

        List<GenericValue> shifts = EntityQuery.use(delegator).from('CarpaiShiftTemplate')
                .where('statusId', 'PS_SHIFT_ACTIVE').orderBy('shiftCode').maxRows(50).queryList()
        List<Map> shiftList = shifts.collect {
            [shiftTemplateId: it.getString('shiftTemplateId'), shiftCode: it.getString('shiftCode'),
             shiftName: it.getString('shiftName'), hoursPerShift: it.getBigDecimal('hoursPerShift')]
        }

        List<GenericValue> assigns = queryAssignsInWindow(dateFrom, dateTo)
        List<Map> cells = assigns.findAll { stationIndex.containsKey(it.getString('workstationId')) }.collect { GenericValue a ->
            [assignId       : a.getString('assignId'),
             workstationId  : a.getString('workstationId'),
             workstationCode: stationIndex.get(a.getString('workstationId')).workstationCode,
             shiftTemplateId: a.getString('shiftTemplateId'),
             assignDate     : a.getTimestamp('assignDate')?.toString()?.take(10),
             partyId        : a.getString('partyId'),
             teamLabel      : a.getString('teamLabel'),
             equipmentId    : a.getString('equipmentId'),
             plannedHours   : a.getBigDecimal('plannedHours'),
             statusId       : a.getString('statusId')]
        }

        // 按日期分组（看板行）
        Map<String, List<Map>> byDay = [:].withDefault { [] }
        for (Map c in cells) byDay.put(c.assignDate ?: '(无日期)', byDay.get(c.assignDate ?: '(无日期)') + [c])

        return ok([window      : [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                                  dateTo  : CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId],
                   stations    : stations.collect { stationIndex.get(it.getString('workstationId')) },
                   shifts      : shiftList,
                   assignCount : cells.size(),
                   byDay       : byDay.collect { String day, List<Map> list -> [day: day, cells: list] }.sort { it.day }])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "排班表查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 排班分配保存（写切片；幂等 upsert：同 工位+班次+日期+人员/设备 → 覆盖 plannedHours）
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingAssignSave() {
    try {
        String workstationId = text(parameters.workstationId)
        String shiftTemplateId = text(parameters.shiftTemplateId)
        String assignDateRaw = text(parameters.assignDate)
        if (!workstationId || !shiftTemplateId || !assignDateRaw) {
            return fail(422, 42263, 'workstationId/shiftTemplateId/assignDate 必填')
        }
        Timestamp assignDate = CarpaiMesSupport.parseMesTimestamp(assignDateRaw)
        GenericValue ws = EntityQuery.use(delegator).from('CarpaiWorkstation')
                .where('workstationId', workstationId).queryOne()
        if (ws == null) return fail(404, 40434, "工位不存在：${workstationId}")
        GenericValue shift = EntityQuery.use(delegator).from('CarpaiShiftTemplate')
                .where('shiftTemplateId', shiftTemplateId).queryOne()
        if (shift == null) return fail(404, 40434, "班次模板不存在：${shiftTemplateId}")

        String partyId = text(parameters.partyId)
        String teamLabel = text(parameters.teamLabel)
        String equipmentId = text(parameters.equipmentId)
        if (!partyId && !teamLabel && !equipmentId) {
            return fail(422, 42263, 'partyId/teamLabel/equipmentId 至少其一')
        }
        BigDecimal plannedHours = parameters.plannedHours != null ?
                CarpaiMesSupport.toBigDecimal(parameters.plannedHours) : shift.getBigDecimal('hoursPerShift')
        if (plannedHours == null || plannedHours <= BigDecimal.ZERO) {
            return fail(422, 42260, 'plannedHours 必须为正数')
        }
        String statusId = text(parameters.statusId) ?: 'PS_ASSIGN_CONFIRMED'
        if (!(statusId in ['PS_ASSIGN_CONFIRMED', 'PS_ASSIGN_CANCELLED'])) {
            return fail(422, 42260, "statusId 非法：${statusId}")
        }

        // 幂等 upsert：同 工位+班次+当日+人员/设备 的既有分配 → 覆盖
        List condList = [EntityCondition.makeCondition('workstationId', EntityOperator.EQUALS, workstationId),
                         EntityCondition.makeCondition('shiftTemplateId', EntityOperator.EQUALS, shiftTemplateId),
                         EntityCondition.makeCondition('assignDate', EntityOperator.EQUALS, assignDate)]
        // EntityOperator 无 IS_NULL 常量；OFBiz EQUALS 传 null 即生成 IS NULL 条件
        condList.add(EntityCondition.makeCondition('partyId', EntityOperator.EQUALS, partyId))
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiWorkstationAssign')
                .where(EntityCondition.makeCondition(condList, EntityOperator.AND)).queryOne()
        String assignId
        if (existing != null) {
            existing.set('plannedHours', plannedHours)
            existing.set('statusId', statusId)
            existing.set('remarks', text(parameters.remarks) ?: existing.getString('remarks'))
            existing.store()
            assignId = existing.getString('assignId')
        } else {
            assignId = delegator.getNextSeqId('CarpaiWorkstationAssign')
            delegator.create('CarpaiWorkstationAssign', [
                    assignId        : assignId,
                    workstationId   : workstationId,
                    shiftTemplateId : shiftTemplateId,
                    assignDate      : assignDate,
                    partyId         : partyId,
                    teamLabel       : teamLabel,
                    equipmentId     : equipmentId,
                    plannedHours    : plannedHours,
                    statusId        : statusId,
                    remarks         : text(parameters.remarks),
                    // userLogin 是 GenericValue，必须取其 userLoginId 字符串（直接 toString 会超 id 字段 20 字符上限）
                    createdByUserLogin: parameters.userLogin?.getString('userLoginId'),
                    createdDate     : new Timestamp(System.currentTimeMillis()),
            ])
        }
        return ok([assignId: assignId, workstationId: workstationId, assignDate: assignDate.toString().take(10),
                   shiftCode: shift.getString('shiftCode'), plannedHours: plannedHours, statusId: statusId,
                   updated: existing != null])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "排班保存失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 交期风险维度：订单交期（WorkEffort.estimatedCompletionDate）vs 负荷窗口提示
//   提示性口径：窗口内 OVERLOAD/UNDERSTAFF 工位 → HIGH；
//               窗口内全部 NO_ASSIGN（无产能投放）→ MEDIUM；
//               窗口未覆盖交期 → LOW（未排提示）；其余 LOW。
//   不做优化求解；交期缺失的工单记 dueDate=null 归入 UNKNOWN 提示。
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingRisk() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (dateFrom && dateTo && dateFrom.after(dateTo)) {
            return fail(422, 42260, 'dateFrom 不能晚于 dateTo')
        }

        // 窗口缺省：今起 7 天（与 board 一致）
        if (!dateFrom) dateFrom = truncateDay(new Timestamp(System.currentTimeMillis()))
        if (!dateTo) {
            java.util.Calendar cal = java.util.Calendar.getInstance()
            cal.setTime(dateFrom)
            cal.add(java.util.Calendar.DAY_OF_MONTH, 6)
            dateTo = truncateDay(cal.getTime())
        }

        // 只读复用负荷总览（同窗口同设施），取其工位状态做风险标注
        // 注意：parameters.dateFrom/dateTo 是 String，暂存变量必须声明为 String
        String savedFrom = parameters.dateFrom
        String savedTo = parameters.dateTo
        parameters.dateFrom = CarpaiMesSupport.formatMesTimestamp(dateFrom)
        parameters.dateTo = CarpaiMesSupport.formatMesTimestamp(dateTo)
        Map overview = carpaiSchedulingLoadOverview()
        parameters.dateFrom = savedFrom
        parameters.dateTo = savedTo
        if (overview.code != 0) return overview

        List<Map> riskyStations = overview.data.stations.findAll { it.status in ['OVERLOAD', 'UNDERSTAFF'] }
        boolean windowHasCapacity = overview.data.stations.any { it.status != 'NO_ASSIGN' }

        // 在制/已下达工单（同步档案 mesStatus RELEASED/IN_PROGRESS）按交期对齐窗口
        List condList = [EntityCondition.makeCondition('mesStatus', EntityOperator.IN, ['RELEASED', 'IN_PROGRESS'])]
        if (facilityId) condList.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where(EntityCondition.makeCondition(condList, EntityOperator.AND))
                .orderBy('lastReportTs').maxRows(500).queryList()

        List<Map> orders = syncs.collect { GenericValue s ->
            GenericValue we = EntityQuery.use(delegator).from('WorkEffort')
                    .where('workEffortId', s.getString('workEffortId')).queryOne()
            Timestamp due = we?.getTimestamp('estimatedCompletionDate')
            String risk
            if (due == null) {
                risk = 'UNKNOWN'
            } else if (due.before(dateFrom)) {
                risk = windowHasCapacity && !riskyStations.isEmpty() ? 'HIGH' : 'MEDIUM'
            } else if (due.after(dateTo)) {
                risk = 'LOW'
            } else {
                risk = riskyStations.isEmpty() ? 'LOW' : (riskyStations.any { it.status == 'OVERLOAD' } ? 'HIGH' : 'MEDIUM')
            }
            [workEffortId    : s.getString('workEffortId'),
             woId            : s.getString('woId'),
             productId       : s.getString('productId'),
             mesStatus       : s.getString('mesStatus'),
             dueDate         : CarpaiMesSupport.formatMesTimestamp(due),
             riskLevel       : risk,
             riskMessage     : riskMessage(risk, due, riskyStations)]
        }
        // HIGH 优先，其次 MEDIUM，再 LOW，最后 UNKNOWN；同级按交期升序
        List riskOrder = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']
        orders.sort { Map a, Map b ->
            int ra = riskOrder.indexOf(a.riskLevel)
            int rb = riskOrder.indexOf(b.riskLevel)
            ra != rb ? ra <=> rb : (a.dueDate ?: '') <=> (b.dueDate ?: '')
        }

        return ok([window      : [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                                  dateTo  : CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId],
                   orderCount  : orders.size(),
                   highCount   : orders.count { it.riskLevel == 'HIGH' },
                   mediumCount : orders.count { it.riskLevel == 'MEDIUM' },
                   lowCount    : orders.count { it.riskLevel == 'LOW' },
                   unknownCount: orders.count { it.riskLevel == 'UNKNOWN' },
                   riskyStationCount: riskyStations.size(),
                   orders      : orders])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "交期风险查询失败: ${e.message}")
    }
}

private static String riskMessage(String risk, Timestamp due, List<Map> riskyStations) {
    String dueHint = due == null ? '无交期' : "交期 ${due.toString().take(10)}"
    if (risk == 'HIGH') {
        return "${dueHint}；窗口内 ${riskyStations.count { it.status == 'OVERLOAD' }} 个超载工位"
    }
    if (risk == 'MEDIUM') return "${dueHint}；窗口内产能存在缺口或无投放"
    if (risk == 'UNKNOWN') return '工单无交期（estimatedCompletionDate 为空），无法对齐窗口'
    return "${dueHint}；窗口内容能可覆盖"
}

// ──────────────────────────────────────────────────────────────────────
// 工位主数据维护（PS_WS_ACTIVE/PS_WS_DISABLED；workstationCode 唯一冲突 40919）
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingWorkstationSave() {
    try {
        String workstationCode = text(parameters.workstationCode)
        String workstationName = text(parameters.workstationName)
        String resourceType = text(parameters.resourceType) ?: 'MANUAL'
        if (!workstationCode) return fail(422, 42263, 'workstationCode 必填')
        if (!(resourceType in ['MACHINE', 'MANUAL', 'HYBRID'])) {
            return fail(422, 42260, "resourceType 非法：${resourceType}（应为 MACHINE/MANUAL/HYBRID）")
        }
        BigDecimal laborCountStd = parameters.laborCountStd != null ?
                CarpaiMesSupport.toBigDecimal(parameters.laborCountStd) : null
        BigDecimal machineCapacityHours = parameters.machineCapacityHours != null ?
                CarpaiMesSupport.toBigDecimal(parameters.machineCapacityHours) : null
        if (laborCountStd != null && laborCountStd < BigDecimal.ZERO) {
            return fail(422, 42260, 'laborCountStd 不能为负')
        }
        if (machineCapacityHours != null && machineCapacityHours < BigDecimal.ZERO) {
            return fail(422, 42260, 'machineCapacityHours 不能为负')
        }
        String statusId = text(parameters.statusId) ?: 'PS_WS_ACTIVE'
        if (!(statusId in ['PS_WS_ACTIVE', 'PS_WS_DISABLED'])) {
            return fail(422, 42260, "statusId 非法：${statusId}")
        }

        // 按 workstationCode 定位（幂等 upsert）
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiWorkstation')
                .where('workstationCode', workstationCode).queryOne()
        if (existing != null) {
            existing.set('workstationName', workstationName ?: existing.getString('workstationName'))
            existing.set('resourceType', resourceType)
            if (laborCountStd != null) existing.set('laborCountStd', laborCountStd)
            if (machineCapacityHours != null) existing.set('machineCapacityHours', machineCapacityHours)
            existing.set('statusId', statusId)
            existing.set('remarks', text(parameters.remarks) ?: existing.getString('remarks'))
            existing.store()
            return ok([workstationId: existing.getString('workstationId'), workstationCode: workstationCode,
                       resourceType: resourceType, statusId: statusId, updated: true])
        }
        String workstationId = delegator.getNextSeqId('CarpaiWorkstation')
        delegator.create('CarpaiWorkstation', [
                workstationId       : workstationId,
                workstationCode     : workstationCode,
                workstationName     : workstationName ?: workstationCode,
                facilityId          : text(parameters.facilityId),
                resourceType        : resourceType,
                laborCountStd       : laborCountStd,
                machineCapacityHours: machineCapacityHours,
                statusId            : statusId,
                remarks             : text(parameters.remarks),
                createdByUserLogin  : parameters.userLogin?.getString('userLoginId'),
                createdDate         : new Timestamp(System.currentTimeMillis()),
        ])
        return ok([workstationId: workstationId, workstationCode: workstationCode,
                   resourceType: resourceType, statusId: statusId, updated: false])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "工位保存失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 班次模板维护（PS_SHIFT_ACTIVE/PS_SHIFT_DISABLED；shiftCode 唯一冲突 40919）
// ──────────────────────────────────────────────────────────────────────
Map carpaiSchedulingShiftSave() {
    try {
        String shiftCode = text(parameters.shiftCode)
        if (!shiftCode) return fail(422, 42263, 'shiftCode 必填')
        BigDecimal hoursPerShift = parameters.hoursPerShift != null ?
                CarpaiMesSupport.toBigDecimal(parameters.hoursPerShift) : null
        if (hoursPerShift != null && hoursPerShift <= BigDecimal.ZERO) {
            return fail(422, 42260, 'hoursPerShift 必须为正数')
        }
        String startHhmm = text(parameters.startHhmm)
        String endHhmm = text(parameters.endHhmm)
        if (startHhmm && !startHhmm.matches('\\d{2}:?\\d{2}')) {
            return fail(422, 42260, "startHhmm 非法：${startHhmm}（应为 HH:mm）")
        }
        if (endHhmm && !endHhmm.matches('\\d{2}:?\\d{2}')) {
            return fail(422, 42260, "endHhmm 非法：${endHhmm}（应为 HH:mm）")
        }
        String statusId = text(parameters.statusId) ?: 'PS_SHIFT_ACTIVE'
        if (!(statusId in ['PS_SHIFT_ACTIVE', 'PS_SHIFT_DISABLED'])) {
            return fail(422, 42260, "statusId 非法：${statusId}")
        }

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiShiftTemplate')
                .where('shiftCode', shiftCode).queryOne()
        if (existing != null) {
            existing.set('shiftName', text(parameters.shiftName) ?: existing.getString('shiftName'))
            if (startHhmm) existing.set('startHhmm', startHhmm)
            if (endHhmm) existing.set('endHhmm', endHhmm)
            if (hoursPerShift != null) existing.set('hoursPerShift', hoursPerShift)
            existing.set('statusId', statusId)
            existing.set('remarks', text(parameters.remarks) ?: existing.getString('remarks'))
            existing.store()
            return ok([shiftTemplateId: existing.getString('shiftTemplateId'), shiftCode: shiftCode,
                       statusId: statusId, updated: true])
        }
        String shiftTemplateId = delegator.getNextSeqId('CarpaiShiftTemplate')
        delegator.create('CarpaiShiftTemplate', [
                shiftTemplateId   : shiftTemplateId,
                shiftCode         : shiftCode,
                shiftName         : text(parameters.shiftName) ?: shiftCode,
                startHhmm         : startHhmm,
                endHhmm           : endHhmm,
                hoursPerShift     : hoursPerShift,
                statusId          : statusId,
                remarks           : text(parameters.remarks),
                createdByUserLogin: parameters.userLogin?.getString('userLoginId'),
                createdDate       : new Timestamp(System.currentTimeMillis()),
        ])
        return ok([shiftTemplateId: shiftTemplateId, shiftCode: shiftCode,
                   statusId: statusId, updated: false])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "班次保存失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 内部：窗口内有效分配（排除 CANCELLED）
// ──────────────────────────────────────────────────────────────────────
private List<GenericValue> queryAssignsInWindow(Timestamp dateFrom, Timestamp dateTo) {
    List condList = [EntityCondition.makeCondition('statusId', EntityOperator.NOT_EQUAL, 'PS_ASSIGN_CANCELLED')]
    if (dateFrom) condList.add(EntityCondition.makeCondition('assignDate', EntityOperator.GREATER_THAN_EQUAL_TO, dateFrom))
    if (dateTo) {
        // dateTo 当日 23:59:59 之前（assignDate 存当日零点，用 < dateTo+1天 覆盖整天）
        java.util.Calendar cal = java.util.Calendar.getInstance()
        cal.setTime(dateTo)
        cal.add(java.util.Calendar.DAY_OF_MONTH, 1)
        condList.add(EntityCondition.makeCondition('assignDate', EntityOperator.LESS_THAN, new Timestamp(cal.getTimeInMillis())))
    }
    return EntityQuery.use(delegator).from('CarpaiWorkstationAssign')
            .where(EntityCondition.makeCondition(condList, EntityOperator.AND))
            .orderBy('assignDate').maxRows(5000).queryList()
}

// ──────────────────────────────────────────────────────────────────────
// 内部：单工位负荷计算（人机混合口径）
//   机侧容量 machineCapacityHours×班次数；人侧容量 标准人数×班次净工时；
//   负荷 = 窗口内分配 plannedHours 合计（人时）+ 机时（equipmentId 非空）。
//   状态：OVERLOAD（负荷>容量）/ UNDERSTAFF（人数<标准）/ NO_ASSIGN / OK
// ──────────────────────────────────────────────────────────────────────
private Map buildStationLoad(GenericValue ws, List<GenericValue> assigns, Map<String, BigDecimal> shiftHours) {
    String resourceType = ws.getString('resourceType') ?: 'MANUAL'
    BigDecimal stdHeadcount = ws.getBigDecimal('laborCountStd') ?: (resourceType == 'MACHINE' ? BigDecimal.ZERO : BigDecimal.ONE)
    BigDecimal machineCapPerShift = ws.getBigDecimal('machineCapacityHours') ?: BigDecimal.ZERO

    // 窗口覆盖班次数：按分配里出现过的班次去重；无分配则按 1 班保守提示
    Set<String> shiftCodes = assigns.collect { it.getString('shiftTemplateId') }.findAll { it } as Set
    int shiftCount = Math.max(shiftCodes.size(), 1)

    BigDecimal machineLoad = assigns.findAll { it.getString('equipmentId') }
            .inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue a -> acc.add(a.getBigDecimal('plannedHours') ?: BigDecimal.ZERO) }
    BigDecimal laborLoad = assigns.findAll { !it.getString('equipmentId') }
            .inject(BigDecimal.ZERO) { BigDecimal acc, GenericValue a -> acc.add(a.getBigDecimal('plannedHours') ?: BigDecimal.ZERO) }
    // 排班人数：去重 partyId（无 partyId 用 teamLabel 兜底）
    Set<String> heads = assigns.collect { it.getString('partyId') ?: (it.getString('teamLabel') ? "team:${it.getString('teamLabel')}" : null) }
            .findAll { it } as Set

    BigDecimal machineCapacity = machineCapPerShift.multiply(new BigDecimal(shiftCount))
    BigDecimal shiftHoursTotal = shiftHours.values().inject(BigDecimal.ZERO) { BigDecimal acc, BigDecimal v -> acc.add(v) }
    BigDecimal laborCapacity = stdHeadcount.multiply(shiftHoursTotal > BigDecimal.ZERO ? shiftHoursTotal : new BigDecimal('8'))
            .multiply(new BigDecimal(shiftCount))

    // 人数比较显式转 BigDecimal（Integer 与 BigDecimal 的 < 在 Groovy 中不可靠）
    BigDecimal headcountVal = new BigDecimal(heads.size())
    BigDecimal capacityHours
    BigDecimal loadHours
    String status
    if (resourceType == 'MACHINE') {
        capacityHours = machineCapacity
        loadHours = machineLoad
        status = loadHours > capacityHours ? 'OVERLOAD' : 'OK'
    } else if (resourceType == 'HYBRID') {
        capacityHours = laborCapacity.max(machineCapacity)
        loadHours = laborLoad
        status = (laborLoad > laborCapacity || machineLoad > machineCapacity) ? 'OVERLOAD' :
                (headcountVal < stdHeadcount ? 'UNDERSTAFF' : 'OK')
    } else {
        capacityHours = laborCapacity
        loadHours = laborLoad
        status = assigns.isEmpty() ? 'NO_ASSIGN' :
                (laborLoad > laborCapacity ? 'OVERLOAD' :
                        (headcountVal < stdHeadcount ? 'UNDERSTAFF' : 'OK'))
    }
    BigDecimal utilizationPct = capacityHours > BigDecimal.ZERO ?
            loadHours.multiply(new BigDecimal('100')).divide(capacityHours, 2, RoundingMode.HALF_UP) : null

    [workstationId    : ws.getString('workstationId'),
     workstationCode  : ws.getString('workstationCode'),
     workstationName  : ws.getString('workstationName'),
     facilityId       : ws.getString('facilityId'),
     resourceType     : resourceType,
     stdHeadcount     : stdHeadcount,
     assignedHeadcount: heads.size(),
     shiftCount       : shiftCount,
     machineCapacityHours: machineCapacity,
     laborCapacityHours   : laborCapacity,
     capacityHours    : capacityHours,
     laborLoadHours   : laborLoad,
     machineLoadHours : machineLoad,
     loadHours        : loadHours,
     utilizationPct   : utilizationPct,
     status           : status]
}

private static Timestamp truncateDay(Date ts) {
    java.util.Calendar cal = java.util.Calendar.getInstance()
    cal.setTime(ts)
    cal.set(java.util.Calendar.HOUR_OF_DAY, 0)
    cal.set(java.util.Calendar.MINUTE, 0)
    cal.set(java.util.Calendar.SECOND, 0)
    cal.set(java.util.Calendar.MILLISECOND, 0)
    return new Timestamp(cal.getTime().time)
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

// ──────────────────────────────────────────────────────────────────────
// APS 联调（WP11/12 第一刀）：从 OFBiz PS 工单/工位实体抽取 → 组装
// /aps/v1/solve 输入 → 调用独立 APS 求解服务（Timefold 2.9，端口 8099）
//   数据源：
//     工位 = CarpaiWorkstation(statusId=PS_WS_ACTIVE[, facilityId])
//            laborCountStd / machineCapacityHours → APS 工位三态
//     工单 = CarpaiMesWorkOrderSync(mesStatus∈RELEASED/IN_PROGRESS[, facilityId])
//            + WorkEffort.estimatedCompletionDate（交期槽位）
//     工序 = CarpaiStdRoute(productId, version=max, statusId=IEC_STD_ACTIVE)
//            stdMinutes×quantityToProduce → laborHours（向上取整到 1h，最小 1h）
//   口径：
//     slotCount = dateTo − dateFrom 的工作日数（默认今起 14 天）；
//     dueSlotIndex = 工单交期距 dateFrom 的工作日偏移（夹在 [0, slotCount-1]）；
//     eligibleWorkstationIds：承接工序号匹配的工位 + 同资源类型工位池（防无资格硬约束）。
//   错误码：42260/42263/40434/50001 复用；外部 APS 不可达/非 2xx → 502 50002。
// ──────────────────────────────────────────────────────────────────────
Map carpaiApsSolve() {
    try {
        Timestamp dateFrom = parameters.dateFrom ? CarpaiMesSupport.parseMesTimestamp(parameters.dateFrom) : null
        Timestamp dateTo = parameters.dateTo ? CarpaiMesSupport.parseMesTimestamp(parameters.dateTo) : null
        String facilityId = text(parameters.facilityId)
        if (dateFrom && dateTo && dateFrom.after(dateTo)) {
            return fail(422, 42260, 'dateFrom 不能晚于 dateTo')
        }
        // 缺省窗口：今起 14 天
        if (!dateFrom) dateFrom = truncateDay(new Timestamp(System.currentTimeMillis()))
        if (!dateTo) {
            dateTo = truncateDay(Timestamp.valueOf(dateFrom.toLocalDateTime().plusDays(13)))
        }
        int slotCount = Math.max(1, (int) ChronoUnit.DAYS.between(
                dayOf(dateFrom), dayOf(dateTo)) + 1)
        int timeLimitSeconds = parameters.timeLimitSeconds != null ?
                CarpaiMesSupport.toBigDecimal(parameters.timeLimitSeconds).intValue() : 5

        // 1) 工位 → ApsWorkstation
        List wsCond = [EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'PS_WS_ACTIVE')]
        if (facilityId) wsCond.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> stations = EntityQuery.use(delegator).from('CarpaiWorkstation')
                .where(EntityCondition.makeCondition(wsCond, EntityOperator.AND))
                .orderBy('workstationCode').maxRows(500).queryList()
        if (stations.isEmpty()) {
            return fail(422, 42263, '窗口内无可用工位（CarpaiWorkstation 无 PS_WS_ACTIVE 记录）')
        }
        List<Map> wsList = stations.collect { GenericValue ws ->
            String rt = ws.getString('resourceType') ?: 'MANUAL'
            int laborStd = ws.getBigDecimal('laborCountStd')?.intValue() ?: (rt == 'MACHINE' ? 0 : 1)
            int machineCap = ws.getBigDecimal('machineCapacityHours')?.intValue() ?: 8
            [id: ws.getString('workstationId'),
             code: ws.getString('workstationCode'),
             resourceType: rt,
             laborCountStd: laborStd,
             machineCapacityHours: machineCap,
             shiftHours: 8]
        }
        // 工位索引：工序号 → 承接工位；资源类型 → 工位池（eligible 兜底）
        Map<BigDecimal, List<String>> wsByOpSeq = [:].withDefault { [] }
        Map<String, List<String>> wsByType = [:].withDefault { [] }
        for (Map w in wsList) {
            GenericValue gv = stations.find { it.getString('workstationId') == w.id }
            BigDecimal opSeq = gv?.getBigDecimal('opSeqId')
            if (opSeq != null) wsByOpSeq.put(opSeq, wsByOpSeq.get(opSeq) + [w.id])
            wsByType.put(w.resourceType, wsByType.get(w.resourceType) + [w.id])
        }

        // 2) 工单 + 标准工艺 → OperationInput
        List woCond = [EntityCondition.makeCondition('mesStatus', EntityOperator.IN, ['RELEASED', 'IN_PROGRESS'])]
        if (facilityId) woCond.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        List<GenericValue> syncs = EntityQuery.use(delegator).from('CarpaiMesWorkOrderSync')
                .where(EntityCondition.makeCondition(woCond, EntityOperator.AND))
                .orderBy('priority', 'lastReportTs').maxRows(500).queryList()
        if (syncs.isEmpty()) {
            return fail(422, 42263, '窗口内在制工单为空（CarpaiMesWorkOrderSync 无 RELEASED/IN_PROGRESS 记录）')
        }
        List<Map> opList = []
        List<String> skippedOrders = []
        LocalDate fromDay = dateFrom.toLocalDateTime().toLocalDate()
        for (GenericValue s in syncs) {
            String productId = s.getString('productId')
            String workEffortId = s.getString('workEffortId')
            // 取该产品 ACTIVE 工艺的最大版本
            List<GenericValue> routes = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where(EntityCondition.makeCondition([
                            EntityCondition.makeCondition('productId', EntityOperator.EQUALS, productId),
                            EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, 'IEC_STD_ACTIVE')
                    ])).orderBy('-version', 'opSeqId').maxRows(200).queryList()
            if (routes.isEmpty()) {
                skippedOrders.add("${workEffortId}/${productId}(无 ACTIVE 工艺路线)")
                continue
            }
            BigDecimal version = routes[0].getBigDecimal('version')
            List<GenericValue> ops = routes.findAll { it.getBigDecimal('version') == version }
                    .sort { it.getBigDecimal('opSeqId') }
            BigDecimal qty = s.getBigDecimal('quantityToProduce') ?: BigDecimal.ONE
            GenericValue we = EntityQuery.use(delegator).from('WorkEffort')
                    .where('workEffortId', workEffortId).queryOne()
            Timestamp due = we?.getTimestamp('estimatedCompletionDate')
            int dueSlot = due == null ? slotCount - 1 : clampDayIndex(fromDay, due.toLocalDateTime().toLocalDate(), slotCount)

            String previousId = null
            for (GenericValue r in ops) {
                BigDecimal stdMin = r.getBigDecimal('stdMinutes') ?: BigDecimal.ZERO
                BigDecimal laborH = stdMin.multiply(qty).divide(new BigDecimal('60'), 0, RoundingMode.UP)
                int laborHours = Math.max(1, laborH.intValue())
                String opId = "${workEffortId}-OP${r.getBigDecimal('opSeqId')}"
                Set<String> eligible = new LinkedHashSet<>()
                BigDecimal opSeq = r.getBigDecimal('opSeqId')
                if (wsByOpSeq.containsKey(opSeq)) eligible.addAll(wsByOpSeq.get(opSeq))
                // 兜底：MANUAL/HYBRID 工位池（该工序有人工时）；避免全部工位无资格导致硬约束无解
                eligible.addAll(wsByType.get('MANUAL'))
                eligible.addAll(wsByType.get('HYBRID'))
                if (eligible.isEmpty()) eligible.addAll(wsList*.id)
                opList.add([id                     : opId,
                            workOrderId             : workEffortId,
                            workOrderBizId          : s.getString('woId'),
                            operationName           : r.getString('operationName'),
                            opSeq                   : opSeq.intValue(),
                            previousOperationId     : previousId,
                            eligibleWorkstationIds  : eligible,
                            laborHours              : laborHours,
                            machineHours            : 0,
                            dueSlotIndex            : dueSlot])
                previousId = opId
            }
        }
        if (opList.isEmpty()) {
            return fail(422, 42263, "所有工单均无可用工艺路线：${skippedOrders.join('; ')}")
        }

        // 3) 调 /aps/v1/solve
        String endpoint = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.aps.endpoint',
                'http://localhost:8099/aps/v1/solve')
        int timeoutMs = UtilProperties.getPropertyAsInteger('carpai-bridge', 'carpai.aps.timeout-ms', 15000)
        Map reqBody = [workstations: wsList, operations: opList,
                      slotCount: slotCount, timeLimitSeconds: timeLimitSeconds]
        String bodyJson = JsonOutput.toJson(reqBody)
        Map resp = postApsSolve(endpoint, bodyJson, timeoutMs)
        if (resp.error) return fail(502, 50206, "APS 求解服务调用失败: ${resp.error}")

        // 4) 落库方案版本（主表 + 工序明细）
        String schedulePlanId = persistSchedulePlan(resp.json, opList, dateFrom, dateTo, facilityId,
                slotCount, wsList.size(), syncs.size())

        return ok([window           : [dateFrom: CarpaiMesSupport.formatMesTimestamp(dateFrom),
                                      dateTo  : CarpaiMesSupport.formatMesTimestamp(dateTo), facilityId: facilityId],
                   schedulePlanId     : schedulePlanId,
                   workstationCount : wsList.size(),
                   workOrderCount    : syncs.size(),
                   operationCount    : opList.size(),
                   skippedOrderCount : skippedOrders.size(),
                   skippedOrders     : skippedOrders,
                   slotCount         : slotCount,
                   aps               : resp.json])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "APS 联调失败: ${e.message}")
    }
}

private static LocalDate dayOf(Timestamp ts) {
    return ts.toLocalDateTime().toLocalDate()
}

private static int clampDayIndex(LocalDate fromDay, LocalDate dueDay, int slotCount) {
    long days = ChronoUnit.DAYS.between(fromDay, dueDay)
    if (days < 0) days = 0
    if (days >= slotCount) days = slotCount - 1
    return (int) days
}

/** 调用独立 APS 求解服务（POST /aps/v1/solve）。返回 [json: 解析后响应] 或 [error: ...]。 */
private Map postApsSolve(String endpoint, String bodyJson, int timeoutMs) {
    try {
        java.net.http.HttpClient client = java.net.http.HttpClient.newBuilder()
                .connectTimeout(java.time.Duration.ofMillis(timeoutMs)).build()
        java.net.http.HttpRequest request = java.net.http.HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(java.time.Duration.ofMillis(timeoutMs))
                .header('Content-Type', 'application/json')
                .header('Accept', 'application/json')
                .POST(java.net.http.HttpRequest.BodyPublishers.ofString(bodyJson, StandardCharsets.UTF_8))
                .build()
        java.net.http.HttpResponse<String> response = client.send(
                request, java.net.http.HttpResponse.BodyHandlers.ofString())
        int status = response.statusCode()
        if (status < 200 || status >= 300) {
            return [error: "HTTP ${status}: ${response.body()?.take(300)}"]
        }
        return [json: new JsonSlurper().parseText(response.body())]
    } catch (Exception e) {
        return [error: "${e.getClass().simpleName}: ${e.message}"]
    }
}

/**
 * 把 APS 求解结果落库为方案版本（主表 CarpaiSchedulePlan + 工序明细 CarpaiScheduleOpDetail）。
 * opList：组装时的工序输入（含 workOrderBizId/operationName 快照）。
 * 返回 schedulePlanId。
 */
private String persistSchedulePlan(Map aps, List<Map> opList, Timestamp windowFrom, Timestamp windowTo,
                                   String facilityId, int slotCount, int wsCount, int woCount) {
    String planId = delegator.getNextSeqId('CarpaiSchedulePlan')
    String fac = facilityId ?: 'NA'
    String datePart = windowFrom.toLocalDateTime().toLocalDate().toString().replace('-', '')
    // 同日同工厂序号：查既有方案数 +1
    Long sameCount = EntityQuery.use(delegator).from('CarpaiSchedulePlan')
            .where(EntityCondition.makeCondition([
                    EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, fac),
                    EntityCondition.makeCondition('planCode', EntityOperator.LIKE, "APS-${datePart}-%".toString())
            ], EntityOperator.AND)).queryCount()
    String planCode = String.format('APS-%s-%02d', datePart, sameCount + 1)

    Map plan = [schedulePlanId      : planId,
                planCode           : planCode,
                facilityId         : fac,
                windowFrom         : windowFrom,
                windowTo           : windowTo,
                slotCount          : BigDecimal.valueOf(slotCount),
                workstationCount   : BigDecimal.valueOf(wsCount),
                workOrderCount     : BigDecimal.valueOf(woCount),
                operationCount     : BigDecimal.valueOf((long) (aps.operationCount ?: opList.size())),
                assignedOperationCount : BigDecimal.valueOf((long) (aps.assignedOperationCount ?: 0)),
                lateOperationCount : BigDecimal.valueOf((long) (aps.lateOperationCount ?: 0)),
                hardScore          : BigDecimal.valueOf((long) (aps.hardScore ?: 0)),
                softScore          : BigDecimal.valueOf((long) (aps.softScore ?: 0)),
                elapsedMs          : BigDecimal.valueOf((long) (aps.elapsedMs ?: 0)),
                statusId           : 'PS_PLAN_DRAFT',
                promisedWrittenCount: BigDecimal.ZERO,
                createdByUserLogin : 'system',
                createdDate        : new Timestamp(System.currentTimeMillis())]
    delegator.makeValue('CarpaiSchedulePlan', plan).create()

    // 工序明细：按 APS 返回的 operations 逐行落库
    List<Map> ops = (List<Map>) (aps.operations ?: [])
    Map<String, Map> inputById = opList.collectEntries { [(it.id): it] }
    for (Map o in ops) {
        String opId = String.valueOf(o.id)
        Map inp = inputById.get(opId) ?: [:]
        String opDetailId = delegator.getNextSeqId('CarpaiScheduleOpDetail')
        BigDecimal slotIdx = o.slotIndex != null ? BigDecimal.valueOf((long) o.slotIndex) : null
        BigDecimal dueIdx = o.dueSlotIndex != null ? BigDecimal.valueOf((long) o.dueSlotIndex) : null
        BigDecimal late = o.lateSlots != null ? BigDecimal.valueOf((long) o.lateSlots)
                : (slotIdx != null && dueIdx != null ? (slotIdx - dueIdx).max(BigDecimal.ZERO) : BigDecimal.ZERO)
        delegator.makeValue('CarpaiScheduleOpDetail', [
                opDetailId          : opDetailId,
                schedulePlanId      : planId,
                workEffortId        : String.valueOf(o.workOrderId ?: inp.workOrderId),
                workOrderId         : String.valueOf(inp.workOrderBizId ?: o.workOrderId),
                opSeq               : o.opSeq != null ? BigDecimal.valueOf((long) o.opSeq) : null,
                operationName       : inp.operationName != null ? String.valueOf(inp.operationName) : null,
                workstationId       : o.workstationId != null ? String.valueOf(o.workstationId) : null,
                workstationCode     : o.workstationCode != null ? String.valueOf(o.workstationCode) : null,
                resourceType        : o.resourceType != null ? String.valueOf(o.resourceType) : null,
                slotIndex           : slotIdx,
                dueSlotIndex        : dueIdx,
                lateSlots           : late,
                laborHours          : o.laborHours != null ? BigDecimal.valueOf((double) o.laborHours) : null,
                machineHours        : o.machineHours != null ? BigDecimal.valueOf((double) o.machineHours) : null]).create()
    }
    return planId
}

/** 查询排程方案列表（按工厂/状态过滤，按创建时间倒序）。 */
Map carpaiSchedulePlanList() {
    try {
        String facilityId = text(parameters.facilityId)
        String statusId = text(parameters.statusId)
        List cond = []
        if (facilityId) cond.add(EntityCondition.makeCondition('facilityId', EntityOperator.EQUALS, facilityId))
        if (statusId) cond.add(EntityCondition.makeCondition('statusId', EntityOperator.EQUALS, statusId))
        List<GenericValue> plans
        def query = EntityQuery.use(delegator).from('CarpaiSchedulePlan')
        if (cond.isEmpty()) {
            query = query.orderBy('-createdDate').maxRows(100)
        } else {
            query = query.where(EntityCondition.makeCondition(cond, EntityOperator.AND))
                    .orderBy('-createdDate').maxRows(100)
        }
        plans = query.queryList()
        return ok([total: plans.size(),
                   plans: plans.collect { [schedulePlanId        : it.getString('schedulePlanId'),
                                          planCode              : it.getString('planCode'),
                                          facilityId            : it.getString('facilityId'),
                                          windowFrom            : CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('windowFrom')),
                                          windowTo              : CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('windowTo')),
                                          slotCount             : it.getBigDecimal('slotCount'),
                                          operationCount         : it.getBigDecimal('operationCount'),
                                          assignedOperationCount: it.getBigDecimal('assignedOperationCount'),
                                          lateOperationCount    : it.getBigDecimal('lateOperationCount'),
                                          hardScore             : it.getBigDecimal('hardScore'),
                                          softScore             : it.getBigDecimal('softScore'),
                                          elapsedMs             : it.getBigDecimal('elapsedMs'),
                                          statusId              : it.getString('statusId'),
                                          promisedDate          : CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('promotedDate')),
                                          promisedWrittenCount  : it.getBigDecimal('promisedWrittenCount'),
                                          createdDate           : CarpaiMesSupport.formatMesTimestamp(it.getTimestamp('createdDate'))] }])
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "查询排程方案失败: ${e.message}")
    }
}

/** 查询单个方案详情（含工序明细）。 */
Map carpaiSchedulePlanDetail() {
    try {
        String planId = text(parameters.schedulePlanId)
        if (!planId) return fail(422, 42260, 'schedulePlanId 必填')
        GenericValue plan = EntityQuery.use(delegator).from('CarpaiSchedulePlan')
                .where('schedulePlanId', planId).queryOne()
        if (!plan) return fail(404, 40434, "排程方案不存在: ${planId}")
        List<GenericValue> details = EntityQuery.use(delegator).from('CarpaiScheduleOpDetail')
                .where('schedulePlanId', planId).orderBy('workEffortId', 'opSeq').queryList()
        return ok([plan: [schedulePlanId        : plan.getString('schedulePlanId'),
                          planCode              : plan.getString('planCode'),
                          facilityId            : plan.getString('facilityId'),
                          windowFrom            : CarpaiMesSupport.formatMesTimestamp(plan.getTimestamp('windowFrom')),
                          windowTo              : CarpaiMesSupport.formatMesTimestamp(plan.getTimestamp('windowTo')),
                          slotCount             : plan.getBigDecimal('slotCount'),
                          workstationCount      : plan.getBigDecimal('workstationCount'),
                          workOrderCount        : plan.getBigDecimal('workOrderCount'),
                          operationCount         : plan.getBigDecimal('operationCount'),
                          assignedOperationCount : plan.getBigDecimal('assignedOperationCount'),
                          lateOperationCount    : plan.getBigDecimal('lateOperationCount'),
                          hardScore              : plan.getBigDecimal('hardScore'),
                          softScore             : plan.getBigDecimal('softScore'),
                          elapsedMs              : plan.getBigDecimal('elapsedMs'),
                          statusId               : plan.getString('statusId'),
                          promisedDate           : CarpaiMesSupport.formatMesTimestamp(plan.getTimestamp('promotedDate')),
                          promisedByUserLogin    : plan.getString('promotedByUserLogin'),
                          promisedWrittenCount   : plan.getBigDecimal('promisedWrittenCount'),
                          createdDate            : CarpaiMesSupport.formatMesTimestamp(plan.getTimestamp('createdDate'))],
                   details: details.collect { GenericValue it ->
                       Map t = mapSlotToTime(plan.getTimestamp('windowFrom'), it.getBigDecimal('slotIndex'),
                               it.getBigDecimal('laborHours') ?: BigDecimal.ZERO)
                       [opDetailId       : it.getString('opDetailId'),
                        workEffortId     : it.getString('workEffortId'),
                        workOrderId      : it.getString('workOrderId'),
                        opSeq            : it.getBigDecimal('opSeq'),
                        operationName    : it.getString('operationName'),
                        workstationId    : it.getString('workstationId'),
                        workstationCode  : it.getString('workstationCode'),
                        resourceType     : it.getString('resourceType'),
                        slotIndex        : it.getBigDecimal('slotIndex'),
                        dueSlotIndex     : it.getBigDecimal('dueSlotIndex'),
                        lateSlots        : it.getBigDecimal('lateSlots'),
                        laborHours       : it.getBigDecimal('laborHours'),
                        machineHours     : it.getBigDecimal('machineHours'),
                        plannedStartAt   : t.startText,
                        plannedEndAt     : t.endText] }])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "查询方案详情失败: ${e.message}")
    }
}

/**
 * 槽位→真实时间映射（连续时间甘特图用）。
 * 基准：windowFrom 当日 08:00 开工（单班 8h）；slotIndex 天偏移；laborHours 为当日占用工时。
 * 返回 [startText, endText]（ISO）；未指派（slotIndex 空）返回空串。
 * 时间格式化内联实现（东八区 ISO-8601）：OFBiz Groovy 脚本运行时按文件独立解析，
 * 无法解析同目录其他脚本类（CarpaiMesSupport），故不跨脚本引用。
 */
private static Map mapSlotToTime(Timestamp windowFrom, BigDecimal slotIndex, BigDecimal laborHours) {
    if (windowFrom == null || slotIndex == null) return [startText: '', endText: '']
    def day = windowFrom.toLocalDateTime().toLocalDate().plusDays(slotIndex.longValue())
    def start = day.atTime(8, 0)
    BigDecimal hours = laborHours != null && laborHours > 0 ? laborHours : BigDecimal.ONE
    def end = start.plusHours(hours.longValue())
    // 跨班溢出自然顺延（不 clamp 到班次边界，保留真实占用跨度）
    def fmt = java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME
    def zone = java.time.ZoneOffset.ofHours(8)
    return [startText: java.time.OffsetDateTime.ofInstant(Timestamp.valueOf(start).toInstant(), zone).format(fmt),
            endText  : java.time.OffsetDateTime.ofInstant(Timestamp.valueOf(end).toInstant(), zone).format(fmt)]
}

/**
 * 排程方案状态流转：DRAFT → PUBLISHED ⇄ ARCHIVED。
 * 流转到 PS_PLAN_PUBLISHED 时联动回写工单承诺交期（见 writePromisedDates）。
 */
Map carpaiSchedulePlanTransition() {
    try {
        String planId = text(parameters.schedulePlanId)
        String targetStatus = text(parameters.targetStatus)
        if (!planId) return fail(422, 42260, 'schedulePlanId 必填')
        if (!targetStatus) return fail(422, 42260, 'targetStatus 必填')
        List<String> valid = ['PS_PLAN_DRAFT', 'PS_PLAN_PUBLISHED', 'PS_PLAN_ARCHIVED']
        if (!(targetStatus in valid)) return fail(422, 42260, "非法目标状态: ${targetStatus}，可选 ${valid}".toString())
        GenericValue plan = EntityQuery.use(delegator).from('CarpaiSchedulePlan')
                .where('schedulePlanId', planId).queryOne()
        if (!plan) return fail(404, 40434, "排程方案不存在: ${planId}".toString())
        String cur = plan.getString('statusId')
        // 允许的流转矩阵
        Map<String, List<String>> allow = [
                'PS_PLAN_DRAFT'     : ['PS_PLAN_PUBLISHED', 'PS_PLAN_ARCHIVED'],
                'PS_PLAN_PUBLISHED' : ['PS_PLAN_ARCHIVED', 'PS_PLAN_DRAFT'],
                'PS_PLAN_ARCHIVED'  : ['PS_PLAN_PUBLISHED']]
        if (cur == targetStatus) {
            return ok([schedulePlanId: planId, statusId: cur, message: '已是目标状态'.toString()])
        }
        if (!(targetStatus in (allow.get(cur) ?: []))) {
            return fail(422, 42263, "非法状态流转: ${cur} → ${targetStatus}".toString())
        }
        plan.setNonPKFields([statusId: targetStatus])
        plan.store()

        // 发布联动：把方案排定的完工时点回写为工单承诺交期
        Map writeBack = [writtenCount: 0, skipped: []]
        if (targetStatus == 'PS_PLAN_PUBLISHED') {
            writeBack = writePromisedDates(plan, parameters.userLogin?.getString('userLoginId'))
        }
        return ok([schedulePlanId      : planId,
                   planCode            : plan.getString('planCode'),
                   statusId            : targetStatus,
                   promisedWrittenCount: writeBack.writtenCount,
                   promisedSkipped     : writeBack.skipped,
                   // 必须 toString：GString 经 REST 序列化会触发 Jackson 反射失败（400）
                   message             : "状态已更新: ${cur} → ${targetStatus}".toString()])
    } catch (IllegalArgumentException e) {
        return fail(422, 42260, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiMesSupport.MODULE)
        return fail(500, 50001, "状态流转失败: ${e.message}".toString())
    }
}

/**
 * 方案发布 → 回写工单承诺交期（WorkEffort.estimatedCompletionDate）。
 *
 * 口径：
 *   - 承诺值 = 该工单在方案内**最后一道工序的 plannedEndAt**（mapSlotToTime 映射的真实时间），
 *     即排程推算的完工时点；未指派工序无时间，按工单整体跳过；
 *   - 仅在「方案内工序全部已指派」时回写，避免半排方案把交期改坏；
 *   - 回写值与现值相同 → 跳过（不计入 writtenCount，避免无意义 revision 递增）；
 *   - WorkEffort 不存在 → 记入 skipped 提示，不阻断发布（其余工单照常回写）。
 * 返回 [writtenCount: int, skipped: List<String>]。
 */
private Map writePromisedDates(GenericValue plan, String operatorLoginId) {
    String planId = plan.getString('schedulePlanId')
    Timestamp windowFrom = plan.getTimestamp('windowFrom')
    List<GenericValue> details = EntityQuery.use(delegator).from('CarpaiScheduleOpDetail')
            .where('schedulePlanId', planId).orderBy('workEffortId', 'opSeq').queryList()
    // 按工单聚合：取最大 plannedEndAt 的那道工序
    Map<String, Timestamp> promisedByWo = new TreeMap<>()
    // 未指派信号：槽位索引为空，或指分工位不在启用工位主数据内。
    // 工位存在性不依赖 statusId 过滤：禁用/其他状态的工位同样是"已指派"；
    // 若按 PS_WS_ACTIVE 过滤，全表禁用的测试库会把已指派工单误判为未指派而静默漏回写。
    // （slotIndex/workstationId 实体字段可空，GenericValue 回读会把 null 折叠成缺省值，
    //   故工位判定以主数据存在性为准；元素统一 toString，避免 GString 序列化异常）
    Set<String> knownWorkstations = new HashSet<>()
    for (GenericValue ws in EntityQuery.use(delegator).from('CarpaiWorkstation').queryList()) {
        knownWorkstations.add(ws.getString('workstationId'))
    }
    Set<String> unassigned = new LinkedHashSet<>()
    // 未指派 → 整单跳过：工单 id 直接进 skipped，不进入承诺候选集
    for (GenericValue d in details) {
        String woId = d.getString('workEffortId')
        if (!woId) continue
        if (!knownWorkstations.contains(d.getString('workstationId')) || d.getBigDecimal('slotIndex') == null) {
            unassigned.add("${woId}(存在未指派工序)".toString())
        }
    }
    for (GenericValue d in details) {
        String woId = d.getString('workEffortId')
        if (!woId || unassigned.contains("${woId}(存在未指派工序)".toString())) continue
        Map t = mapSlotToTime(windowFrom, d.getBigDecimal('slotIndex'),
                d.getBigDecimal('laborHours') ?: BigDecimal.ZERO)
        if (!t.endText) continue
        Timestamp end = Timestamp.from(java.time.OffsetDateTime.parse(t.endText).toInstant())
        Timestamp prev = promisedByWo.get(woId)
        if (prev == null || end.after(prev)) promisedByWo.put(woId, end)
    }

    List<String> skipped = []
    int written = 0
    for (Map.Entry<String, Timestamp> entry in promisedByWo.entrySet()) {
        String woId = entry.key
        GenericValue we = EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', woId).queryOne()
        if (we == null) {
            skipped.add("${woId}(工单不存在)".toString())
            continue
        }
        Timestamp current = we.getTimestamp('estimatedCompletionDate')
        if (current != null && current == entry.value) {
            skipped.add("${woId}(承诺交期未变化)".toString())
            continue
        }
        we.set('estimatedCompletionDate', entry.value)
        we.set('lastModifiedDate', new Timestamp(System.currentTimeMillis()))
        we.set('lastModifiedByUserLogin', operatorLoginId ?: 'system')
        we.store()
        written++
    }
    // 回写痕迹留在方案上（计数 + 发布时点），便于审计与重复发布幂等判断
    plan.set('promisedWrittenCount', BigDecimal.valueOf((long) written))
    plan.set('promotedDate', new Timestamp(System.currentTimeMillis()))
    plan.set('promotedByUserLogin', operatorLoginId ?: 'system')
    plan.store()
    return [writtenCount: written, skipped: skipped]
}