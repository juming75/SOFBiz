/*
 * CarpAI IE 标准工时 / 停机台账共享工具（静态方法，供 CarpaiIecServices.groovy 调用）。
 *
 * 职责：
 *   - 状态常量与写权限判定（FULLADMIN / CARPAI_FAC_ADMIN）
 *   - 参数规整（toLong/toBigDecimal/parseDateTime/parsePageSize/parsePageIndex）
 *   - 停机区间并集分钟数（排序+扫描去重叠，利用率计算核心）
 *   - 实体视图 Map 组装（REST 序列化友好）
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.math.RoundingMode
import java.sql.Timestamp
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

class CarpaiIecSupport {

    static final String MODULE = 'CarpaiIecServices'

    static final String FAC_ADMIN_GROUP = 'CARPAI_FAC_ADMIN'
    static final String PLATFORM_ADMIN_GROUP = 'FULLADMIN'

    static final Set<String> STD_STATUSES = ['IEC_STD_DRAFT', 'IEC_STD_ACTIVE', 'IEC_STD_DISABLED'] as Set

    // ── IE-COST-2 枚举常量（字符串，不建字典表） ──
    static final Set<String> LINE_STATUSES = ['LINE_STATUS_ACTIVE', 'LINE_STATUS_DISABLED'] as Set
    static final Set<String> VARIANCE_TYPES = ['MATERIAL_PRICE', 'MATERIAL_QTY', 'LABOR_RATE', 'LABOR_EFF', 'OVERHEAD'] as Set
    static final Set<String> CHECK_TYPES = ['SENSOR', 'VISION', 'BARCODE', 'TORQUE', 'WEIGHT', 'COUNT', 'OTHER'] as Set
    static final Set<String> FAILURE_ACTIONS = ['STOP_LINE', 'ALARM', 'LOG'] as Set
    static final Set<String> CHECK_STATUSES = ['CHECK_STATUS_ACTIVE', 'CHECK_STATUS_DISABLED'] as Set
    static final Set<String> CHECK_RESULTS = ['CHECK_RESULT_PASS', 'CHECK_RESULT_FAIL'] as Set
    static final Set<String> INSPECT_PERIODS = ['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] as Set
    static final Set<String> INSPECT_RESULTS = ['INSPECT_RESULT_OK', 'INSPECT_RESULT_ABNORMAL', 'INSPECT_RESULT_REPAIR'] as Set

    // ── IE-COST-3 枚举常量（字符串，不建字典表） ──
    static final Set<String> WS_SAMPLE_STATUSES =
            ['WS_SAMPLE_WORKING', 'WS_SAMPLE_IDLE_WAIT', 'WS_SAMPLE_OFF_TASK', 'WS_SAMPLE_REPAIR', 'WS_SAMPLE_OTHER'] as Set
    static final Set<String> SAMPLE_TYPES = ['WS_SAMPLE_MANUAL', 'WS_SAMPLE_AUTO'] as Set
    static final Set<String> ACTION_STD_STATUSES = ['ACTION_STD_ACTIVE', 'ACTION_STD_DISABLED'] as Set

    // ── IE-COST-4 枚举常量（人机工效，字符串，不建字典表） ──
    static final Set<String> ERGO_METHODS = ['RULA', 'REBA', 'NIOSH', 'CUSTOM'] as Set
    static final Set<String> ERGO_RISK_LEVELS =
            ['ERGO_RISK_LOW', 'ERGO_RISK_MODERATE', 'ERGO_RISK_HIGH', 'ERGO_RISK_CRITICAL'] as Set
    static final Set<String> ERGO_ASSESS_STATUSES = ['ERGO_ASSESS_OPEN', 'ERGO_ASSESS_CLOSED'] as Set

    /** 人机工效风险统一 4 档推导（IE-COST-4 §0）：score<3 LOW；3≤score<6 MODERATE；6≤score<8 HIGH；score≥8 CRITICAL */
    static String deriveErgoRiskLevel(BigDecimal score) {
        if (score < new BigDecimal('3')) {
            return 'ERGO_RISK_LOW'
        }
        if (score < new BigDecimal('6')) {
            return 'ERGO_RISK_MODERATE'
        }
        if (score < new BigDecimal('8')) {
            return 'ERGO_RISK_HIGH'
        }
        return 'ERGO_RISK_CRITICAL'
    }

    private static final long MS_PER_MINUTE = 60L * 1000L

    /**
     * 停机原因字典（与 data/CarpaiIecSeedData.xml 一致）。
     * ext 数据文件仅在插件安装时加载，已安装插件运行库可能缺字典，
     * 服务层据此幂等自愈（ensureDowntimeReasons）。
     */
    static final Map<String, String> DOWNTIME_REASONS = [
            'DT_BREAKDOWN'   : '设备故障',
            'DT_MAINTENANCE' : '计划保养（TPM）',
            'DT_NO_MATERIAL' : '缺料等待',
            'DT_NO_POWER'    : '停电/停气',
            'DT_QUALITY_HOLD': '质量异常停线',
            'DT_CHANGEOVER'  : '换型/调机',
            'DT_NO_ORDER'    : '无工单待产',
            'DT_OTHER'       : '其他',
    ]

    private CarpaiIecSupport() {
    }

    /** 幂等补齐停机原因字典（缺哪条插哪条，已存在跳过）。 */
    static void ensureDowntimeReasons(org.apache.ofbiz.entity.Delegator delegator) {
        for (Map.Entry<String, String> e : DOWNTIME_REASONS.entrySet()) {
            if (!EntityQuery.use(delegator).from('CarpaiDowntimeReason')
                    .where('downtimeReasonTypeId', e.key).queryOne()) {
                delegator.makeValue('CarpaiDowntimeReason', [
                        downtimeReasonTypeId: e.key,
                        description         : e.value,
                        isDefaultN          : 'Y',
                ]).create()
            }
        }
    }

    /** 当前登录账号（管理端 REST 会话注入 userLogin）。 */
    static String currentUserLoginId(Map parameters) {
        return parameters?.userLogin?.getString('userLoginId')
    }

    /** 账号是否拥有指定安全组（admin 账号直通）。 */
    static boolean hasSecurityGroup(org.apache.ofbiz.entity.Delegator delegator, String userLoginId, String groupId) {
        if (!userLoginId) {
            return false
        }
        if (userLoginId == 'admin') {
            return true
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
                .where('userLoginId', userLoginId).queryList()
        return memberships.any { GenericValue membership ->
            Timestamp fromDate = membership.getTimestamp('fromDate')
            Timestamp thruDate = membership.getTimestamp('thruDate')
            boolean inWindow = (fromDate == null || !fromDate.after(now)) &&
                    (thruDate == null || thruDate.after(now))
            inWindow && membership.getString('groupId') == groupId
        }
    }

    /** IE 写权限（标准工时维护/停机登记/状态变更）。 */
    static boolean isIecWriter(org.apache.ofbiz.entity.Delegator delegator, String userLoginId) {
        return hasSecurityGroup(delegator, userLoginId, FAC_ADMIN_GROUP) ||
                hasSecurityGroup(delegator, userLoginId, PLATFORM_ADMIN_GROUP)
    }

    /** 同产品是否已存在另一行 ACTIVE（excludeStdRouteId 用于更新场景排除自身）。 */
    static boolean hasOtherActive(org.apache.ofbiz.entity.Delegator delegator, String productId, String excludeStdRouteId) {
        if (!productId) {
            return false
        }
        Map cond = [productId: productId, statusId: 'IEC_STD_ACTIVE'] as Map<String, Object>
        List<GenericValue> active = EntityQuery.use(delegator).from('CarpaiStdRoute').where(cond).queryList()
        return active.any { it.getString('stdRouteId') != excludeStdRouteId }
    }

    /** 大写规整（null 安全、去空白）。 */
    static String normalizeUpper(Object raw) {
        String value = raw?.toString()?.trim()
        return value ? value.toUpperCase() : null
    }

    /** 安全转 Long（非法抛 IllegalArgumentException）。 */
    static Long toLong(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            return Long.parseLong(text)
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("${fieldName} 必须为整数: ${value}")
        }
    }

    /** 安全转 BigDecimal（非法抛 IllegalArgumentException）。 */
    static BigDecimal toBigDecimal(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        if (value instanceof BigDecimal) {
            return (BigDecimal) value
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            return new BigDecimal(text)
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("${fieldName} 必须为数字: ${value}")
        }
    }

    /**
     * 时间字符串 → Timestamp（东八区）。
     * 支持 ISO-8601  LocalDateTime（yyyy-MM-ddTHH:mm[:ss]，秒可省）与日期 yyyy-MM-dd。
     */
    static Timestamp parseDateTime(Object value, String fieldName) {
        if (value == null) {
            return null
        }
        String text = value.toString().trim()
        if (text.isEmpty()) {
            return null
        }
        try {
            // 注意：java.time 的 pattern 中 'T' 是非法 pattern 字母，必须转为字面空格再格式化
            String normalized = text.replace('T', ' ').replaceAll('\\s+', ' ').trim()
            LocalDateTime parsed
            if (normalized.length() == 10) {
                // 纯日期 → 当日零点
                parsed = LocalDate.parse(normalized, DateTimeFormatter.ofPattern('yyyy-MM-dd')).atStartOfDay()
            } else {
                // 日期时间（yyyy-MM-dd HH:mm[:ss]，秒可省）
                if (normalized.length() == 16) {
                    normalized = normalized + ':00'
                }
                parsed = LocalDateTime.parse(normalized, DateTimeFormatter.ofPattern('yyyy-MM-dd HH:mm:ss'))
            }
            return new Timestamp(parsed.atZone(java.time.ZoneId.of('Asia/Shanghai')).toInstant().toEpochMilli())
        } catch (Exception e) {
            throw new IllegalArgumentException("${fieldName} 时间格式非法（yyyy-MM-dd 或 ISO yyyy-MM-ddTHH:mm[:ss]）: ${value}")
        }
    }

    /** 分页大小（缺省 50，上限 200）。 */
    static int parsePageSize(Object raw) {
        Long v = toLong(raw, 'pageSize')
        if (v == null || v < 1) {
            return 50
        }
        return (int) Math.min(v, 200L)
    }

    /** 页码（1 起，缺省 1）。 */
    static long parsePageIndex(Object raw) {
        Long v = toLong(raw, 'pageIndex')
        if (v == null || v < 1) {
            return 1L
        }
        return v
    }

    /** 两时间戳的分钟数（四舍五入到分钟）。 */
    static BigDecimal minutesBetween(Timestamp from, Timestamp thru) {
        if (from == null || thru == null || !thru.after(from)) {
            return BigDecimal.ZERO
        }
        long minutes = (thru.getTime() - from.getTime()) / MS_PER_MINUTE
        return BigDecimal.valueOf(minutes)
    }

    /**
     * 区间集合的并集分钟数（排序 + 扫描去重叠）。
     * intervals: List<Timestamp[]>，每个 [start, end]（end 必须晚于 start）。
     */
    static BigDecimal unionMinutes(List<Timestamp[]> intervals) {
        if (!intervals) {
            return BigDecimal.ZERO
        }
        List<Timestamp[]> sorted = intervals.sort(false) { a, b -> a[0].compareTo(b[0]) }
        long totalMs = 0L
        Timestamp curStart = null
        Timestamp curEnd = null
        for (Timestamp[] interval in sorted) {
            Timestamp start = interval[0]
            Timestamp end = interval[1]
            if (curEnd == null) {
                curStart = start
                curEnd = end
            } else if (start.getTime() <= curEnd.getTime()) {
                if (end.getTime() > curEnd.getTime()) {
                    curEnd = end
                }
            } else {
                totalMs += (curEnd.getTime() - curStart.getTime())
                curStart = start
                curEnd = end
            }
        }
        if (curEnd != null) {
            totalMs += (curEnd.getTime() - curStart.getTime())
        }
        return BigDecimal.valueOf(totalMs / MS_PER_MINUTE)
    }

    /**
     * 日历化可用分钟（TechDataCalendar 周容量逐日折算）。
     * 返回 [minutes: BigDecimal, configured: Boolean]：
     *   - 有 FacilityCalendar → TechDataCalendar → TechDataCalendarWeek 且周容量非全空：
     *     逐日历日取其星期容量（小时/天）×60 分钟，首/末日按窗口覆盖当日比例折算；configured=true。
     *   - 无日历配置 / 容量全空：回退窗口自然分钟；configured=false。
     * 周容量单位按 OFBiz TechDataCalendarWeek capacity 约定为「小时/天」。
     */
    static Map calendarAvailableMinutes(org.apache.ofbiz.entity.Delegator delegator, String facilityId,
            Timestamp windowFrom, Timestamp windowThru) {
        BigDecimal natural = minutesBetween(windowFrom, windowThru)
        if (!facilityId || windowFrom == null || windowThru == null) {
            return [minutes: natural, configured: false]
        }
        List conditions = [
                EntityCondition.makeCondition('facilityId', facilityId),
                EntityCondition.makeCondition('fromDate', EntityOperator.LESS_THAN_EQUAL_TO, windowThru),
                EntityCondition.makeCondition('thruDate', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom),
        ]
        // 窗口与日历生效区间 [fromDate,thruDate] 重叠的 FacilityCalendar；取第一条（缺省/最新）
        List<GenericValue> calLinks = EntityQuery.use(delegator).from('FacilityCalendar')
                .where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
                .orderBy('fromDate').queryList()
        if (calLinks.isEmpty()) {
            return [minutes: natural, configured: false]
        }
        GenericValue calLink = calLinks.first()
        GenericValue calendar = EntityQuery.use(delegator).from('TechDataCalendar')
                .where('calendarId', calLink.get('calendarId')).queryOne()
        if (calendar == null) {
            return [minutes: natural, configured: false]
        }
        GenericValue week = EntityQuery.use(delegator).from('TechDataCalendarWeek')
                .where('calendarWeekId', calendar.get('calendarWeekId')).queryOne()
        if (week == null) {
            return [minutes: natural, configured: false]
        }
        // 星期容量（小时/天）：周一..周日
        List<BigDecimal> capacities = [
                week.getBigDecimal('mondayCapacity'), week.getBigDecimal('tuesdayCapacity'),
                week.getBigDecimal('wednesdayCapacity'), week.getBigDecimal('thursdayCapacity'),
                week.getBigDecimal('fridayCapacity'), week.getBigDecimal('saturdayCapacity'),
                week.getBigDecimal('sundayCapacity'),
        ]
        if (capacities.every { it == null || it.compareTo(BigDecimal.ZERO) == 0 }) {
            return [minutes: natural, configured: false]
        }
        // 逐日历日折算：周一=0 .. 周日=6；当日覆盖比例 = 窗口∩当日毫秒 / 当日24h（整日=1.0）
        BigDecimal total = BigDecimal.ZERO
        java.time.ZoneId zone = java.time.ZoneId.of('Asia/Shanghai')
        java.time.LocalDate cursor = windowFrom.toInstant().atZone(zone).toLocalDate()
        java.time.LocalDate end = windowThru.toInstant().atZone(zone).toLocalDate()
        long dayMs = 24L * 60 * 60 * 1000
        while (!cursor.isAfter(end)) {
            long dayStartMs = cursor.atStartOfDay(zone).toInstant().toEpochMilli()
            long overlapStart = Math.max(windowFrom.getTime(), dayStartMs)
            long overlapEnd = Math.min(windowThru.getTime(), dayStartMs + dayMs)
            if (overlapEnd > overlapStart) {
                BigDecimal capacityHr = capacities.get(cursor.dayOfWeek.value - 1) ?: BigDecimal.ZERO
                BigDecimal dayMinutes = capacityHr.multiply(new BigDecimal('60'))
                BigDecimal fraction = BigDecimal.valueOf(overlapEnd - overlapStart)
                        .divide(BigDecimal.valueOf(dayMs), 6, RoundingMode.HALF_UP)
                total = total.add(dayMinutes.multiply(fraction).setScale(2, RoundingMode.HALF_UP))
            }
            cursor = cursor.plusDays(1)
        }
        return [minutes: total, configured: true]
    }

    /** 标准工时视图。 */
    static Map stdRouteView(GenericValue row) {
        if (row == null) {
            return null
        }
        return [
                stdRouteId     : row.stdRouteId,
                productId      : row.productId,
                version        : row.version,
                opSeqId        : row.opSeqId,
                operationName  : row.operationName,
                stdMinutes     : row.stdMinutes,
                laborCodeId    : row.laborCodeId,
                laborCount     : row.laborCount,
                allowancePct   : row.allowancePct,
                actionMinutes  : row.actionMinutes,
                facilityId     : row.facilityId,
                ratePerHour    : row.ratePerHour,
                effectiveFrom  : row.effectiveFrom,
                statusId       : row.statusId,
                remarks        : row.remarks,
                createdByUserLogin: row.createdByUserLogin,
                createdDate    : row.createdDate,
        ]
    }

    /** 停机记录视图。 */
    static Map downtimeView(GenericValue row) {
        if (row == null) {
            return null
        }
        return [
                downtimeId           : row.downtimeId,
                facilityId           : row.facilityId,
                downtimeReasonTypeId : row.downtimeReasonTypeId,
                workEffortId         : row.workEffortId,
                fromDate             : row.fromDate,
                thruDate             : row.thruDate,
                quantity             : row.quantity,
                remarks              : row.remarks,
                createdByUserLogin   : row.createdByUserLogin,
                createdDate          : row.createdDate,
        ]
    }

    /** 工位抽样事件视图。 */
    static Map sampleView(GenericValue row) {
        if (row == null) {
            return null
        }
        return [
                sampleId           : row.sampleId,
                facilityId         : row.facilityId,
                lineId             : row.lineId,
                workEffortId       : row.workEffortId,
                workerUserLogin    : row.workerUserLogin,
                sampleStatus       : row.sampleStatus,
                sampleType         : row.sampleType,
                sampleTime         : row.sampleTime,
                operatorUserLogin  : row.operatorUserLogin,
                remarks            : row.remarks,
                createdByUserLogin : row.createdByUserLogin,
                createdDate        : row.createdDate,
        ]
    }

    /** 动作时间库视图。 */
    static Map actionStdView(GenericValue row) {
        if (row == null) {
            return null
        }
        return [
                actionStdId        : row.actionStdId,
                actionCode         : row.actionCode,
                actionName         : row.actionName,
                standardTime       : row.standardTime,
                unitCount          : row.unitCount,
                actionGroup        : row.actionGroup,
                statusId           : row.statusId,
                remarks            : row.remarks,
                createdByUserLogin : row.createdByUserLogin,
                createdDate        : row.createdDate,
        ]
    }
}
