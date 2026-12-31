package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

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
    }
}