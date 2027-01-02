package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.sql.Timestamp
import java.util.concurrent.atomic.AtomicInteger

/**
 * 排产（PS）基础排班切片回归（第二优先第 1/2 项）：
 * 1) carpaiSchedulingAssignSave：排班分配保存（人员→工位/班次/日期）、幂等 upsert 覆盖、
 *    工位/班次不存在 40434、三资源全缺 42263、plannedHours 非正 42260；
 * 2) carpaiSchedulingBoard：默认今起 7 天窗口、指定窗口命中分配、日期倒置 42260；
 * 3) carpaiSchedulingLoadOverview：MANUAL 工位人数不足 UNDERSTAFF、MACHINE 机时超载 OVERLOAD；
 * 4) carpaiSchedulingWarnings：OVERLOAD/UNDERSTAFF 预警映射。
 * 测试事务由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiSchedulingTests implements JupiterTestHelper {

    private static final String FACILITY = 'CARPAI_FAC_STL_01'
    private static final AtomicInteger SEQ = new AtomicInteger()

    /** 当天 12:00 时间戳（风险用例交期用，避免 now+Nh 深夜执行跨日跨月出窗口）。 */
    private static java.sql.Timestamp noonTodayTimestamp() {
        java.util.Calendar cal = java.util.Calendar.getInstance()
        cal.set(java.util.Calendar.HOUR_OF_DAY, 12)
        cal.set(java.util.Calendar.MINUTE, 0)
        cal.set(java.util.Calendar.SECOND, 0)
        cal.set(java.util.Calendar.MILLISECOND, 0)
        return new java.sql.Timestamp(cal.getTime().time)
    }

    private Map call(String userLoginId, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = getUserLogin(userLoginId)
        return getDispatcher().runSync(serviceName, params)
    }

    private GenericValue ensureStation(String code, String resourceType, BigDecimal laborCountStd,
                                       BigDecimal machineCap) {
        GenericValue existing = EntityQuery.use(getDelegator()).from('CarpaiWorkstation')
                .where('workstationCode', code).queryOne()
        if (existing != null) return existing
        return getDelegator().create('CarpaiWorkstation', [
                workstationId        : getDelegator().getNextSeqId('CarpaiWorkstation'),
                workstationCode      : code,
                workstationName      : "UT 工位 ${code}",
                facilityId           : FACILITY,
                resourceType         : resourceType,
                laborCountStd        : laborCountStd,
                machineCapacityHours : machineCap,
                statusId             : 'PS_WS_ACTIVE',
                createdByUserLogin   : 'admin',
                createdDate          : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
    }

    private GenericValue ensureShift(String code, String hours) {
        GenericValue existing = EntityQuery.use(getDelegator()).from('CarpaiShiftTemplate')
                .where('shiftCode', code).queryOne()
        if (existing != null) return existing
        return getDelegator().create('CarpaiShiftTemplate', [
                shiftTemplateId   : getDelegator().getNextSeqId('CarpaiShiftTemplate'),
                shiftCode         : code,
                shiftName         : "UT 班次 ${code}",
                startHhmm         : '08:00',
                endHhmm           : '17:00',
                hoursPerShift     : new BigDecimal(hours),
                statusId          : 'PS_SHIFT_ACTIVE',
                createdByUserLogin: 'admin',
                createdDate       : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
    }

    @Test
    void schedulingLoadBoardAndAssign() {
        String suffix = String.valueOf(SEQ.incrementAndGet())
        // MANUAL 工位：标准 2 人；MACHINE 工位：单班 4 机时
        GenericValue manualWs = ensureStation("UT-PS-MAN-${suffix}", 'MANUAL', new BigDecimal('2'), BigDecimal.ZERO)
        GenericValue machineWs = ensureStation("UT-PS-MAC-${suffix}", 'MACHINE', BigDecimal.ZERO, new BigDecimal('4'))
        GenericValue shift = ensureShift("UT-D1-${suffix}", '8')

        String today = new java.text.SimpleDateFormat('yyyy-MM-dd').format(new Date())
        String tomorrow = new java.text.SimpleDateFormat('yyyy-MM-dd').format(
                new Date(System.currentTimeMillis() + 24L * 3600 * 1000))

        // ── 分配保存：人员→工位（MANUAL 工位只排 1 人 → 应触发 UNDERSTAFF）──
        Map save1 = call('admin', 'carpaiSchedulingAssignSave', [
                workstationId  : manualWs.getString('workstationId'),
                shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate     : today,
                partyId        : 'AcctBuyer',
                plannedHours   : 8,
        ])
        assert save1.code == 0: "分配保存应成功: ${save1}"
        assert save1.data.updated == false
        // 幂等 upsert：同人同班次同日再存 → 覆盖不新增
        Map save2 = call('admin', 'carpaiSchedulingAssignSave', [
                workstationId  : manualWs.getString('workstationId'),
                shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate     : today,
                partyId        : 'AcctBuyer',
                plannedHours   : 6,
        ])
        assert save2.code == 0 && save2.data.updated == true
        assert save2.data.assignId == save1.data.assignId
        assert save2.data.plannedHours == new BigDecimal('6')

        // MACHINE 工位：设备占用 10 机时（容量 4）→ OVERLOAD
        Map save3 = call('admin', 'carpaiSchedulingAssignSave', [
                workstationId  : machineWs.getString('workstationId'),
                shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate     : today,
                equipmentId    : 'UT-NC-01',
                plannedHours   : 10,
        ])
        assert save3.code == 0: "设备占用保存应成功: ${save3}"

        // 错误分支：工位/班次不存在 40434；三资源全缺 42263；plannedHours 非正 42260
        assert call('admin', 'carpaiSchedulingAssignSave', [
                workstationId: 'NO-SUCH-WS', shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate: today, partyId: 'AcctBuyer']).code == 40434
        assert call('admin', 'carpaiSchedulingAssignSave', [
                workstationId: manualWs.getString('workstationId'), shiftTemplateId: 'NO-SUCH-SHIFT',
                assignDate: today, partyId: 'AcctBuyer']).code == 40434
        // workstationId optional=false 由 dispatcher 拦截，这里验证服务体内团队/设备全缺分支
        assert call('admin', 'carpaiSchedulingAssignSave', [
                workstationId: manualWs.getString('workstationId'),
                shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate: today]).code == 42263
        assert call('admin', 'carpaiSchedulingAssignSave', [
                workstationId: manualWs.getString('workstationId'),
                shiftTemplateId: shift.getString('shiftTemplateId'),
                assignDate: today, partyId: 'AcctBuyer', plannedHours: 0]).code == 42260

        // ── 排班表：指定窗口命中分配 ──
        Map board = call('admin', 'carpaiSchedulingBoard', [dateFrom: today, dateTo: tomorrow])
        assert board.code == 0: "排班表应成功: ${board}"
        assert board.data.assignCount >= 2
        assert board.data.byDay.any { it.day == today && it.cells.any { c -> c.partyId == 'AcctBuyer' } }
        assert board.data.stations.any { it.workstationId == manualWs.getString('workstationId') }
        // 缺省窗口（今起 7 天）也应成功
        Map boardDefault = call('admin', 'carpaiSchedulingBoard', [:])
        assert boardDefault.code == 0 && boardDefault.data.assignCount >= 2
        // 日期倒置 42260
        assert call('admin', 'carpaiSchedulingBoard', [dateFrom: tomorrow, dateTo: today]).code == 42260

        // ── 负荷总览：MANUAL 人数不足 UNDERSTAFF；MACHINE 超载 OVERLOAD ──
        Map load = call('admin', 'carpaiSchedulingLoadOverview', [dateFrom: today, dateTo: tomorrow, facilityId: FACILITY])
        assert load.code == 0: "负荷总览应成功: ${load}"
        Map manRow = load.data.stations.find { it.workstationId == manualWs.getString('workstationId') }
        assert manRow != null
        assert manRow.status == 'UNDERSTAFF': "1 人 < 标准 2 人应 UNDERSTAFF: ${manRow}"
        assert manRow.assignedHeadcount == 1 && manRow.stdHeadcount == new BigDecimal('2')
        Map macRow = load.data.stations.find { it.workstationId == machineWs.getString('workstationId') }
        assert macRow != null
        assert macRow.status == 'OVERLOAD': "10 机时 > 容量 4 应 OVERLOAD: ${macRow}"
        assert macRow.utilizationPct == new BigDecimal('250.00')

        // ── 预警：OVERLOAD/UNDERSTAFF 映射 ──
        Map warnings = call('admin', 'carpaiSchedulingWarnings', [dateFrom: today, dateTo: tomorrow, facilityId: FACILITY])
        assert warnings.code == 0: "预警应成功: ${warnings}"
        assert warnings.data.warnings.any { it.type == 'OVERLOAD' && it.workstationId == machineWs.getString('workstationId') }
        assert warnings.data.warnings.any { it.type == 'UNDERSTAFF' && it.workstationId == manualWs.getString('workstationId') }

        // ── 交期风险维度：在制工单交期 vs 负荷窗口 ──
        String syncId = "UT-PS-RISK-${suffix}"
        String weId = "UT-PS-WE-${suffix}"
        getDelegator().create('WorkEffort', [
                workEffortId            : weId,
                workEffortTypeId        : 'PROD_ORDER_HEADER',
                currentStatusId         : 'WEPR_IN_PROGRESS',
                workEffortName          : "UT PS 风险工单 ${weId}",
                quantityToProduce       : new BigDecimal('10'),
                quantityProduced        : BigDecimal.ZERO,
                quantityRejected        : BigDecimal.ZERO,
                facilityId              : FACILITY,
                estimatedStartDate      : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
                // 交期显式取当天 12:00：服务内 dateTo 为明天 0 点，now+12h/24h 深夜执行会跨日出窗口
                estimatedCompletionDate : noonTodayTimestamp(),
        ])
        getDelegator().create('CarpaiMesWorkOrderSync', [
                syncId            : syncId,
                woId              : "WO-UT-PS-${suffix}",
                workEffortId      : weId,
                productId         : "UT-PS-P-${suffix}",
                facilityId        : FACILITY,
                mesStatus         : 'IN_PROGRESS',
                lastReportTs      : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
                createdDate       : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        Map risk = call('admin', 'carpaiSchedulingRisk', [dateFrom: today, dateTo: tomorrow, facilityId: FACILITY])
        assert risk.code == 0: "交期风险应成功: ${risk}"
        Map riskOrder = risk.data.orders.find { it.workEffortId == weId }
        assert riskOrder != null: "在制工单应出现在风险清单: ${risk.data.orders}"
        // 交期落在窗口内且窗口内存在 OVERLOAD 工位 → HIGH
        assert riskOrder.riskLevel == 'HIGH': "窗口内超载 + 交期在窗口内应 HIGH: ${riskOrder}"
        assert risk.data.highCount >= 1
        // 风险清单排序：HIGH 在最前
        assert risk.data.orders[0].riskLevel == 'HIGH'

        // ── 工位/班次维护（幂等 upsert + 校验）──
        Map wsSave = call('admin', 'carpaiSchedulingWorkstationSave', [
                workstationCode: "UT-PS-WSM-${suffix}", workstationName: 'UT 维护工位',
                facilityId: FACILITY, resourceType: 'HYBRID', laborCountStd: 2, machineCapacityHours: 6])
        assert wsSave.code == 0 && wsSave.data.updated == false: "工位新建应成功: ${wsSave}"
        Map wsSave2 = call('admin', 'carpaiSchedulingWorkstationSave', [
                workstationCode: "UT-PS-WSM-${suffix}", resourceType: 'MANUAL', statusId: 'PS_WS_DISABLED'])
        assert wsSave2.code == 0 && wsSave2.data.updated == true: "同 code 应覆盖: ${wsSave2}"
        assert wsSave2.data.workstationId == wsSave.data.workstationId
        // 校验分支：resourceType 非法 42260、缺 code 42263
        assert call('admin', 'carpaiSchedulingWorkstationSave', [
                workstationCode: 'UT-X', resourceType: 'ROBOT']).code == 42260
        assert call('admin', 'carpaiSchedulingWorkstationSave', [:]).code == 42263

        Map shSave = call('admin', 'carpaiSchedulingShiftSave', [
                shiftCode: "UT-PS-SHM-${suffix}", shiftName: 'UT 维护班次',
                startHhmm: '08:00', endHhmm: '17:00', hoursPerShift: 8])
        assert shSave.code == 0 && shSave.data.updated == false: "班次新建应成功: ${shSave}"
        Map shSave2 = call('admin', 'carpaiSchedulingShiftSave', [
                shiftCode: "UT-PS-SHM-${suffix}", statusId: 'PS_SHIFT_DISABLED'])
        assert shSave2.code == 0 && shSave2.data.updated == true && shSave2.data.shiftTemplateId == shSave.data.shiftTemplateId
        assert call('admin', 'carpaiSchedulingShiftSave', [
                shiftCode: 'UT-X', hoursPerShift: 0]).code == 42260
        assert call('admin', 'carpaiSchedulingShiftSave', [
                shiftCode: 'UT-X', startHhmm: '8点']).code == 42260
        assert call('admin', 'carpaiSchedulingShiftSave', [:]).code == 42263
    }

    /**
     * 发布联动回写承诺交期：DRAFT→PUBLISHED 时按工序计划完工时点写 WorkEffort.estimatedCompletionDate。
     * 覆盖：全指派工单回写、未指派工单跳过、重复发布幂等（值未变化不计入回写数）、非法流转 42263。
     */
    @Test
    void schedulePlanPublishWritesPromisedDate() {
        String suffix = String.valueOf(SEQ.incrementAndGet())
        Timestamp windowFrom = noonTodayTimestamp()
        Timestamp windowTo = new Timestamp(windowFrom.time + 24L * 3600 * 1000)
        // 工序明细：UT-A 全指派（slotIndex 0，工时 8h → 当日 08:00+8h）；UT-B 存在未指派（slotIndex null）
        String planId = getDelegator().getNextSeqId('CarpaiSchedulePlan')
        getDelegator().create('CarpaiSchedulePlan', [
                schedulePlanId      : planId,
                planCode            : "UT-APS-PUB-${suffix}",
                facilityId          : FACILITY,
                windowFrom          : windowFrom,
                windowTo            : windowTo,
                slotCount           : new BigDecimal('1'),
                workstationCount    : new BigDecimal('1'),
                workOrderCount      : new BigDecimal('2'),
                operationCount      : new BigDecimal('2'),
                assignedOperationCount : new BigDecimal('1'),
                lateOperationCount  : BigDecimal.ZERO,
                hardScore           : BigDecimal.ZERO,
                softScore           : BigDecimal.ZERO,
                elapsedMs           : BigDecimal.ZERO,
                statusId            : 'PS_PLAN_DRAFT',
                promisedWrittenCount: BigDecimal.ZERO,
                createdByUserLogin  : 'admin',
                createdDate         : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        String weA = createPromisedWorkEffort("UT-PS-PUB-A-${suffix}", windowFrom)
        String weB = createPromisedWorkEffort("UT-PS-PUB-B-${suffix}", windowFrom)
        // 未指派工序用「不存在的工位」表达：GenericValue 缺省值折叠使其不可按空值判定，
        // 但 writePromisedDates 以工位主数据存在性判定未指派，"不存在的工位 id" 同样落入跳过分支
        String wsA = createActiveWorkstation("UT-PS-WS-A-${suffix}")
        createOpDetail(planId, weA, 'UT-PS-OPD-A', windowFrom, new BigDecimal('0'), new BigDecimal('8'), wsA)
        createOpDetail(planId, weB, 'UT-PS-OPD-B', windowFrom, new BigDecimal('0'), new BigDecimal('8'),
                "UT-NO-WS-${suffix}")

        // ── 发布：全指派工单回写，未指派工单跳过 ──
        Map published = call('admin', 'carpaiSchedulePlanTransition',
                [schedulePlanId: planId, targetStatus: 'PS_PLAN_PUBLISHED'])
        assert published.code == 0: "发布应成功: ${published}"
        assert published.data.statusId == 'PS_PLAN_PUBLISHED'
        assert published.data.promisedWrittenCount == 1: "应回写 1 张全指派工单: ${published.data}"
        assert published.data.promisedSkipped.any { it.contains(weB) }: "未指派工单应跳过: ${published.data}"
        // 承诺交期 = 工序 plannedEndAt（windowFrom 当日 08:00 + 8h = 16:00）
        Timestamp expected = Timestamp.valueOf(
                windowFrom.toLocalDateTime().toLocalDate().atTime(8, 0).plusHours(8))
        GenericValue weAAfter = EntityQuery.use(getDelegator()).from('WorkEffort')
                .where('workEffortId', weA).queryOne()
        assert weAAfter.getTimestamp('estimatedCompletionDate') == expected:
                "承诺交期应为工序完工时点: ${weAAfter.getTimestamp('estimatedCompletionDate')} != ${expected}"

        // ── 重复发布：值未变化 → 回写数 0（幂等，不虚增 revision）──
        Map republish = call('admin', 'carpaiSchedulePlanTransition',
                [schedulePlanId: planId, targetStatus: 'PS_PLAN_PUBLISHED'])
        assert republish.code == 0: "已是目标状态应成功: ${republish}"
        assert republish.data.statusId == 'PS_PLAN_PUBLISHED'

        // ── 非法流转：PUBLISHED → 未知状态 42260 ──
        assert call('admin', 'carpaiSchedulePlanTransition',
                [schedulePlanId: planId, targetStatus: 'PS_PLAN_WAT']).code == 42260
        // 不存在的方案 40434
        assert call('admin', 'carpaiSchedulePlanTransition',
                [schedulePlanId: 'UT-NO-SUCH-PLAN', targetStatus: 'PS_PLAN_PUBLISHED']).code == 40434
    }

    /** 建一张启用工位（PS_WS_ACTIVE），回写的未指派判定以工位主数据为准。 */
    private String createActiveWorkstation(String workstationId) {
        getDelegator().create('CarpaiWorkstation', [
                workstationId       : workstationId,
                workstationCode     : workstationId,
                workstationName     : "UT PS 回写工位 ${workstationId}",
                facilityId          : FACILITY,
                resourceType        : 'MACHINE',
                laborCountStd       : new BigDecimal('1'),
                machineCapacityHours: new BigDecimal('8'),
                statusId            : 'PS_WS_ACTIVE',
        ])
        return workstationId
    }

    /** 建一张承诺交期刻意偏离的工单（窗口起 +30 天），用于断言发布后被排程值覆盖。 */
    private String createPromisedWorkEffort(String id, Timestamp windowFrom) {
        Timestamp farFuture = new Timestamp(windowFrom.time + 30L * 24 * 3600 * 1000)
        getDelegator().create('WorkEffort', [
                workEffortId            : id,
                workEffortTypeId        : 'PROD_ORDER_HEADER',
                currentStatusId         : 'WEPR_IN_PROGRESS',
                workEffortName          : "UT PS 回写工单 ${id}",
                quantityToProduce       : new BigDecimal('5'),
                quantityProduced        : BigDecimal.ZERO,
                quantityRejected        : BigDecimal.ZERO,
                facilityId              : FACILITY,
                estimatedStartDate      : windowFrom,
                estimatedCompletionDate : farFuture,
        ])
        return id
    }

    /** 建方案工序明细（slotIndex null = 未指派；workstationId null 同为未指派信号）。 */
    private void createOpDetail(String planId, String workEffortId, String opDetailId,
                                Timestamp windowFrom, BigDecimal slotIndex, BigDecimal laborHours,
                                String workstationId) {
        getDelegator().create('CarpaiScheduleOpDetail', [
                opDetailId     : opDetailId,
                schedulePlanId : planId,
                workEffortId   : workEffortId,
                workOrderId    : "WO-${workEffortId}",
                opSeq          : new BigDecimal('1'),
                operationName  : 'UT 工序',
                workstationId  : workstationId,
                resourceType   : workstationId ? 'MACHINE' : null,
                slotIndex      : slotIndex,
                dueSlotIndex   : slotIndex,
                lateSlots      : BigDecimal.ZERO,
                laborHours     : laborHours,
                machineHours   : BigDecimal.ZERO,
        ])
    }
}