/*
 * CarpAI IE 标准工时 / 停机台账服务（管理端 REST /ie/v1/*，IE-COST-1）。
 *
 * 服务分层（对应 servicedef/ie-services.xml）：
 *   - 标准工时：carpaiIecSaveStdRoute / carpaiIecSetStdRouteStatus / carpaiIecListStdRoutes
 *   - 停机台账：carpaiIecRecordDowntime / carpaiIecListDowntime
 *   - 利用率  ：carpaiIecGetFacilityUtilization（窗口停机区间并集去重）
 *
 * 鉴权：REST 层 auth=true（OFBiz JWT/Basic 会话）+ 服务层写权限校验：
 *   FULLADMIN / CARPAI_FAC_ADMIN 可写，其余登录会话只读（40314）。
 * 错误码（error-codes.md §2.18）：40314 非写权限、40444 标准工时不存在、
 *   40445 停机记录不存在、40922 标准工时版本/ACTIVE 冲突、42265 参数非法、42266 利用率窗口非法。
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
// 标准工时（产品×工序，秒表时间研究/预定动作时间标准落点）
// ──────────────────────────────────────────────────────────────────────
Map carpaiIecSaveStdRoute() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40314, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可维护标准工时')
    }
    try {
        String stdRouteId = parameters.stdRouteId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (stdRouteId) {
            row = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where('stdRouteId', stdRouteId).queryOne()
            if (!row) {
                return fail(404, 40444, "标准工时不存在：${stdRouteId}")
            }
        } else {
            String productId = parameters.productId?.toString()?.trim()
            if (!productId) {
                return fail(422, 42265, 'productId 必填')
            }
            if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
                return fail(422, 42265, "产品不存在：${productId}")
            }
            Long opSeqId = CarpaiIecSupport.toLong(parameters.opSeqId, 'opSeqId')
            if (opSeqId == null || opSeqId < 0) {
                return fail(422, 42265, "opSeqId 必填（≥0 整数，建议 010/020 步进 10）: ${parameters.opSeqId}")
            }
            BigDecimal stdMinutes = CarpaiIecSupport.toBigDecimal(parameters.stdMinutes, 'stdMinutes')
            if (stdMinutes == null || stdMinutes <= BigDecimal.ZERO) {
                return fail(422, 42265, "stdMinutes 必填且为正数（分钟/件）: ${parameters.stdMinutes}")
            }
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId) ?: 'IEC_STD_DRAFT'
            if (!(statusId in CarpaiIecSupport.STD_STATUSES)) {
                return fail(422, 42265, "statusId 非法（应为 IEC_STD_DRAFT/IEC_STD_ACTIVE/IEC_STD_DISABLED）: ${parameters.statusId}")
            }
            String facilityId = parameters.facilityId?.toString()?.trim() ?: null
            if (facilityId && !EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42265, "工厂不存在：${facilityId}")
            }
            // version 缺省取该产品已有最大版本 +1
            Long version = CarpaiIecSupport.toLong(parameters.version, 'version')
            if (version == null) {
                List<GenericValue> same = EntityQuery.use(delegator).from('CarpaiStdRoute')
                        .where('productId', productId).orderBy('-version').maxRows(1).queryList()
                version = same ? ((Long) same.first().getLong('version')) + 1L : 1L
            }
            if (version <= 0) {
                return fail(422, 42265, "version 必须为正整数: ${parameters.version}")
            }
            // 唯一约束 (productId, version, opSeqId) 友好校验
            Map uniqCond = [productId: productId, version: version, opSeqId: opSeqId] as Map<String, Object>
            if (EntityQuery.use(delegator).from('CarpaiStdRoute').where(uniqCond).queryCount() > 0) {
                return fail(409, 40922, "标准工时冲突：productId=${productId} version=${version} opSeqId=${opSeqId} 已存在")
            }
            if (statusId == 'IEC_STD_ACTIVE' && CarpaiIecSupport.hasOtherActive(delegator, productId, null)) {
                return fail(409, 40922, "同产品已有 ACTIVE 标准工时，请先停用或新建版本")
            }
            row = delegator.makeValue('CarpaiStdRoute', [
                    stdRouteId      : delegator.getNextSeqId('CarpaiStdRoute'),
                    productId       : productId,
                    version         : version,
                    opSeqId         : opSeqId,
                    operationName   : parameters.operationName?.toString()?.trim() ?: "工序${String.format('%03d', opSeqId)}",
                    stdMinutes      : stdMinutes,
            ])
            row.create()
            created = true
        }

        Map updates = [
                operationName: parameters.operationName?.toString()?.trim(),
                stdMinutes   : CarpaiIecSupport.toBigDecimal(parameters.stdMinutes, 'stdMinutes'),
                laborCodeId  : parameters.laborCodeId?.toString()?.trim() ?: null,
                laborCount   : CarpaiIecSupport.toLong(parameters.laborCount, 'laborCount') ?: (created ? 1L : null),
                allowancePct : CarpaiIecSupport.toBigDecimal(parameters.allowancePct, 'allowancePct'),
                actionMinutes: CarpaiIecSupport.toBigDecimal(parameters.actionMinutes, 'actionMinutes'),
                facilityId   : parameters.facilityId?.toString()?.trim() ?: null,
                ratePerHour  : CarpaiIecSupport.toBigDecimal(parameters.ratePerHour, 'ratePerHour'),
                statusId     : CarpaiIecSupport.normalizeUpper(parameters.statusId),
                remarks      : parameters.remarks?.toString() ?: null,
        ]
        if (created) {
            // 创建路径补可选字段
            String facilityId = parameters.facilityId?.toString()?.trim() ?: null
            if (facilityId && !EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42265, "工厂不存在：${facilityId}")
            }
            Map createExtra = [
                    laborCodeId  : updates.laborCodeId,
                    laborCount   : 1L,
                    allowancePct : updates.allowancePct,
                    actionMinutes: updates.actionMinutes,
                    facilityId   : facilityId,
                    ratePerHour  : updates.ratePerHour,
                    effectiveFrom: UtilDateTime.nowTimestamp(),
                    statusId     : updates.statusId ?: 'IEC_STD_DRAFT',
                    remarks      : updates.remarks,
                    createdByUserLogin: userLoginId,
                    createdDate  : UtilDateTime.nowTimestamp(),
            ]
            for (Map.Entry<String, Object> e : createExtra.entrySet()) {
                if (e.value != null) {
                    row.set(e.key, e.value)
                }
            }
            row.store()
        } else {
            // 更新路径：仅覆盖显式传入字段
            GenericValue update = delegator.makeValue('CarpaiStdRoute', [stdRouteId: row.stdRouteId])
            boolean any = false
            for (Map.Entry<String, Object> e : updates.entrySet()) {
                if (e.value != null && !e.key.toString().equals('statusId')) {
                    update.set(e.key, e.value)
                    any = true
                }
            }
            if (updates.statusId) {
                if (!(updates.statusId in CarpaiIecSupport.STD_STATUSES)) {
                    return fail(422, 42265, "statusId 非法（应为 IEC_STD_DRAFT/IEC_STD_ACTIVE/IEC_STD_DISABLED）: ${parameters.statusId}")
                }
                if (updates.statusId == 'IEC_STD_ACTIVE' &&
                        CarpaiIecSupport.hasOtherActive(delegator, row.getString('productId'), row.getString('stdRouteId'))) {
                    return fail(409, 40922, "同产品已有 ACTIVE 标准工时，请先停用")
                }
                update.set('statusId', updates.statusId)
                any = true
            }
            if (any) {
                update.store()
            }
            row = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where('stdRouteId', row.stdRouteId).queryOne()
        }
        return ok([stdRoute: CarpaiIecSupport.stdRouteView(row), created: created], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42265, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "标准工时保存失败: ${e.message}")
    }
}

Map carpaiIecSetStdRouteStatus() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40314, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可变更标准工时状态')
    }
    try {
        String stdRouteId = parameters.stdRouteId?.toString()?.trim()
        if (!stdRouteId) {
            return fail(422, 42265, 'stdRouteId 必填')
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiStdRoute')
                .where('stdRouteId', stdRouteId).queryOne()
        if (!row) {
            return fail(404, 40444, "标准工时不存在：${stdRouteId}")
        }
        String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
        if (!(statusId in ['IEC_STD_ACTIVE', 'IEC_STD_DISABLED'])) {
            return fail(422, 42265, "statusId 非法（应为 IEC_STD_ACTIVE/IEC_STD_DISABLED）: ${parameters.statusId}")
        }
        if (statusId == row.getString('statusId')) {
            return ok([stdRoute: CarpaiIecSupport.stdRouteView(row), changed: false])
        }
        if (statusId == 'IEC_STD_ACTIVE' &&
                CarpaiIecSupport.hasOtherActive(delegator, row.getString('productId'), stdRouteId)) {
            return fail(409, 40922, "同产品已有 ACTIVE 标准工时，请先停用")
        }
        delegator.makeValue('CarpaiStdRoute', [stdRouteId: stdRouteId, statusId: statusId]).store()
        row.setString('statusId', statusId)
        return ok([stdRoute: CarpaiIecSupport.stdRouteView(row), changed: true])
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "标准工时状态变更失败: ${e.message}")
    }
}

Map carpaiIecListStdRoutes() {
    try {
        String stdRouteId = parameters.stdRouteId?.toString()?.trim()
        if (stdRouteId) {
            GenericValue row = EntityQuery.use(delegator).from('CarpaiStdRoute')
                    .where('stdRouteId', stdRouteId).queryOne()
            if (!row) {
                return fail(404, 40444, "标准工时不存在：${stdRouteId}")
            }
            return ok([stdRoute: CarpaiIecSupport.stdRouteView(row)])
        }
        List conditions = []
        if (parameters.productId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('productId', parameters.productId.toString().trim()))
        }
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.STD_STATUSES)) {
                return fail(422, 42265, "statusId 非法: ${parameters.statusId}")
            }
            conditions.add(EntityCondition.makeCondition('statusId', statusId))
        }
        Long opSeqId = CarpaiIecSupport.toLong(parameters.opSeqId, 'opSeqId')
        if (opSeqId != null) {
            conditions.add(EntityCondition.makeCondition('opSeqId', opSeqId))
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiStdRoute')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('productId', 'version', 'opSeqId')
                .maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        return ok([items: rows.collect { CarpaiIecSupport.stdRouteView(it) },
                   count: rows.size(), total: total, pageIndex: pageIndex, pageSize: (long) limit])
    } catch (IllegalArgumentException e) {
        return fail(422, 42265, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "标准工时查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 停机台账与设备利用率
// ──────────────────────────────────────────────────────────────────────
Map carpaiIecRecordDowntime() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40314, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可登记停机')
    }
    try {
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (!facilityId) {
            return fail(422, 42265, 'facilityId 必填')
        }
        if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42265, "工厂/设备不存在：${facilityId}")
        }
        String reasonId = parameters.downtimeReasonTypeId?.toString()?.trim()
        if (!reasonId) {
            return fail(422, 42265, 'downtimeReasonTypeId 必填')
        }
        // 字典自愈：ext seed 只在插件安装时加载，运行库缺字典时幂等补齐（与 seed 同源）
        CarpaiIecSupport.ensureDowntimeReasons(delegator)
        if (!EntityQuery.use(delegator).from('CarpaiDowntimeReason')
                .where('downtimeReasonTypeId', reasonId).queryOne()) {
            return fail(422, 42265, "停机原因码不存在（CarpaiDowntimeReason 字典）：${reasonId}")
        }
        Timestamp fromTs = CarpaiIecSupport.parseDateTime(parameters.fromDate, 'fromDate')
        Timestamp thruTs = CarpaiIecSupport.parseDateTime(parameters.thruDate, 'thruDate')
        if (fromTs == null || thruTs == null) {
            return fail(422, 42265, 'fromDate/thruDate 必填（ISO 时间或 yyyy-MM-dd）')
        }
        if (!thruTs.after(fromTs)) {
            return fail(422, 42265, "thruDate 必须晚于 fromDate（区间非法）")
        }
        String workEffortId = parameters.workEffortId?.toString()?.trim() ?: null
        if (workEffortId && !EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', workEffortId).queryOne()) {
            return fail(422, 42265, "工单不存在：${workEffortId}")
        }
        BigDecimal minutes = CarpaiIecSupport.minutesBetween(fromTs, thruTs)
        GenericValue dt = delegator.makeValue('CarpaiDowntime', [
                downtimeId            : delegator.getNextSeqId('CarpaiDowntime'),
                facilityId            : facilityId,
                downtimeReasonTypeId  : reasonId,
                workEffortId          : workEffortId,
                fromDate              : fromTs,
                thruDate              : thruTs,
                quantity              : minutes,
                remarks               : parameters.remarks?.toString() ?: null,
                createdByUserLogin    : userLoginId,
                createdDate           : UtilDateTime.nowTimestamp(),
        ])
        dt.create()
        return ok([downtimeId: dt.downtimeId, quantity: minutes], 201)
    } catch (IllegalArgumentException e) {
        return fail(422, 42265, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "停机登记失败: ${e.message}")
    }
}

Map carpaiIecListDowntime() {
    try {
        List conditions = []
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.downtimeReasonTypeId?.toString()?.trim()) {
            conditions.add(EntityCondition.makeCondition('downtimeReasonTypeId', parameters.downtimeReasonTypeId.toString().trim()))
        }
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru')
        if (windowFrom != null) {
            conditions.add(EntityCondition.makeCondition('thruDate', EntityOperator.GREATER_THAN_EQUAL_TO, windowFrom))
        }
        if (windowThru != null) {
            conditions.add(EntityCondition.makeCondition('fromDate', EntityOperator.LESS_THAN_EQUAL_TO, windowThru))
        }
        if (windowFrom != null && windowThru != null && !windowThru.after(windowFrom)) {
            return fail(422, 42266, 'windowThru 必须晚于 windowFrom')
        }
        int limit = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        long pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        long offset = (pageIndex - 1L) * limit
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiDowntime')
        if (conditions) {
            query = query.where(EntityCondition.makeCondition(conditions, EntityOperator.AND))
        }
        long total = query.queryCount()
        List<GenericValue> rows = query.orderBy('fromDate').maxRows((int) (offset + limit)).queryList()
        if (rows.size() > limit) {
            rows = rows.take(limit)
        }
        BigDecimal totalMinutes = BigDecimal.ZERO
        for (GenericValue row in rows) {
            totalMinutes = totalMinutes.add(row.getBigDecimal('quantity') ?: BigDecimal.ZERO)
        }
        return ok([items: rows.collect { CarpaiIecSupport.downtimeView(it) },
                   count: rows.size(), total: total, pageIndex: pageIndex, pageSize: (long) limit,
                   totalMinutes: totalMinutes])
    } catch (IllegalArgumentException e) {
        return fail(422, 42265, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "停机查询失败: ${e.message}")
    }
}

Map carpaiIecGetFacilityUtilization() {
    try {
        String facilityId = parameters.facilityId?.toString()?.trim()
        if (!facilityId) {
            return fail(422, 42265, 'facilityId 必填')
        }
        if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42265, "工厂/设备不存在：${facilityId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru') ?: now
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        if (windowFrom == null) {
            // 缺省最近 7 天
            windowFrom = new Timestamp(now.getTime() - 7L * 24 * 60 * 60 * 1000)
        }
        if (!windowThru.after(windowFrom)) {
            return fail(422, 42266, '窗口非法：windowThru 必须晚于 windowFrom')
        }
        // 可用时间 = 窗口自然分钟（TechDataCalendar 与 facility 无关联键，日历化 OEE 留缺口 5 轮）
        BigDecimal availableMinutes = CarpaiIecSupport.minutesBetween(windowFrom, windowThru)
        if (availableMinutes <= BigDecimal.ZERO) {
            return fail(422, 42266, '窗口可用分钟 ≤ 0，无法计算利用率')
        }
        // 窗口内停机区间（两端各扩一天兜住跨界区间，再按窗口裁剪）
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
        BigDecimal utilizationPct = availableMinutes.subtract(downtimeMinutes)
                .divide(availableMinutes, 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal('100'))
                .setScale(2, RoundingMode.HALF_UP)
        return ok([facilityId        : facilityId,
                   windowFrom        : windowFrom,
                   windowThru        : windowThru,
                   availableMinutes  : availableMinutes,
                   downtimeMinutes   : downtimeMinutes,
                   utilizationPct    : utilizationPct,
                   downtimeCount     : (long) clipped.size(),
                   calendarConfigured: false])
    } catch (IllegalArgumentException e) {
        return fail(422, 42265, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiIecSupport.MODULE)
        return fail(500, 50001, "利用率计算失败: ${e.message}")
    }
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
