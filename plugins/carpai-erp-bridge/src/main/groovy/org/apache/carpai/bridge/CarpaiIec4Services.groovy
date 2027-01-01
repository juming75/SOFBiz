/*
 * CarpAI IE 第四组服务：人机工效风险评估登记与闭环
 * （管理端 REST /ie/v1/*，IE-COST-4，spec：.trae/specs/ie-cost-mapping/spec-ie-cost-4.md）。
 *
 * 服务分层（对应 servicedef/ie4-services.xml）：
 *   - 评估登记：carpaiIec4SaveErgoAssessment（创建/更新，riskLevel 统一 4 档自动推导）
 *   - 评估列表：carpaiIec4ListErgoAssessments（过滤 + riskSummary 分级聚合 + 单查）
 *
 * 鉴权：REST 层 auth=true（OFBiz JWT/Basic 会话）+ 服务层写权限校验（复用 CarpaiIecSupport.isIecWriter）。
 * 错误码（error-codes.md §2.21）：40315 非写权限、40446 产线不存在、40453 评估记录不存在、
 *   42267 工厂/设备不存在、42273 评估参数非法。
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityOperator
import org.apache.ofbiz.entity.util.EntityQuery

import java.math.RoundingMode
import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// 人机工效风险评估
// ──────────────────────────────────────────────────────────────────────
Map carpaiIec4SaveErgoAssessment() {
    String userLoginId = CarpaiIecSupport.currentUserLoginId(parameters)
    if (!CarpaiIecSupport.isIecWriter(delegator, userLoginId)) {
        return fail(403, 40315, '仅 FULLADMIN/CARPAI_FAC_ADMIN 可登记人机工效评估')
    }
    try {
        String assessmentId = parameters.assessmentId?.toString()?.trim()
        boolean created = false
        GenericValue row
        if (assessmentId) {
            row = EntityQuery.use(delegator).from('CarpaiErgoAssessment')
                    .where('assessmentId', assessmentId).queryOne()
            if (!row) {
                return fail(404, 40453, "人机工效评估记录不存在：${assessmentId}")
            }
        } else {
            String facilityId = parameters.facilityId?.toString()?.trim()
            if (!facilityId) {
                return fail(422, 42273, 'facilityId 必填（工位/设备）')
            }
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(422, 42267, "工厂/设备不存在：${facilityId}")
            }
            String method = CarpaiIecSupport.normalizeUpper(parameters.method)
            if (!method || !(method in CarpaiIecSupport.ERGO_METHODS)) {
                return fail(422, 42273, "method 必填且非法（应为 ${CarpaiIecSupport.ERGO_METHODS.join('/')}）: ${parameters.method}")
            }
            BigDecimal score
            try {
                score = CarpaiIecSupport.toBigDecimal(parameters.score, 'score')
            } catch (IllegalArgumentException e) {
                return fail(422, 42273, e.getMessage())
            }
            if (score == null) {
                return fail(422, 42273, 'score 必填（评估得分）')
            }
            if (score < BigDecimal.ZERO || score > BigDecimal.TEN) {
                return fail(422, 42273, "score 必须在 [0,10] 区间: ${score}")
            }
            String lineId = parameters.lineId?.toString()?.trim() ?: null
            if (lineId &&
                    !EntityQuery.use(delegator).from('CarpaiManufacturingLine').where('lineId', lineId).queryOne()) {
                return fail(404, 40446, "产线不存在：${lineId}")
            }
            String statusId = parameters.statusId != null ? CarpaiIecSupport.normalizeUpper(parameters.statusId) : 'ERGO_ASSESS_OPEN'
            if (!(statusId in CarpaiIecSupport.ERGO_ASSESS_STATUSES)) {
                return fail(422, 42273, "statusId 非法（应为 ${CarpaiIecSupport.ERGO_ASSESS_STATUSES.join('/')}）: ${parameters.statusId}")
            }
            Timestamp assessmentDate = CarpaiIecSupport.parseDateTime(parameters.assessmentDate, 'assessmentDate')
            if (assessmentDate == null) {
                return fail(422, 42273, 'assessmentDate 必填（评估日期）')
            }
            row = delegator.makeValue('CarpaiErgoAssessment', [
                    assessmentId     : delegator.getNextSeqId('CarpaiErgoAssessment'),
                    facilityId       : facilityId,
                    lineId           : lineId,
                    opSeqId          : parameters.opSeqId != null ? CarpaiIecSupport.toBigDecimal(parameters.opSeqId, 'opSeqId') : null,
                    workerUserLogin  : parameters.workerUserLogin?.toString()?.trim() ?: null,
                    method           : method,
                    score            : score,
                    riskLevel        : CarpaiIecSupport.deriveErgoRiskLevel(score),
                    bodyRegions      : parameters.bodyRegions?.toString() ?: null,
                    statusId         : statusId,
                    correctiveAction : parameters.correctiveAction?.toString() ?: null,
                    assessmentDate   : assessmentDate,
                    remarks          : parameters.remarks?.toString() ?: null,
                    createdByUserLogin: userLoginId,
                    createdDate      : UtilDateTime.nowTimestamp(),
            ])
            row.create()
            created = true
        }

        GenericValue update = delegator.makeValue('CarpaiErgoAssessment', [assessmentId: row.assessmentId])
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
        if (parameters.opSeqId != null) {
            String opText = parameters.opSeqId.toString().trim()
            update.set('opSeqId', opText ? CarpaiIecSupport.toBigDecimal(opText, 'opSeqId') : null); any = true
        }
        if (parameters.workerUserLogin != null) {
            update.set('workerUserLogin', parameters.workerUserLogin.toString().trim() ?: null); any = true
        }
        boolean rerisk = false
        if (parameters.method != null) {
            String method = CarpaiIecSupport.normalizeUpper(parameters.method)
            if (!(method in CarpaiIecSupport.ERGO_METHODS)) {
                return fail(422, 42273, "method 非法（应为 ${CarpaiIecSupport.ERGO_METHODS.join('/')}）: ${parameters.method}")
            }
            update.set('method', method); any = true
        }
        if (parameters.score != null) {
            BigDecimal score
            try {
                score = CarpaiIecSupport.toBigDecimal(parameters.score, 'score')
            } catch (IllegalArgumentException e) {
                return fail(422, 42273, e.getMessage())
            }
            if (score < BigDecimal.ZERO || score > BigDecimal.TEN) {
                return fail(422, 42273, "score 必须在 [0,10] 区间: ${score}")
            }
            update.set('score', score); any = true
            rerisk = true
        }
        if (parameters.bodyRegions != null) {
            update.set('bodyRegions', parameters.bodyRegions.toString()); any = true
        }
        if (parameters.statusId != null) {
            String statusId = CarpaiIecSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiIecSupport.ERGO_ASSESS_STATUSES)) {
                return fail(422, 42273, "statusId 非法（应为 ${CarpaiIecSupport.ERGO_ASSESS_STATUSES.join('/')}）: ${parameters.statusId}")
            }
            update.set('statusId', statusId); any = true
        }
        if (parameters.correctiveAction != null) {
            update.set('correctiveAction', parameters.correctiveAction.toString()); any = true
        }
        if (parameters.assessmentDate != null && parameters.assessmentDate.toString().trim()) {
            update.set('assessmentDate', CarpaiIecSupport.parseDateTime(parameters.assessmentDate, 'assessmentDate')); any = true
        }
        if (parameters.remarks != null) {
            update.set('remarks', parameters.remarks.toString()); any = true
        }
        if (any) {
            if (rerisk) {
                update.set('riskLevel', CarpaiIecSupport.deriveErgoRiskLevel(update.getBigDecimal('score') ?: row.getBigDecimal('score')))
            }
            update.store()
        }

        GenericValue latest = EntityQuery.use(delegator).from('CarpaiErgoAssessment')
                .where('assessmentId', row.assessmentId).queryOne()
        return ok([created: created, assessment: ergoView(latest)], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42273, e.getMessage())
    }
}

Map carpaiIec4ListErgoAssessments() {
    try {
        String facilityId = parameters.facilityId?.toString()?.trim() ?: null
        String lineId = parameters.lineId?.toString()?.trim() ?: null
        String workerUserLogin = parameters.workerUserLogin?.toString()?.trim() ?: null
        String method = parameters.method != null ? CarpaiIecSupport.normalizeUpper(parameters.method) : null
        if (method && !(method in CarpaiIecSupport.ERGO_METHODS)) {
            return fail(422, 42273, "method 非法（应为 ${CarpaiIecSupport.ERGO_METHODS.join('/')}）: ${parameters.method}")
        }
        String riskLevel = parameters.riskLevel != null ? CarpaiIecSupport.normalizeUpper(parameters.riskLevel) : null
        if (riskLevel && !(riskLevel in CarpaiIecSupport.ERGO_RISK_LEVELS)) {
            return fail(422, 42273, "riskLevel 非法（应为 ${CarpaiIecSupport.ERGO_RISK_LEVELS.join('/')}）: ${parameters.riskLevel}")
        }
        String statusId = parameters.statusId != null ? CarpaiIecSupport.normalizeUpper(parameters.statusId) : null
        if (statusId && !(statusId in CarpaiIecSupport.ERGO_ASSESS_STATUSES)) {
            return fail(422, 42273, "statusId 非法（应为 ${CarpaiIecSupport.ERGO_ASSESS_STATUSES.join('/')}）: ${parameters.statusId}")
        }
        Timestamp windowFrom = CarpaiIecSupport.parseDateTime(parameters.windowFrom, 'windowFrom')
        Timestamp windowThru = CarpaiIecSupport.parseDateTime(parameters.windowThru, 'windowThru')
        if (windowFrom != null && windowThru != null && windowThru.before(windowFrom)) {
            return fail(422, 42273, 'windowFrom 不能晚于 windowThru')
        }

        List<Object> conds = []
        if (facilityId) {
            conds << EntityCondition.makeCondition('facilityId', facilityId)
        }
        if (lineId) {
            conds << EntityCondition.makeCondition('lineId', lineId)
        }
        if (workerUserLogin) {
            conds << EntityCondition.makeCondition('workerUserLogin', workerUserLogin)
        }
        if (method) {
            conds << EntityCondition.makeCondition('method', method)
        }
        if (riskLevel) {
            conds << EntityCondition.makeCondition('riskLevel', riskLevel)
        }
        if (statusId) {
            conds << EntityCondition.makeCondition('statusId', statusId)
        }
        if (windowFrom) {
            conds << EntityCondition.makeCondition('assessmentDate', EntityOperator.GREATER_THAN_EQUAL, windowFrom)
        }
        if (windowThru) {
            conds << EntityCondition.makeCondition('assessmentDate', EntityOperator.LESS_THAN_EQUAL, windowThru)
        }
        EntityCondition cond = conds ? EntityCondition.makeCondition(conds, EntityOperator.AND) : null

        List<GenericValue> all
        long total
        if (parameters.assessmentId?.toString()?.trim()) {
            String assessmentId = parameters.assessmentId.toString().trim()
            GenericValue one = EntityQuery.use(delegator).from('CarpaiErgoAssessment')
                    .where('assessmentId', assessmentId).queryOne()
            if (!one) {
                return fail(404, 40453, "人机工效评估记录不存在：${assessmentId}")
            }
            all = [one]
            total = 1
        } else {
            // 无过滤条件时不传 where（.where(null) 会触发 EntityQuery 重载歧义）
            all = cond == null
                    ? EntityQuery.use(delegator).from('CarpaiErgoAssessment')
                            .orderBy('assessmentDate DESC', 'score DESC').queryList()
                    : EntityQuery.use(delegator).from('CarpaiErgoAssessment').where(cond)
                            .orderBy('assessmentDate DESC', 'score DESC').queryList()
            total = all.size()
        }

        int pageSize = CarpaiIecSupport.parsePageSize(parameters.pageSize)
        int pageIndex = CarpaiIecSupport.parsePageIndex(parameters.pageIndex)
        int from = Math.min((pageIndex - 1) * pageSize, all.size())
        int to = Math.min(from + pageSize, all.size())
        List<Map> items = all.subList(from, to).collect { ergoView(it) }

        Map riskSummary = new LinkedHashMap()
        long openCount = 0
        for (GenericValue v : all) {
            String lv = v.getString('riskLevel')
            long c = (riskSummary.get(lv) ?: 0L) + 1
            riskSummary.put(lv, c)
            if ('ERGO_ASSESS_OPEN'.equals(v.getString('statusId'))) {
                openCount++
            }
        }
        Map riskSummaryPct = new LinkedHashMap()
        for (Map.Entry<String, Long> e : riskSummary.entrySet()) {
            BigDecimal pct = total > 0 ? BigDecimal.valueOf(e.value).multiply(BigDecimal.valueOf(100))
                    .divide(BigDecimal.valueOf(total), 2, RoundingMode.HALF_UP) : BigDecimal.ZERO
            riskSummaryPct.put(e.key, [count: e.value, pct: pct])
        }

        return ok([items: items, count: total, pageSize: pageSize, pageIndex: pageIndex,
                   riskSummary: riskSummaryPct, openCount: openCount, total: total])
    } catch (IllegalArgumentException e) {
        return fail(422, 42273, e.getMessage())
    }
}

// ──────────────────────────────────────────────────────────────────────
// 私有 helper
// ──────────────────────────────────────────────────────────────────────
private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

/** 评估记录视图（日期统一 toString，Jackson 友好；禁 GString）。 */
private Map ergoView(GenericValue v) {
    Timestamp assessmentDate = v.getTimestamp('assessmentDate')
    return [
            assessmentId    : v.getString('assessmentId'),
            facilityId      : v.getString('facilityId'),
            lineId          : v.getString('lineId'),
            opSeqId         : v.getBigDecimal('opSeqId'),
            workerUserLogin : v.getString('workerUserLogin'),
            method          : v.getString('method'),
            score           : v.getBigDecimal('score'),
            riskLevel       : v.getString('riskLevel'),
            bodyRegions     : v.getString('bodyRegions'),
            statusId        : v.getString('statusId'),
            correctiveAction: v.getString('correctiveAction'),
            assessmentDate  : assessmentDate ? assessmentDate.toLocalDateTime().toString() : null,
            remarks         : v.getString('remarks'),
            createdByUserLogin: v.getString('createdByUserLogin'),
            createdDate     : v.getTimestamp('createdDate') ? v.getTimestamp('createdDate').toLocalDateTime().toString() : null,
    ]
}
