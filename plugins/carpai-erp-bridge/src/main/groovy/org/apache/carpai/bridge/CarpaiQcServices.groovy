/*
 * CarpAI 检验流程引擎服务（IQC/IPQC/OQC，管理端 REST /qc/v1/*）。
 *
 * 服务分层：
 *   - 方案库：carpaiQcSavePlan / Activate / Disable / List / Get（DRAFT→ACTIVE⇄DISABLED）
 *   - 检验单：carpaiQcCreateOrder / List / Get / Start / SubmitResult / Cancel
 *   - 处置单：carpaiQcCreateDisposition / Decide / Execute（PROPOSED→APPROVED→EXECUTED）
 *   - 看板  ：carpaiQcDashboard（状态分布/合格率/不良 Pareto/待检清单）
 *
 * 鉴权：REST 层 auth="true"（OFBiz JWT/Basic 会话）+ 服务层角色校验：
 *   CARPAI_QC_INSPECTOR（检验员）/ CARPAI_QC_REVIEWER（处置决策员）/ FULLADMIN。
 * 错误码（error-codes.md §2.16）：40312 角色越权、40438 方案不存在、40439 检验单不存在、
 *   40440 处置单不存在、40919 方案/检验单状态冲突、40920 处置单状态冲突、42263 参数非法。
 */
package org.apache.carpai.bridge

import groovy.json.JsonOutput
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

import java.sql.Timestamp

// ──────────────────────────────────────────────────────────────────────
// 检验方案（模板库）
// ──────────────────────────────────────────────────────────────────────
Map carpaiQcSavePlan() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可维护检验方案')
    }
    try {
        String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
        if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
            return fail(422, 42263, "inspectionType 非法（应为 IQC/IPQC/OQC/FCT）: ${parameters.inspectionType}")
        }
        String samplingType = CarpaiQcSupport.normalizeUpper(parameters.samplingType) ?: 'FULL'
        if (!(samplingType in CarpaiQcSupport.SAMPLING_TYPES)) {
            return fail(422, 42263, "samplingType 非法（应为 FULL/FIXED/GB2828_II）: ${parameters.samplingType}")
        }
        String planName = parameters.planName?.toString()?.trim()
        if (!planName) {
            return fail(422, 42263, 'planName 必填')
        }
        BigDecimal sampleQty = CarpaiQcSupport.toBigDecimal(parameters.sampleQty, 'sampleQty')
        if (samplingType == 'FIXED' && (sampleQty == null || sampleQty <= BigDecimal.ZERO)) {
            return fail(422, 42263, 'samplingType=FIXED 时 sampleQty 必须为正数')
        }
        Long planVersion = CarpaiQcSupport.toLong(parameters.planVersion, 'planVersion') ?: 1L
        if (planVersion <= 0) {
            return fail(422, 42263, "planVersion 必须为正整数: ${parameters.planVersion}")
        }
        String productId = parameters.productId?.toString()?.trim() ?: null
        if (productId) {
            if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
                return fail(422, 42263, "产品不存在：${productId}")
            }
        }
        String facilityId = parameters.facilityId?.toString()?.trim() ?: null
        if (facilityId && !EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42263, "工厂不存在：${facilityId}")
        }
        List rawItems = parameters.items
        if (rawItems != null && !(rawItems instanceof List)) {
            return fail(422, 42263, 'items 必须为数组')
        }
        List<Map> items = []
        if (rawItems) {
            for (int i = 0; i < rawItems.size(); i++) {
                Object rowObj = rawItems.get(i)
                if (!(rowObj instanceof Map)) {
                    return fail(422, 42263, "items[${i}] 必须为对象")
                }
                Map row = (Map) rowObj
                String itemName = row.itemName?.toString()?.trim()
                if (!itemName) {
                    return fail(422, 42263, "items[${i}].itemName 必填")
                }
                String itemType = CarpaiQcSupport.normalizeUpper(row.itemType)
                if (itemType && !(itemType in CarpaiQcSupport.ITEM_TYPES)) {
                    return fail(422, 42263, "items[${i}].itemType 非法: ${itemType}")
                }
                items.add([seqId         : row.seqId?.toString()?.trim() ?: String.format('%03d', i + 1),
                           itemName      : itemName,
                           itemType      : itemType,
                           standardDesc  : row.standardDesc?.toString() ?: null,
                           targetValue   : CarpaiQcSupport.toBigDecimal(row.targetValue, "items[${i}].targetValue"),
                           upperTolerance: CarpaiQcSupport.toBigDecimal(row.upperTolerance, "items[${i}].upperTolerance"),
                           lowerTolerance: CarpaiQcSupport.toBigDecimal(row.lowerTolerance, "items[${i}].lowerTolerance"),
                           unit          : row.unit?.toString()?.trim() ?: null,
                           criticalFlag  : CarpaiQcSupport.normalizeUpper(row.criticalFlag) == 'Y' ? 'Y' : 'N',
                           requiredFlag  : CarpaiQcSupport.normalizeUpper(row.requiredFlag) == 'N' ? 'N' : 'Y'])
            }
            Set seqSet = items.collect { it.seqId } as Set
            if (seqSet.size() < items.size()) {
                return fail(422, 42263, 'items[].seqId 存在重复')
            }
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue plan
        boolean created = false
        if (parameters.planId?.toString()?.trim()) {
            plan = EntityQuery.use(delegator).from('CarpaiQcPlan')
                    .where('planId', parameters.planId.toString().trim()).queryOne()
            if (!plan) {
                return fail(404, 40438, "检验方案不存在：${parameters.planId}")
            }
            if (plan.getString('statusId') == 'QC_PLAN_ACTIVE' && (inspectionType != plan.getString('inspectionType') ||
                    productId != plan.getString('productId') || planVersion != ((Long) plan.getLong('planVersion')))) {
                return fail(409, 40919, 'ACTIVE 方案不可修改类型/产品/版本；请停用后调整或新建版本')
            }
        } else {
            // 唯一约束（inspectionType, productId, planVersion）的友好校验
            Map uniqCond = [inspectionType: inspectionType, planVersion: planVersion,
                            productId     : productId] as Map<String, Object>
            long dup = EntityQuery.use(delegator).from('CarpaiQcPlan').where(uniqCond).queryCount()
            if (dup > 0) {
                return fail(409, 40919, "方案版本冲突：inspectionType=${inspectionType} productId=${productId ?: '(通用)'} planVersion=${planVersion} 已存在")
            }
            plan = delegator.makeValue('CarpaiQcPlan', [
                    planId           : delegator.getNextSeqId('CarpaiQcPlan'),
                    planName         : planName,
                    planVersion      : planVersion,
                    inspectionType   : inspectionType,
                    productId        : productId,
                    facilityId       : facilityId,
                    samplingType     : samplingType,
                    sampleQty        : sampleQty,
                    aqlCode          : parameters.aqlCode?.toString()?.trim() ?: null,
                    statusId         : 'QC_PLAN_DRAFT',
                    remarks          : parameters.remarks?.toString() ?: null,
                    createdByUserLogin: userLoginId,
                    createdDate      : now,
            ])
            plan.create()
            created = true
        }
        if (!created) {
            GenericValue update = delegator.makeValue('CarpaiQcPlan', [
                    planId     : plan.planId,
                    planName   : planName,
                    samplingType: samplingType,
                    sampleQty  : sampleQty,
                    aqlCode    : parameters.aqlCode?.toString()?.trim() ?: null,
                    remarks    : parameters.remarks?.toString() ?: plan.getString('remarks'),
            ])
            update.store()
        }

        // 检验项：整单替换（幂等重放安全）
        if (rawItems != null) {
            List<GenericValue> oldItems = EntityQuery.use(delegator).from('CarpaiQcPlanItem')
                    .where('planId', plan.planId).queryList()
            for (GenericValue old in oldItems) {
                delegator.removeValue(old)
            }
            for (Map item in items) {
                delegator.makeValue('CarpaiQcPlanItem', [
                        planItemId    : delegator.getNextSeqId('CarpaiQcPlanItem'),
                        planId        : plan.planId,
                        seqId         : item.seqId,
                        itemName      : item.itemName,
                        itemType      : item.itemType,
                        standardDesc  : item.standardDesc,
                        targetValue   : item.targetValue,
                        upperTolerance: item.upperTolerance,
                        lowerTolerance: item.lowerTolerance,
                        unit          : item.unit,
                        criticalFlag  : item.criticalFlag,
                        requiredFlag  : item.requiredFlag,
                ]).create()
            }
        }
        List<GenericValue> savedItems = EntityQuery.use(delegator).from('CarpaiQcPlanItem')
                .where('planId', plan.planId).orderBy('seqId').queryList()
        return ok([plan: CarpaiQcSupport.planView(plan),
                   items: savedItems.collect { CarpaiQcSupport.planItemView(it) },
                   created: created], created ? 201 : 200)
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验方案保存失败: ${e.message}")
    }
}

Map carpaiQcActivatePlan() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可启用检验方案')
    }
    try {
        GenericValue plan = findPlan(parameters.planId)
        if (!plan) {
            return fail(404, 40438, "检验方案不存在：${parameters.planId}")
        }
        String statusId = plan.getString('statusId')
        if (statusId == 'QC_PLAN_ACTIVE') {
            return ok([plan: CarpaiQcSupport.planView(plan), statusId: statusId])
        }
        if (statusId != 'QC_PLAN_DRAFT' && statusId != 'QC_PLAN_DISABLED') {
            return fail(409, 40919, "方案状态不允许启用：${statusId}")
        }
        // 同（类型 + 产品）只允许一个 ACTIVE 方案
        Map cond = [inspectionType: plan.getString('inspectionType'),
                    statusId      : 'QC_PLAN_ACTIVE',
                    productId     : plan.getString('productId')] as Map<String, Object>
        List<GenericValue> active = EntityQuery.use(delegator).from('CarpaiQcPlan').where(cond).queryList()
        List<GenericValue> others = active.findAll { it.getString('planId') != plan.getString('planId') }
        if (others) {
            return fail(409, 40919, "同类型同产品已有 ACTIVE 方案（planId=${others.first().planId}），请先停用")
        }
        delegator.makeValue('CarpaiQcPlan', [planId: plan.planId, statusId: 'QC_PLAN_ACTIVE']).store()
        plan.setString('statusId', 'QC_PLAN_ACTIVE')
        return ok([plan: CarpaiQcSupport.planView(plan)])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验方案启用失败: ${e.message}")
    }
}

Map carpaiQcDisablePlan() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可停用检验方案')
    }
    try {
        GenericValue plan = findPlan(parameters.planId)
        if (!plan) {
            return fail(404, 40438, "检验方案不存在：${parameters.planId}")
        }
        if (plan.getString('statusId') != 'QC_PLAN_ACTIVE') {
            return fail(409, 40919, "仅 ACTIVE 方案可停用（当前 ${plan.getString('statusId')}）")
        }
        delegator.makeValue('CarpaiQcPlan', [planId: plan.planId, statusId: 'QC_PLAN_DISABLED']).store()
        plan.setString('statusId', 'QC_PLAN_DISABLED')
        return ok([plan: CarpaiQcSupport.planView(plan)])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验方案停用失败: ${e.message}")
    }
}

Map carpaiQcListPlans() {
    try {
        List conditions = []
        if (parameters.inspectionType?.toString()?.trim()) {
            String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
            if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
                return fail(422, 42263, "inspectionType 非法: ${inspectionType}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionType', inspectionType))
        }
        if (parameters.productId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('productId', parameters.productId.toString().trim()))
        }
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiQcSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiQcSupport.PLAN_STATUSES)) {
                return fail(422, 42263, "statusId 非法: ${statusId}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('statusId', statusId))
        }
        if (parameters.planName?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('planName',
                    org.apache.ofbiz.entity.condition.EntityOperator.LIKE, '%' + parameters.planName.toString().trim() + '%'))
        }
        int limit = parseLimit(parameters.limit, 50)
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiQcPlan')
        if (conditions) {
            query = query.where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                    org.apache.ofbiz.entity.condition.EntityOperator.AND))
        }
        List<GenericValue> rows = query.orderBy('-createdDate').maxRows(limit).queryList()
        return ok([items: rows.collect { CarpaiQcSupport.planView(it) }, count: rows.size()])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验方案查询失败: ${e.message}")
    }
}

Map carpaiQcGetPlan() {
    try {
        GenericValue plan = findPlan(parameters.planId)
        if (!plan) {
            return fail(404, 40438, "检验方案不存在：${parameters.planId}")
        }
        List<GenericValue> items = EntityQuery.use(delegator).from('CarpaiQcPlanItem')
                .where('planId', plan.planId).orderBy('seqId').queryList()
        return ok([plan: CarpaiQcSupport.planView(plan), items: items.collect { CarpaiQcSupport.planItemView(it) }])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验方案查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 检验单（IQC/IPQC/OQC 流程）
// ──────────────────────────────────────────────────────────────────────
Map carpaiQcCreateOrder() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可创建检验单')
    }
    try {
        String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
        if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
            return fail(422, 42263, "inspectionType 非法（应为 IQC/IPQC/OQC/FCT）: ${parameters.inspectionType}")
        }
        String sourceType = CarpaiQcSupport.normalizeUpper(parameters.sourceType) ?: 'MANUAL'
        if (!(sourceType in CarpaiQcSupport.SOURCE_TYPES)) {
            return fail(422, 42263, "sourceType 非法（应为 PURCHASE_RECEIPT/WORK_ORDER_OP/SALES_SHIPMENT/MANUAL）: ${parameters.sourceType}")
        }
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42263, 'productId 必填')
        }
        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(422, 42263, "产品不存在：${productId}")
        }
        BigDecimal sourceQty = CarpaiQcSupport.toBigDecimal(parameters.sourceQty, 'sourceQty')
        if (sourceQty == null || sourceQty <= BigDecimal.ZERO) {
            return fail(422, 42263, "sourceQty 必须为正数: ${parameters.sourceQty}")
        }
        String workEffortId = parameters.workEffortId?.toString()?.trim() ?: null
        if (workEffortId && !EntityQuery.use(delegator).from('WorkEffort').where('workEffortId', workEffortId).queryOne()) {
            return fail(422, 42263, "工单不存在：${workEffortId}")
        }
        Long opSeqId = CarpaiQcSupport.toLong(parameters.opSeqId, 'opSeqId')
        String inspectorPartyId = parameters.inspectorPartyId?.toString()?.trim() ?: null
        if (inspectorPartyId && !EntityQuery.use(delegator).from('Party').where('partyId', inspectorPartyId).queryOne()) {
            return fail(422, 42263, "检验员 Party 不存在：${inspectorPartyId}")
        }
        String facilityId = parameters.facilityId?.toString()?.trim() ?: null
        if (facilityId && !EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42263, "工厂不存在：${facilityId}")
        }
        java.sql.Date plannedDate = CarpaiQcSupport.parseSqlDate(parameters.plannedDate, 'plannedDate')

        GenericValue plan = null
        GenericValue lockedRevision = null
        if (parameters.planRevisionId?.toString()?.trim()) {
            lockedRevision = EntityQuery.use(delegator).from('CarpaiQcPlanRevision')
                    .where('revisionId', parameters.planRevisionId.toString().trim()).queryOne()
            if (!lockedRevision) {
                return fail(404, 40438, "方案版本快照不存在：${parameters.planRevisionId}")
            }
        }
        if (parameters.planId?.toString()?.trim()) {
            plan = EntityQuery.use(delegator).from('CarpaiQcPlan')
                    .where('planId', parameters.planId.toString().trim()).queryOne()
            if (!plan) {
                return fail(404, 40438, "检验方案不存在：${parameters.planId}")
            }
            if (plan.getString('statusId') != 'QC_PLAN_ACTIVE') {
                return fail(409, 40919, "检验方案非 ACTIVE（当前 ${plan.getString('statusId')}），不可用于建单")
            }
            if (plan.getString('inspectionType') != inspectionType) {
                return fail(422, 42263, "方案类型 ${plan.inspectionType} 与检验单类型 ${inspectionType} 不一致")
            }
        } else {
            plan = autoMatchPlan(inspectionType, productId)
        }

        BigDecimal sampleQty
        if (parameters.sampleQty != null && parameters.sampleQty.toString().trim()) {
            sampleQty = CarpaiQcSupport.toBigDecimal(parameters.sampleQty, 'sampleQty')
            if (sampleQty == null || sampleQty <= BigDecimal.ZERO) {
                return fail(422, 42263, "sampleQty 必须为正数: ${parameters.sampleQty}")
            }
            if (sampleQty > sourceQty) {
                return fail(422, 42263, "sampleQty(${sampleQty}) 不可超过 sourceQty(${sourceQty})")
            }
        } else if (lockedRevision) {
            // 锁定版本快照：抽样口径按快照头计算（不可变，与方案后续修改解耦）
            sampleQty = CarpaiQcSupport.computeSampleQty(
                    lockedRevision.getString('samplingType'),
                    lockedRevision.getBigDecimal('sampleQty'),
                    sourceQty)
        } else {
            sampleQty = CarpaiQcSupport.computeSampleQty(
                    plan ? plan.getString('samplingType') : 'FULL',
                    plan ? plan.getBigDecimal('sampleQty') : null,
                    sourceQty)
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        String inspectionNo = CarpaiQcSupport.nextBusinessNo(delegator, 'CarpaiQcOrder', 'inspectionNo', inspectionType, now)
        GenericValue order = delegator.makeValue('CarpaiQcOrder', [
                inspectionId : delegator.getNextSeqId('CarpaiQcOrder'),
                inspectionNo : inspectionNo,
                inspectionType: inspectionType,
                sourceType   : sourceType,
                sourceRefId  : parameters.sourceRefId?.toString()?.trim() ?: null,
                workEffortId : workEffortId,
                opSeqId      : opSeqId,
                productId    : productId,
                lotId        : parameters.lotId?.toString()?.trim() ?: null,
                snId         : parameters.snId?.toString()?.trim() ?: null,
                planId       : plan?.planId ?: lockedRevision?.getString('planId'),
                planVersion  : lockedRevision ? lockedRevision.getLong('planVersion')
                        : (plan ? plan.getLong('planVersion') : null),
                planRevisionId: lockedRevision?.getString('revisionId'),
                sourceQty    : sourceQty,
                sampleQty    : sampleQty,
                inspectedQty : BigDecimal.ZERO,
                passQty      : BigDecimal.ZERO,
                failQty      : BigDecimal.ZERO,
                statusId     : 'QC_CREATED',
                inspectorPartyId: inspectorPartyId,
                facilityId   : facilityId,
                plannedDate  : plannedDate,
                remarks      : parameters.remarks?.toString() ?: null,
                createdByUserLogin: userLoginId,
                createdDate  : now,
        ])
        order.create()
        return ok([order: CarpaiQcSupport.orderView(order),
                   plan: plan ? CarpaiQcSupport.planView(plan) : null], 201)
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验单创建失败: ${e.message}")
    }
}

Map carpaiQcListOrders() {
    try {
        List conditions = []
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiQcSupport.normalizeUpper(parameters.statusId)
            if (statusId != 'QC_ACTIVE' && !(statusId in (CarpaiQcSupport.ORDER_ACTIVE_STATUSES +
                    CarpaiQcSupport.ORDER_TERMINAL_STATUSES + ['QC_FAILED']))) {
                return fail(422, 42263, "statusId 非法: ${statusId}")
            }
            if (statusId == 'QC_ACTIVE') {
                conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('statusId',
                        org.apache.ofbiz.entity.condition.EntityOperator.IN, CarpaiQcSupport.ORDER_ACTIVE_STATUSES as List))
            } else {
                conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('statusId', statusId))
            }
        }
        if (parameters.inspectionType?.toString()?.trim()) {
            String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
            if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
                return fail(422, 42263, "inspectionType 非法: ${inspectionType}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionType', inspectionType))
        }
        if (parameters.workEffortId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('workEffortId', parameters.workEffortId.toString().trim()))
        }
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.productId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('productId', parameters.productId.toString().trim()))
        }
        if (parameters.inspectionNo?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionNo',
                    org.apache.ofbiz.entity.condition.EntityOperator.LIKE, '%' + parameters.inspectionNo.toString().trim() + '%'))
        }
        Timestamp dateFrom = CarpaiQcSupport.parseDate(parameters.dateFrom, 'dateFrom')
        if (dateFrom) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.GREATER_THAN_EQUAL_TO, dateFrom))
        }
        Timestamp dateTo = CarpaiQcSupport.parseDate(parameters.dateTo, 'dateTo')
        if (dateTo) {
            Timestamp endOfDay = new Timestamp(dateTo.getTime() + 24L * 3600L * 1000L - 1L)
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.LESS_THAN_EQUAL_TO, endOfDay))
        }
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiQcOrder')
        if (conditions) {
            query = query.where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                    org.apache.ofbiz.entity.condition.EntityOperator.AND))
        }
        int limit = parseLimit(parameters.limit, 50)
        List<GenericValue> rows = query.orderBy('-createdDate').maxRows(limit).queryList()
        return ok([items: rows.collect { CarpaiQcSupport.orderView(it) }, count: rows.size()])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验单查询失败: ${e.message}")
    }
}

Map carpaiQcGetOrder() {
    try {
        GenericValue order = findOrder(parameters.inspectionId)
        if (!order) {
            return fail(404, 40439, "检验单不存在：${parameters.inspectionId}")
        }
        List<GenericValue> records = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                .where('inspectionId', order.inspectionId).orderBy('seqId').queryList()
        List<GenericValue> dispositions = EntityQuery.use(delegator).from('CarpaiQcDisposition')
                .where('inspectionId', order.inspectionId).orderBy('-proposedTs').queryList()
        GenericValue plan = order.getString('planId') ? EntityQuery.use(delegator).from('CarpaiQcPlan')
                .where('planId', order.getString('planId')).queryOne() : null
        return ok([order : CarpaiQcSupport.orderView(order),
                   records: records.collect { CarpaiQcSupport.recordView(it) },
                   dispositions: dispositions.collect { CarpaiQcSupport.dispositionView(it) },
                   plan   : plan ? CarpaiQcSupport.planView(plan) : null])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验单查询失败: ${e.message}")
    }
}

Map carpaiQcListDispositions() {
    try {
        List conditions = []
        if (parameters.statusId?.toString()?.trim()) {
            String statusId = CarpaiQcSupport.normalizeUpper(parameters.statusId)
            if (!(statusId in CarpaiQcSupport.DISPOSITION_STATUSES)) {
                return fail(422, 42263, "statusId 非法: ${statusId}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('statusId', statusId))
        }
        if (parameters.dispositionType?.toString()?.trim()) {
            String dispositionType = CarpaiQcSupport.normalizeUpper(parameters.dispositionType)
            if (!(dispositionType in CarpaiQcSupport.DISPOSITION_TYPES)) {
                return fail(422, 42263, "dispositionType 非法: ${dispositionType}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('dispositionType', dispositionType))
        }
        if (parameters.inspectionId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionId', parameters.inspectionId.toString().trim()))
        }
        Timestamp dateFrom = CarpaiQcSupport.parseDate(parameters.dateFrom, 'dateFrom')
        if (dateFrom) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.GREATER_THAN_EQUAL_TO, dateFrom))
        }
        Timestamp dateTo = CarpaiQcSupport.parseDate(parameters.dateTo, 'dateTo')
        if (dateTo) {
            Timestamp endOfDay = new Timestamp(dateTo.getTime() + 24L * 3600L * 1000L - 1L)
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.LESS_THAN_EQUAL_TO, endOfDay))
        }
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiQcDisposition')
        if (conditions) {
            query = query.where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                    org.apache.ofbiz.entity.condition.EntityOperator.AND))
        }
        int limit = parseLimit(parameters.limit, 50)
        List<GenericValue> rows = query.orderBy('-proposedTs').maxRows(limit).queryList()
        return ok([items: rows.collect { CarpaiQcSupport.dispositionView(it) }, count: rows.size()])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "处置单查询失败: ${e.message}")
    }
}

Map carpaiQcStartOrder() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可开始检验')
    }
    try {
        GenericValue order = findOrder(parameters.inspectionId)
        if (!order) {
            return fail(404, 40439, "检验单不存在：${parameters.inspectionId}")
        }
        if (order.getString('statusId') != 'QC_CREATED') {
            return fail(409, 40919, "仅 QC_CREATED 检验单可开始（当前 ${order.getString('statusId')}）")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        delegator.makeValue('CarpaiQcOrder', [inspectionId: order.inspectionId,
                                              statusId: 'QC_IN_PROGRESS', actualStartTs: now]).store()
        order.setString('statusId', 'QC_IN_PROGRESS')
        order.set('actualStartTs', now)
        return ok([order: CarpaiQcSupport.orderView(order)])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验单开始失败: ${e.message}")
    }
}

Map carpaiQcSubmitResult() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可提交检验结果')
    }
    try {
        GenericValue order = findOrder(parameters.inspectionId)
        if (!order) {
            return fail(404, 40439, "检验单不存在：${parameters.inspectionId}")
        }
        List records = parameters.records
        if (records != null && !(records instanceof List)) {
            return fail(422, 42263, 'records 必须为数组')
        }
        boolean completed = isTruthy(parameters.completed)
        Map result = CarpaiQcSupport.submitInspectionRecords(delegator, order,
                (records ?: []) as List, completed, 'MANUAL',
                userLoginId, UtilDateTime.nowTimestamp(), parameters.remarks?.toString())
        if (!result.ok) {
            return fail(409, 40919, result.message)
        }
        return ok(result.summary)
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验结果提交失败: ${e.message}")
    }
}

Map carpaiQcCancelOrder() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可取消检验单')
    }
    try {
        GenericValue order = findOrder(parameters.inspectionId)
        if (!order) {
            return fail(404, 40439, "检验单不存在：${parameters.inspectionId}")
        }
        String statusId = order.getString('statusId')
        if (!(statusId in CarpaiQcSupport.ORDER_ACTIVE_STATUSES)) {
            return fail(409, 40919, "仅 QC_CREATED/QC_IN_PROGRESS 检验单可取消（当前 ${statusId}）")
        }
        delegator.makeValue('CarpaiQcOrder', [inspectionId: order.inspectionId,
                                              statusId: 'QC_CANCELLED',
                                              remarks: parameters.remarks?.toString() ?: order.getString('remarks'),
                                              actualEndTs: UtilDateTime.nowTimestamp()]).store()
        order.setString('statusId', 'QC_CANCELLED')
        return ok([order: CarpaiQcSupport.orderView(order)])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验单取消失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 不合格处置
// ──────────────────────────────────────────────────────────────────────
Map carpaiQcCreateDisposition() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可发起不合格处置')
    }
    try {
        GenericValue order = findOrder(parameters.inspectionId)
        if (!order) {
            return fail(404, 40439, "检验单不存在：${parameters.inspectionId}")
        }
        if (order.getString('statusId') != 'QC_FAILED') {
            return fail(409, 40919, "仅 QC_FAILED 检验单可发起处置（当前 ${order.getString('statusId')}）")
        }
        // 已有在途处置（PROPOSED/APPROVED）时拒绝重复发起
        long pending = EntityQuery.use(delegator).from('CarpaiQcDisposition')
                .where('inspectionId', order.inspectionId).queryList()
                .count { it.getString('statusId') in ['QC_DISP_PROPOSED', 'QC_DISP_APPROVED'] }
        if (pending > 0) {
            return fail(409, 40920, '该检验单已有在途处置单，请先完成决策')
        }
        String dispositionType = CarpaiQcSupport.normalizeUpper(parameters.dispositionType)
        if (!(dispositionType in CarpaiQcSupport.DISPOSITION_TYPES)) {
            return fail(422, 42263, "dispositionType 非法（应为 CONCESSION/REWORK/RETURN_SUPPLIER/SCRAP/SORT_REINSPECT）: ${parameters.dispositionType}")
        }
        BigDecimal failQty = order.getBigDecimal('failQty') ?: BigDecimal.ZERO
        BigDecimal qtyConceded = CarpaiQcSupport.toBigDecimal(parameters.qtyConceded, 'qtyConceded') ?: BigDecimal.ZERO
        BigDecimal qtyToRework = CarpaiQcSupport.toBigDecimal(parameters.qtyToRework, 'qtyToRework') ?: BigDecimal.ZERO
        BigDecimal qtyToReturn = CarpaiQcSupport.toBigDecimal(parameters.qtyToReturn, 'qtyToReturn') ?: BigDecimal.ZERO
        BigDecimal qtyScrapped = CarpaiQcSupport.toBigDecimal(parameters.qtyScrapped, 'qtyScrapped') ?: BigDecimal.ZERO
        List<BigDecimal> allocations = [qtyConceded, qtyToRework, qtyToReturn, qtyScrapped]
        if (allocations.any { it < BigDecimal.ZERO }) {
            return fail(422, 42263, '处置数量不能为负')
        }
        BigDecimal allocated = allocations.sum() as BigDecimal
        if (allocated != failQty) {
            return fail(422, 42263, "处置数量分配合计(${allocated})须等于不合格数(${failQty})")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String dispositionNo = CarpaiQcSupport.nextBusinessNo(delegator, 'CarpaiQcDisposition', 'dispositionNo', 'DSP', now)
        GenericValue disp = delegator.makeValue('CarpaiQcDisposition', [
                dispositionId  : delegator.getNextSeqId('CarpaiQcDisposition'),
                dispositionNo  : dispositionNo,
                inspectionId   : order.inspectionId,
                failQty        : failQty,
                dispositionType: dispositionType,
                qtyConceded    : qtyConceded,
                qtyToRework    : qtyToRework,
                qtyToReturn    : qtyToReturn,
                qtyScrapped    : qtyScrapped,
                reason         : parameters.reason?.toString() ?: null,
                statusId       : 'QC_DISP_PROPOSED',
                proposedBy     : userLoginId,
                proposedTs     : now,
                remarks        : parameters.remarks?.toString() ?: null,
                createdByUserLogin: userLoginId,
                createdDate    : now,
        ])
        disp.create()
        return ok([disposition: CarpaiQcSupport.dispositionView(disp)], 201)
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "处置单创建失败: ${e.message}")
    }
}

Map carpaiQcDecideDisposition() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isQcReviewer(delegator, userLoginId)) {
        return fail(403, 40312, '仅处置决策员（CARPAI_QC_REVIEWER/FULLADMIN）可审批处置单')
    }
    try {
        GenericValue disp = findDisposition(parameters.dispositionId)
        if (!disp) {
            return fail(404, 40440, "处置单不存在：${parameters.dispositionId}")
        }
        if (disp.getString('statusId') != 'QC_DISP_PROPOSED') {
            return fail(409, 40920, "仅 QC_DISP_PROPOSED 处置单可决策（当前 ${disp.getString('statusId')}）")
        }
        String decision = CarpaiQcSupport.normalizeUpper(parameters.decision)
        if (!(decision in ['APPROVED', 'REJECTED'])) {
            return fail(422, 42263, "decision 非法（应为 APPROVED/REJECTED）: ${parameters.decision}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        delegator.makeValue('CarpaiQcDisposition', [
                dispositionId: disp.dispositionId,
                statusId     : decision == 'APPROVED' ? 'QC_DISP_APPROVED' : 'QC_DISP_REJECTED',
                decidedBy    : userLoginId,
                decidedTs    : now,
                remarks      : parameters.remarks?.toString() ?: disp.getString('remarks'),
        ]).store()
        disp.setString('statusId', decision == 'APPROVED' ? 'QC_DISP_APPROVED' : 'QC_DISP_REJECTED')
        disp.setString('decidedBy', userLoginId)
        disp.set('decidedTs', now)
        return ok([disposition: CarpaiQcSupport.dispositionView(disp)])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "处置单决策失败: ${e.message}")
    }
}

Map carpaiQcExecuteDisposition() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isQcReviewer(delegator, userLoginId)) {
        return fail(403, 40312, '仅处置决策员（CARPAI_QC_REVIEWER/FULLADMIN）可执行处置单')
    }
    try {
        GenericValue disp = findDisposition(parameters.dispositionId)
        if (!disp) {
            return fail(404, 40440, "处置单不存在：${parameters.dispositionId}")
        }
        if (disp.getString('statusId') != 'QC_DISP_APPROVED') {
            return fail(409, 40920, "仅 QC_DISP_APPROVED 处置单可执行（当前 ${disp.getString('statusId')}）")
        }
        String reworkWorkEffortId = parameters.reworkWorkEffortId?.toString()?.trim() ?: null
        if (reworkWorkEffortId) {
            GenericValue rework = EntityQuery.use(delegator).from('WorkEffort')
                    .where('workEffortId', reworkWorkEffortId).queryOne()
            if (!rework) {
                return fail(422, 42263, "返工工单不存在：${reworkWorkEffortId}")
            }
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        delegator.makeValue('CarpaiQcDisposition', [
                dispositionId     : disp.dispositionId,
                statusId          : 'QC_DISP_EXECUTED',
                executedTs        : now,
                reworkWorkEffortId: reworkWorkEffortId,
        ]).store()
        // 处置闭环：检验单落 QC_DISPOSITIONED 终态并回填处置单
        delegator.makeValue('CarpaiQcOrder', [
                inspectionId : disp.getString('inspectionId'),
                statusId     : 'QC_DISPOSITIONED',
                dispositionId: disp.dispositionId,
        ]).store()
        disp.setString('statusId', 'QC_DISP_EXECUTED')
        disp.set('executedTs', now)
        if (reworkWorkEffortId) {
            disp.setString('reworkWorkEffortId', reworkWorkEffortId)
        }
        return ok([disposition: CarpaiQcSupport.dispositionView(disp),
                   orderStatusId: 'QC_DISPOSITIONED'])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "处置单执行失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 看板与统计（车间看板数据源）
// ──────────────────────────────────────────────────────────────────────
Map carpaiQcDashboard() {
    try {
        List conditions = []
        if (parameters.facilityId?.toString()?.trim()) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
        }
        if (parameters.inspectionType?.toString()?.trim()) {
            String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
            if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
                return fail(422, 42263, "inspectionType 非法: ${inspectionType}")
            }
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionType', inspectionType))
        }
        Timestamp dateFrom = CarpaiQcSupport.parseDate(parameters.dateFrom, 'dateFrom')
        if (dateFrom) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.GREATER_THAN_EQUAL_TO, dateFrom))
        }
        Timestamp dateTo = CarpaiQcSupport.parseDate(parameters.dateTo, 'dateTo')
        if (dateTo) {
            Timestamp endOfDay = new Timestamp(dateTo.getTime() + 24L * 3600L * 1000L - 1L)
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                    org.apache.ofbiz.entity.condition.EntityOperator.LESS_THAN_EQUAL_TO, endOfDay))
        }
        EntityQuery query = EntityQuery.use(delegator).from('CarpaiQcOrder')
        List<GenericValue> orders = (conditions ?
                query.where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                        org.apache.ofbiz.entity.condition.EntityOperator.AND)) : query)
                .orderBy('-createdDate').maxRows(2000).queryList()

        Map<String, Long> statusCounts = [:]
        Map<String, Map> typeStats = [:]
        BigDecimal totalInspected = BigDecimal.ZERO
        BigDecimal totalFail = BigDecimal.ZERO
        for (GenericValue order in orders) {
            String statusId = order.getString('statusId')
            statusCounts.put(statusId, (statusCounts.get(statusId) ?: 0L) + 1L)
            String type = order.getString('inspectionType')
            Map stats = typeStats.computeIfAbsent(type, { [total: 0L, passed: 0L, failed: 0L, inProgress: 0L] })
            stats.total = (stats.total as long) + 1L
            if (statusId == 'QC_PASSED') {
                stats.passed = (stats.passed as long) + 1L
            } else if (statusId == 'QC_FAILED' || statusId == 'QC_DISPOSITIONED') {
                stats.failed = (stats.failed as long) + 1L
            } else if (statusId == 'QC_IN_PROGRESS' || statusId == 'QC_CREATED') {
                stats.inProgress = (stats.inProgress as long) + 1L
            }
            totalInspected = totalInspected.add(order.getBigDecimal('inspectedQty') ?: BigDecimal.ZERO)
            totalFail = totalFail.add(order.getBigDecimal('failQty') ?: BigDecimal.ZERO)
        }
        typeStats.each { String type, Map stats ->
            long closed = (stats.passed as long) + (stats.failed as long)
            stats.passRate = closed > 0L ?
                    new BigDecimal(stats.passed as long).multiply(new BigDecimal('100')).divide(new BigDecimal(closed), 2, java.math.RoundingMode.HALF_UP) : null
        }

        // 不良 Pareto：近窗口内检验单的 FAIL 记录按 defectCode 聚合（Top 10）
        List<String> orderIds = orders.take(1000).collect { it.getString('inspectionId') }
        Map<String, Long> defectCounts = [:]
        if (orderIds) {
            List<GenericValue> failRecords = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                    .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition([
                            org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionId',
                                    org.apache.ofbiz.entity.condition.EntityOperator.IN, orderIds),
                            org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('verdict', 'FAIL'),
                    ], org.apache.ofbiz.entity.condition.EntityOperator.AND)).queryList()
            for (GenericValue record in failRecords) {
                String defectCode = record.getString('defectCode') ?: 'UNSPECIFIED'
                defectCounts.put(defectCode, (defectCounts.get(defectCode) ?: 0L) + 1L)
            }
        }
        List<Map> defectTop = defectCounts.entrySet().toList()
                .sort { -it.value }.take(10)
                .collect { [defectCode: it.key, count: it.value] }

        // 待检清单（最旧优先，Top 10）
        List<Map> pending = orders.findAll { it.getString('statusId') in CarpaiQcSupport.ORDER_ACTIVE_STATUSES }
                .take(10).collect { CarpaiQcSupport.orderView(it) }

        return ok([window    : [dateFrom: parameters.dateFrom, dateTo: parameters.dateTo,
                                facilityId: parameters.facilityId, inspectionType: parameters.inspectionType],
                   totals    : [orders: orders.size(), inspectedQty: totalInspected, failQty: totalFail],
                   statusCounts: statusCounts,
                   typeStats : typeStats,
                   defectTop : defectTop,
                   pendingList: pending])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检验看板查询失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// QC 统计分析（切片 1：检查表/帕累托/层别/直方图；切片 2 AQL 预研）
// ──────────────────────────────────────────────────────────────────────

/** 统计查询公共条件构建：facilityId/inspectionType/dateFrom/dateTo → 检验单条件列表。 */
private List buildOrderConditions() {
    List conditions = []
    if (parameters.facilityId?.toString()?.trim()) {
        conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('facilityId', parameters.facilityId.toString().trim()))
    }
    if (parameters.inspectionType?.toString()?.trim()) {
        String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType)
        if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
            return null
        }
        conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionType', inspectionType))
    }
    Timestamp dateFrom = CarpaiQcSupport.parseDate(parameters.dateFrom, 'dateFrom')
    if (dateFrom) {
        conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                org.apache.ofbiz.entity.condition.EntityOperator.GREATER_THAN_EQUAL_TO, dateFrom))
    }
    Timestamp dateTo = CarpaiQcSupport.parseDate(parameters.dateTo, 'dateTo')
    if (dateTo) {
        Timestamp endOfDay = new Timestamp(dateTo.getTime() + 24L * 3600L * 1000L - 1L)
        conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('createdDate',
                org.apache.ofbiz.entity.condition.EntityOperator.LESS_THAN_EQUAL_TO, endOfDay))
    }
    return conditions
}

/** 拉取过滤后检验单与 FAIL 检验记录（统计服务共用）。返回 [orders, failRecords]。 */
private Map fetchOrdersAndFailRecords() {
    List conditions = buildOrderConditions()
    if (conditions == null) {
        return null
    }
    EntityQuery query = EntityQuery.use(delegator).from('CarpaiQcOrder')
    List<GenericValue> orders = (conditions ?
            query.where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                    org.apache.ofbiz.entity.condition.EntityOperator.AND)) : query)
            .orderBy('-createdDate').maxRows(2000).queryList()
    List<String> orderIds = orders.collect { it.getString('inspectionId') }
    List<GenericValue> failRecords = []
    if (orderIds) {
        failRecords = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition([
                        org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionId',
                                org.apache.ofbiz.entity.condition.EntityOperator.IN, orderIds),
                        org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('verdict', 'FAIL'),
                ], org.apache.ofbiz.entity.condition.EntityOperator.AND)).queryList()
    }
    return [orders: orders, failRecords: failRecords, orderIds: orderIds]
}

/** 拉取过滤范围内 PASS 检验记录的计量值序列（按 recordedTs 序，直方图/控制图/过程能力共用）。 */
private Map fetchMeasuredValues(String itemName) {
    Map fetched = fetchOrdersAndFailRecords()
    if (fetched == null) {
        return null
    }
    List<BigDecimal> values = []
    if (fetched.orderIds) {
        List conditions = [
                org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionId',
                        org.apache.ofbiz.entity.condition.EntityOperator.IN, fetched.orderIds as List),
                org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('verdict', 'PASS'),
        ]
        if (itemName) {
            conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('itemName', itemName))
        }
        List<GenericValue> records = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                        org.apache.ofbiz.entity.condition.EntityOperator.AND))
                .orderBy('qcRecordId').maxRows(5000).queryList()
        for (GenericValue record in records) {
            BigDecimal mv = record.getBigDecimal('measuredValue')
            if (mv != null) {
                values.add(mv)
            }
        }
    }
    return [values: values, orders: fetched.orders]
}

/** 按指定维度聚合 FAIL 记录计数（层别法/帕累托共用）。strataBy: defectCode/itemType/facilityId。 */
private Map<String, Long> aggregateBy(List<GenericValue> failRecords, List<GenericValue> orders, String strataBy) {
    Map<String, GenericValue> orderMap = orders.collectEntries { [(it.getString('inspectionId')): it] }
    Map<String, Long> counts = [:]
    for (GenericValue record in failRecords) {
        String key
        if (strataBy == 'itemType') {
            key = record.getString('itemType') ?: 'UNSPECIFIED'
        } else if (strataBy == 'facilityId') {
            GenericValue order = orderMap[record.getString('inspectionId')]
            key = order?.getString('facilityId') ?: 'UNSPECIFIED'
        } else {
            key = record.getString('defectCode') ?: 'UNSPECIFIED'
        }
        counts.put(key, (counts.get(key) ?: 0L) + 1L)
    }
    return counts
}

/** 检查表：过滤范围内检验单的检查表式台账（检查频次/合格率汇总）。 */
Map carpaiQcCheckSheet() {
    try {
        Map fetched = fetchOrdersAndFailRecords()
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        List<GenericValue> orders = fetched.orders as List<GenericValue>
        Map<String, Long> statusCounts = [:]
        BigDecimal totalInspected = BigDecimal.ZERO
        BigDecimal totalFail = BigDecimal.ZERO
        for (GenericValue order in orders) {
            String statusId = order.getString('statusId')
            statusCounts.put(statusId, (statusCounts.get(statusId) ?: 0L) + 1L)
            totalInspected = totalInspected.add(order.getBigDecimal('inspectedQty') ?: BigDecimal.ZERO)
            totalFail = totalFail.add(order.getBigDecimal('failQty') ?: BigDecimal.ZERO)
        }
        List<Map> rows = orders.collect { CarpaiQcSupport.orderView(it) }
        return ok([filters : [facilityId: parameters.facilityId, inspectionType: parameters.inspectionType,
                              dateFrom: parameters.dateFrom, dateTo: parameters.dateTo],
                   totals  : [orders: orders.size(), inspectedQty: totalInspected, failQty: totalFail],
                   statusCounts: statusCounts, rows: rows])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "检查表查询失败: ${e.message}")
    }
}

/**
 * 帕累托：FAIL 记录按维度聚合 + 累计百分比 + 「关键少数」标记（累计 ≤80% 的头部项）。
 * strataBy: defectCode（默认）/itemType/facilityId；topN 默认 10，最大 100。
 */
Map carpaiQcPareto() {
    try {
        String strataBy = CarpaiQcSupport.normalizeUpper(parameters.strataBy)?.toLowerCase() ?: 'defectcode'
        if (!(strataBy in ['defectcode', 'itemtype', 'facilityid'])) {
            return fail(422, 42263, "strataBy 非法（应为 defectCode/itemType/facilityId）: ${parameters.strataBy}")
        }
        int topN = (parameters.topN ? Math.min((int) (parameters.topN as int), 100) : 10)
        Map fetched = fetchOrdersAndFailRecords()
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        Map<String, Long> counts = aggregateBy(fetched.failRecords as List<GenericValue>,
                fetched.orders as List<GenericValue>, strataBy)
        List<Map> sorted = counts.entrySet().toList().sort { -it.value }
        long total = counts.values().sum() ?: 0L
        BigDecimal cumulative = BigDecimal.ZERO
        List<Map> items = []
        for (int i = 0; i < sorted.size() && i < topN; i++) {
            BigDecimal pct = total > 0 ? new BigDecimal(sorted[i].value).multiply(new BigDecimal('100'))
                    .divide(new BigDecimal(total), 2, java.math.RoundingMode.HALF_UP) : BigDecimal.ZERO
            cumulative = cumulative.add(pct)
            items.add([key: sorted[i].key, count: sorted[i].value,
                       percent: pct, cumulativePercent: cumulative,
                       vitalFew: cumulative.compareTo(new BigDecimal('80')) <= 0])
        }
        return ok([strataBy: strataBy, totalDefects: total, items: items])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "帕累托统计失败: ${e.message}")
    }
}

/** 层别法：同一缺陷计数按维度分组对比（含各组不良率 = 组 FAIL 数/组已检数）。 */
Map carpaiQcStratify() {
    try {
        String strataBy = CarpaiQcSupport.normalizeUpper(parameters.strataBy)?.toLowerCase() ?: 'facilityid'
        if (!(strataBy in ['defectcode', 'itemtype', 'facilityid', 'inspectiontype'])) {
            return fail(422, 42263, "strataBy 非法（应为 defectCode/itemType/facilityId/inspectionType）: ${parameters.strataBy}")
        }
        // 归一化维度键 → 实体字段名（camelCase），避免小写键直接查询实体报错；
        // itemType 是检验记录字段而非检验单字段，统一走 failRecords 计数分支
        String strataField = strataBy == 'facilityid' ? 'facilityId' :
                (strataBy == 'itemtype' ? 'itemType' :
                        (strataBy == 'inspectiontype' ? 'inspectionType' : strataBy))
        Map fetched = fetchOrdersAndFailRecords()
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        Map<String, GenericValue> orderMap = (fetched.orders as List<GenericValue>).collectEntries { [(it.getString('inspectionId')): it] }
        Map<String, Map> strata = [:]
        for (GenericValue order in fetched.orders as List<GenericValue>) {
            String key = (strataBy == 'inspectiontype') ? order.getString('inspectionType') :
                    (strataBy in ['defectcode', 'itemtype'] ? null : order.getString(strataField))
            if (key == null) {
                continue
            }
            Map bucket = strata.computeIfAbsent(key, { [inspectedQty: BigDecimal.ZERO, failQty: BigDecimal.ZERO, failRecords: 0L] })
            bucket.inspectedQty = (bucket.inspectedQty as BigDecimal).add(order.getBigDecimal('inspectedQty') ?: BigDecimal.ZERO)
            bucket.failQty = (bucket.failQty as BigDecimal).add(order.getBigDecimal('failQty') ?: BigDecimal.ZERO)
        }
        if (strataBy in ['defectcode', 'itemtype']) {
            // 记录级维度：直接按 FAIL 记录的 defectCode/itemType 聚合计数
            Map<String, Long> counts = aggregateBy(fetched.failRecords as List<GenericValue>,
                    fetched.orders as List<GenericValue>, strataBy)
            counts.each { String k, Long v -> strata.put(k, [failRecords: v]) }
        } else {
            for (GenericValue record in fetched.failRecords as List<GenericValue>) {
                GenericValue order = orderMap[record.getString('inspectionId')]
                if (order == null) {
                    continue
                }
                String key = order.getString(strataField) ?: 'UNSPECIFIED'
                Map bucket = strata.computeIfAbsent(key, { [inspectedQty: BigDecimal.ZERO, failQty: BigDecimal.ZERO, failRecords: 0L] })
                bucket.failRecords = (bucket.failRecords as long) + 1L
            }
        }
        List<Map> rows = strata.entrySet().toList().sort { -(it.value.failRecords as long) }.collect { entry ->
            BigDecimal inspected = (entry.value.inspectedQty ?: BigDecimal.ZERO) as BigDecimal
            BigDecimal failQty = (entry.value.failQty ?: BigDecimal.ZERO) as BigDecimal
            [stratum: entry.key, failRecords: entry.value.failRecords,
             inspectedQty: inspected, failQty: failQty,
             defectRate: inspected.signum() > 0 ?
                     CarpaiQcSupport.roundScale(failQty.multiply(new BigDecimal('100')).divide(inspected, 2, java.math.RoundingMode.HALF_UP), 2) : null]
        }
        return ok([strataBy: strataBy, rows: rows])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "层别统计失败: ${e.message}")
    }
}

/** 直方图：过滤范围内计量值（measuredValue 非空记录）Sturges 等宽分箱。 */
Map carpaiQcHistogram() {
    try {
        Map fetched = fetchOrdersAndFailRecords()
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        String itemName = parameters.itemName?.toString()?.trim()
        List<BigDecimal> values = []
        if (fetched.orderIds) {
            List conditions = [
                    org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('inspectionId',
                            org.apache.ofbiz.entity.condition.EntityOperator.IN, fetched.orderIds as List),
                    org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('verdict', 'PASS'),
            ]
            if (itemName) {
                conditions.add(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('itemName', itemName))
            }
            List<GenericValue> records = EntityQuery.use(delegator).from('CarpaiQcOrderItem')
                    .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions,
                            org.apache.ofbiz.entity.condition.EntityOperator.AND))
                    .orderBy('recordedTs').maxRows(5000).queryList()
            for (GenericValue record in records) {
                BigDecimal mv = record.getBigDecimal('measuredValue')
                if (mv != null) {
                    values.add(mv)
                }
            }
        }
        if (values.size() < 2) {
            return fail(422, 42263, "计量值样本不足（需 ≥2 个 measuredValue）: ${values.size()}")
        }
        List<Map> bins = CarpaiQcSupport.histogram(values)
        BigDecimal mu = CarpaiQcSupport.mean(values)
        BigDecimal sigma = CarpaiQcSupport.stdDev(values)
        return ok([n: values.size(), itemName: itemName ?: null,
                   mean: CarpaiQcSupport.roundScale(mu, 4),
                   stdDev: sigma == null ? null : CarpaiQcSupport.roundScale(sigma, 4),
                   min: values.min(), max: values.max(), bins: bins])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "直方图统计失败: ${e.message}")
    }
}

/** AQL 查表：批量 → 字码/样本量/Ac/Re（GB/T 2828.1 一般检查水平 II）。
 *  severity 支持 NORMAL（正常，默认）/ TIGHTENED（加严）/ REDUCED（放宽）三态转移近似。 */
Map carpaiQcAqlLookup() {
    try {
        long lotSize = CarpaiQcSupport.toLong(parameters.lotSize, 'lotSize')
        if (lotSize == null || lotSize < 1) {
            return fail(422, 42263, "lotSize 必须为正整数: ${parameters.lotSize}")
        }
        BigDecimal aql = CarpaiQcSupport.toBigDecimal(parameters.aql, 'aql')
        if (aql == null || !(aql in CarpaiQcSupport.AQL_VALUES)) {
            return fail(422, 42263, "aql 非法（应为 0.25/0.4/0.65/1.0/1.5/2.5/4.0）: ${parameters.aql}")
        }
        String severity = CarpaiQcSupport.normalizeUpper(parameters.severity) ?: 'NORMAL'
        if (!(severity in CarpaiQcSupport.AQL_SEVERITIES)) {
            return fail(422, 42263, CarpaiQcSupport.severityInvalidMessage(parameters.severity))
        }
        Map plan = CarpaiQcSupport.lookupAqlWithSeverity(lotSize, aql, severity)
        if (plan == null) {
            return fail(422, 42263, "无法匹配 AQL 表: lotSize=${lotSize} aql=${aql}")
        }
        return ok([lotSize: lotSize, aql: aql, severity: severity,
                   standard: 'GB/T 2828.1 一般检查水平 II 单次抽样', plan: plan])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "AQL 查表失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// QC 统计分析（切片 2：AQL 转移规则 + 批次判定；切片 3：SPC 控制图 + 过程能力正式化）
// ──────────────────────────────────────────────────────────────────────

/**
 * AQL 批次判定 + 连续批转移规则（GB/T 2828.1-2012 / ISO 2859-1:1999）：
 *   入参：lotSize（正整）、aql、defectQty（非负整）、productId（必填：连续批序列键之一）；
 *         inspectionType 默认 IQC、facilityId 可空（连续批序列按 同类型+同产品+同工厂+同 AQL 建档）。
 *   流程：历史回放当前严格度 → 按严格度查抽样方案 → 判接收/不接收 → 应用转移规则得下一严格度与
 *         转移得分（正常→加严 5 批内 2 批不接收；加严→正常 连续 5 批接收；加严累计 5 批不接收
 *         → 暂停检验 STEOPED；正常→放宽 转移得分 ≥30 且已获负责部门批准；放宽出现不接收批即回正常）
 *         → 写入 CarpaiQcLotJudge 判定记录。
 *   可选：aproveReduced=Y（负责部门批准转放宽）、restart=Y（暂停检验须根因整改确认后从加严重启）、lotId、remarks。
 */
Map carpaiQcJudgeLot() {
    try {
        long lotSize = CarpaiQcSupport.toLong(parameters.lotSize, 'lotSize')
        if (lotSize == null || lotSize < 1) {
            return fail(422, 42263, "lotSize 必须为正整数: ${parameters.lotSize}")
        }
        BigDecimal aql = CarpaiQcSupport.canonnicalAql(CarpaiQcSupport.toBigDecimal(parameters.aql, 'aql'))
        if (aql == null) {
            return fail(422, 42263, "aql 非法（应为 0.25/0.4/0.65/1.0/1.5/2.5/4.0）: ${parameters.aql}")
        }
        Long defQtyObj = CarpaiQcSupport.toLong(parameters.defectQty, 'defectQty')
        if (defQtyObj == null || defQtyObj < 0) {
            return fail(422, 42263, "defectQty 必须为非负整数: ${parameters.defectQty}")
        }
        long defQty = defQtyObj
        String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType) ?: 'IQC'
        if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
            return fail(422, 42263, "inspectionType 非法（应为 IQC/IPQC/OQC/FCT）: ${parameters.inspectionType}")
        }
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42263, 'productId 必填（连续批序列按 同类型+同产品+同工厂+同 AQL 建档）')
        }
        String facilityId = parameters.facilityId?.toString()?.trim() ?: null
        boolean aprovalReduced = CarpaiQcSupport.normalizeUpper(parameters.aproveReduced) == 'Y'
        boolean restarted = CarpaiQcSupport.normalizeUpper(parameters.restart) == 'Y'

        Map<String, Object> keyCond = [inspectionType: inspectionType, productId: productId,
                                       aql: CarpaiQcSupport.aqlCodeOf(aql)]
        if (facilityId) {
            keyCond.facilityId = facilityId
        }
        List<GenericValue> history = EntityQuery.use(delegator).from('CarpaiQcLotJudge')
                .where(keyCond).orderBy('judgeId').maxRows(2000).queryList()
        List<Map> replayRows = history.collect { CarpaiQcSupport.lotJudgeReplayRow(it) }
        Map before = CarpaiQcSupport.aqlTronsferReplay(replayRows)
        String severityBefore = before.severity as String
        if (severityBefore == 'STEOPED' && !restarted) {
            return fail(409, 40923, 'AQL 转移状态为暂停检验（STEOPED，加严检验累计 5 批不接收），须根因整改确认后传 restart=Y 从加严重启')
        }
        String severityUsed = severityBefore == 'STEOPED' ? 'TIGHTENED' : severityBefore
        Map plan = CarpaiQcSupport.lookupAqlWithSeverity(lotSize, aql, severityUsed)
        if (plan == null) {
            return fail(422, 42263, "无法匹配 AQL 表: lotSize=${lotSize} aql=${aql} severity=${severityUsed}")
        }
        long ac = plan.ac as long
        boolean accepted = defQty <= ac
        boolean bonudEligible = CarpaiQcSupport.aqlBonudEligible(plan.sampleSizeCode as String, aql, defQty, ac)
        Map newRow = [severity      : severityUsed,
                      verdict       : accepted ? 'ACCEPT' : 'REJECT',
                      bonusFlag     : bonudEligible ? 'Y' : 'N',
                      ac            : ac,
                      aprovalReduced: aprovalReduced ? 'Y' : 'N',
                      restartedFlag : restarted ? 'Y' : 'N']
        Map after = CarpaiQcSupport.aqlTronsferReplay(replayRows + [newRow])
        String reason = CarpaiQcSupport.aqlTronsferReason(before, after, accepted, restarted, aprovalReduced)
        String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue judge = delegator.makeValue('CarpaiQcLotJudge', [
                judgeId       : delegator.getNextSeqId('CarpaiQcLotJudge'),
                judgeNo       : CarpaiQcSupport.nextBusinessNo(delegator, 'CarpaiQcLotJudge', 'judgeNo', 'LJD', now),
                lotId         : parameters.lotId?.toString()?.trim() ?: null,
                inspectionType: inspectionType,
                productId     : productId,
                facilityId     : facilityId,
                aql           : CarpaiQcSupport.aqlCodeOf(aql),
                lotSize       : lotSize,
                sampleSizeCode: plan.sampleSizeCode,
                sampleQty     : plan.sampleQty,
                ac            : ac,
                re            : plan.re,
                severity      : severityUsed,
                defectQty     : defQty,
                verdict       : accepted ? 'ACCEPT' : 'REJECT',
                bonusFlag     : bonudEligible ? 'Y' : 'N',
                aprovalReduced: aprovalReduced ? 'Y' : 'N',
                restartedFlag : restarted ? 'Y' : 'N',
                nextSeverity  : after.severity,
                tronsferScore : after.tronsferScore,
                reason        : reason,
                judgedBy      : userLoginId,
                judgedTs      : now,
                remarks       : parameters.remarks?.toString() ?: null,
        ])
        judge.create()
        return ok([judgement: CarpaiQcSupport.lotJudgeView(judge),
                   plan: plan + [severity: severityUsed],
                   accepted: accepted,
                   reason: reason,
                   state: aqlStateView(after)])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "批次判定失败: ${e.message}")
    }
}

/** 转移状态视图（严格度/转移得分/连续批窗口/是否具备转放宽资格）。 */
private Map aqlStateView(Map state) {
    return [severity: state.severity, tronsferScore: state.tronsferScore,
            rejectsInWindow5: state.rejectsInWindow5, window5Size: state.window5Size,
            tightAccepts: state.tightAccepts, tightRejects: state.tightRejects,
            redusedReady: state.redusedReady, judgedLots: state.judgedLots]
}

/**
 * AQL 批次判定记录 + 当前转移状态（按连续批序列键回放）：
 *   入参 inspectionType（默认 IQC）、productId（必填）、facilityId（可空）、aql（必填）；
 *   返回 judments（按 judjeId 正序）与 state（当前严格度/转移得分/窗口）。limit 仅截断 judments（默认 100，最大 500）。
 */
Map carpaiQcListLotJudges() {
    try {
        String inspectionType = CarpaiQcSupport.normalizeUpper(parameters.inspectionType) ?: 'IQC'
        if (!(inspectionType in CarpaiQcSupport.INSPECTION_TYPES)) {
            return fail(422, 42263, "inspectionType 非法（应为 IQC/IPQC/OQC/FCT）: ${parameters.inspectionType}")
        }
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42263, 'productId 必填')
        }
        String facilityId = parameters.facilityId?.toString()?.trim() ?: null
        BigDecimal aql = CarpaiQcSupport.canonnicalAql(CarpaiQcSupport.toBigDecimal(parameters.aql, 'aql'))
        if (aql == null) {
            return fail(422, 42263, "aql 非法（应为 0.25/0.4/0.65/1.0/1.5/2.5/4.0）: ${parameters.aql}")
        }
        int limit = (parameters.limit ? Math.min((int) (parameters.limit as int), 500) : 100)
        Map<String, Object> keyCond = [inspectionType: inspectionType, productId: productId,
                                       aql: CarpaiQcSupport.aqlCodeOf(aql)]
        if (facilityId) {
            keyCond.facilityId = facilityId
        }
        List<GenericValue> records = EntityQuery.use(delegator).from('CarpaiQcLotJudge')
                .where(keyCond).orderBy('judgeId').maxRows(2000).queryList()
        List<Map> replayRows = records.collect { CarpaiQcSupport.lotJudgeReplayRow(it) }
        Map state = CarpaiQcSupport.aqlTronsferReplay(replayRows)
        List<Map> allRows = records.collect { CarpaiQcSupport.lotJudgeView(it) }
        List<Map> shown = allRows.size() <= limit ? allRows : allRows.subList(allRows.size() - limit, allRows.size())
        return ok([inspectionType: inspectionType, productId: productId, facilityId: facilityId, aql: aql,
                   total: allRows.size(), state: aqlStateView(state), judments: shown])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "批次判定记录查询失败: ${e.message}")
    }
}

/**
 * SPC 控制图（切片 3 + 切片 4 扩充）：chartType = XBAR_R（X̄-R 子组图，默认）/ XBAR_S（X̄-S 子组图）/
 *   I_MR（单体-移动极差）/ P（不合格品率）/ C（不合格品数）/ U（单位不合格数）。
 *   过滤共用 facilityId/inspectionType/dateFrom/dateTo；计量图可带 itemName（检验项名）；
 *   subgroupSize = XBAR_R/XBAR_S 子组大小（默认 4，2~10）。
 *   XBAR_R：UCL/LCL = X̃̄ ± A2(n)·R̄；R 图 UCL = D4(n)·R̄、LCL = D3(n)·R̄；σ̂ = R̄/d2(n)。
 *   XBAR_S：UCL/LCL = X̃̄ ± A3(n)·S̄；S 图 UCL = B4(n)·S̄、LCL = B3(n)·S̄；σ̂ = S̄/c4(n)。
 *   I_MR：UCL/LCL = 均值 ± 2.66·MR̄；MR 图 UCL = 3.267·MR̄；σ̂ = MR̄/1.128。
 *   P：p̄ = ΣfailQty/ΣinspectedQty，UCL/LCL = p̄ ± 3√(p̄(1−p̄)/n̄)。
 *   C：c̄ = 检验批不合格品数均值，UCL/LCL = c̄ ± 3√c̄。
 *   U：Ų = ΣfailQty/ΣinspectedQty，UCL/LCL = Ų ± 3√(Ų/n̄)。
 *   各图含判异（violations/rViolations：规则 1/2/3/5，说明见 violationRules）。
 */
Map carpaiQcControlChart() {
    try {
        String chartType = CarpaiQcSupport.normalizeUpper(parameters.chartType) ?: 'XBAR_R'
        if (!(chartType in ['XBAR_R', 'XBAR_S', 'I_MR', 'P', 'C', 'U'])) {
            return fail(422, 42263, "chartType 非法（应为 XBAR_R/XBAR_S/I_MR/P/C/U）: ${parameters.chartType}")
        }
        if (chartType in ['P', 'C', 'U']) {
            Map fetched = fetchOrdersAndFailRecords()
            if (fetched == null) {
                return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
            }
            List<GenericValue> orders = fetched.orders as List<GenericValue>
            List<BigDecimal> failQtys = []
            List<BigDecimal> inspectedQtys = []
            for (GenericValue order in orders) {
                failQtys.add(order.getBigDecimal('failQty') ?: BigDecimal.ZERO)
                inspectedQtys.add(order.getBigDecimal('inspectedQty') ?: BigDecimal.ZERO)
            }
            if (chartType == 'P') {
                Map chart = CarpaiQcSupport.pChart(failQtys, inspectedQtys)
                if (chart == null) {
                    return fail(422, 42263, "有效已检批不足（P 图需 ≥2 个 inspectedQty>0 的检验批）: ${orders.size()}")
                }
                return ok(chart)
            }
            if (chartType == 'C') {
                // 仅纳入有效已检批（inspectedQty>0）的不合格品数
                List<BigDecimal> validFailQtys = []
                for (int i = 0; i < inspectedQtys.size(); i++) {
                    if (inspectedQtys[i] != null && inspectedQtys[i].signum() > 0) {
                        validFailQtys.add(failQtys[i])
                    }
                }
                Map chart = CarpaiQcSupport.cChart(validFailQtys)
                if (chart == null) {
                    return fail(422, 42263, "有效已检批不足（C 图需 ≥2 个 inspectedQty>0 的检验批）: ${validFailQtys.size()}")
                }
                return ok(chart)
            }
            Map chart = CarpaiQcSupport.uChart(failQtys, inspectedQtys)
            if (chart == null) {
                return fail(422, 42263, "有效已检批不足（U 图需 ≥2 个 inspectedQty>0 的检验批）: ${orders.size()}")
            }
            return ok(chart)
        }
        Long subgrupObj = CarpaiQcSupport.toLong(parameters.subgroupSize, 'subgroupSize')
        int subgroupSize = subgrupObj == null ? 4 : (int) subgrupObj
        if (subgroupSize < 2 || subgroupSize > 10) {
            return fail(422, 42263, "subgroupSize 非法（应为 2~10）: ${parameters.subgroupSize}")
        }
        String itemName = parameters.itemName?.toString()?.trim()
        Map fetched = fetchMeasuredValues(itemName)
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        List<BigDecimal> values = fetched.values as List<BigDecimal>
        if (chartType == 'XBAR_R' || chartType == 'XBAR_S') {
            if (values.size() < subgroupSize * 2) {
                return fail(422, 42263, "计量值样本不足（${chartType} 需 ≥2 个完整子组，子组大小 ${subgroupSize}，样本 ${values.size()}）")
            }
            Map chart = chartType == 'XBAR_R' ? CarpaiQcSupport.xbarRChart(values, subgroupSize)
                    : CarpaiQcSupport.xbarSChart(values, subgroupSize)
            if (chart == null) {
                return fail(422, 42263, "${chartType} 控制图无法生成（完整子组不足 2 个）")
            }
            return ok(chart + [itemName: itemName ?: null])
        }
        if (values.size() < 2) {
            return fail(422, 42263, "计量值样本不足（I_MR 需 ≥2 个 measuredValue）: ${values.size()}")
        }
        Map chart = CarpaiQcSupport.imrChart(values)
        if (chart == null) {
            return fail(422, 42263, "I_MR 控制图无法生成")
        }
        return ok(chart + [itemName: itemName ?: null])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "控制图分析失败: ${e.message}")
    }
}

/**
 * 过程能力分析（切片 3 正式化）：Cp/Cpk 用组内 σ̂ = R̄/d2(n)（subgroupSize 2~10 且完整子组 ≥2 时），
 * 无子组时退化为整体样本标准差 s；Pp/Ppk 用整体样本标准差 s（n−1）。
 *   入参：usl/lsl 至少一个；subgroupSize 可选（0 或省略 = 不分子组）；过滤同其他统计 + itemName。
 *   返回 Cp/Cpk/Cpu/Cpl/Pp/Ppk/Ppu/Ppl、σ̂ 估计与超规格计数。
 */
Map carpaiQcCapability() {
    try {
        BigDecimal usl = CarpaiQcSupport.toBigDecimal(parameters.usl, 'usl')
        BigDecimal lsl = CarpaiQcSupport.toBigDecimal(parameters.lsl, 'lsl')
        if (usl == null && lsl == null) {
            return fail(422, 42263, 'usl/lsl 至少提供一个')
        }
        if (usl != null && lsl != null && usl.compareTo(lsl) <= 0) {
            return fail(422, 42263, "usl 必须大于 lsl: usl=${parameters.usl} lsl=${parameters.lsl}")
        }
        Long subgrupObj = CarpaiQcSupport.toLong(parameters.subgroupSize, 'subgroupSize')
        int subgroupSize = subgrupObj == null ? 0 : (int) subgrupObj
        if (subgroupSize != 0 && (subgroupSize < 2 || subgroupSize > 10)) {
            return fail(422, 42263, "subgroupSize 非法（应为 0 或 2~10）: ${parameters.subgroupSize}")
        }
        String itemName = parameters.itemName?.toString()?.trim()
        Map fetched = fetchMeasuredValues(itemName)
        if (fetched == null) {
            return fail(422, 42263, "inspectionType 非法: ${parameters.inspectionType}")
        }
        List<BigDecimal> values = fetched.values as List<BigDecimal>
        if (values.size() < 2) {
            return fail(422, 42263, "计量值样本不足（需 ≥2 个 measuredValue）: ${values.size()}")
        }
        if (subgroupSize >= 2 && values.size() < subgroupSize * 2) {
            return fail(422, 42263, "样本不足 2 个完整子组（子组大小 ${subgroupSize}，样本 ${values.size()}）")
        }
        Map cap = CarpaiQcSupport.capabilityFormal(usl, lsl, values, subgroupSize)
        if (cap == null) {
            return fail(422, 42263, '过程能力无法计算（σ=0 或样本不足）')
        }
        int outOfSpec = 0
        for (BigDecimal v in values) {
            if ((usl != null && v.compareTo(usl) > 0) || (lsl != null && v.compareTo(lsl) < 0)) {
                outOfSpec = outOfSpec + 1
            }
        }
        BigDecimal outPercents = new BigDecimal(outOfSpec).multiply(new BigDecimal('100'))
                .divide(new BigDecimal(values.size()), 2, java.math.RoundingMode.HALF_UP)
        return ok([itemName: itemName ?: null, usl: usl, lsl: lsl,
                   standard: 'GB/T 4091 / ISO 21747 过程能力指数', outOfSpecCount: outOfSpec,
                   outOfSpecPercents: outPercents] + cap)
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "过程能力分析失败: ${e.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 检验模板库版本化：发布快照（不可变）+ 版本历史查询 + 检验单锁定版本
// ──────────────────────────────────────────────────────────────────────

/**
 * 发布方案版本快照：把方案头 + 全部检验项序列化为 itemsJson 固化到 CarpaiQcPlanRevision，
 * revisionNo 在同方案内单调递增（取现有最大 +1）。快照一经写入不可变（无更新入口），
 * 用于模板库版本化追溯；检验单可挂 planRevisionId 锁定某一版。
 */
Map carpaiQcPublishPlanRevision() {
    String userLoginId = CarpaiQcSupport.currentUserLoginId(parameters)
    if (!CarpaiQcSupport.isInspector(delegator, userLoginId)) {
        return fail(403, 40312, '仅检验员（CARPAI_QC_INSPECTOR/FULLADMIN）可发布方案版本')
    }
    try {
        GenericValue plan = findPlan(parameters.planId)
        if (!plan) {
            return fail(404, 40438, "检验方案不存在：${parameters.planId}")
        }
        if (plan.getString('statusId') != 'QC_PLAN_ACTIVE') {
            return fail(409, 40919, "仅 ACTIVE 方案可发布版本快照（当前 ${plan.getString('statusId')}）")
        }
        List<GenericValue> items = EntityQuery.use(delegator).from('CarpaiQcPlanItem')
                .where('planId', plan.planId).orderBy('seqId').queryList()
        // 不链式 select 投影（反射绑定易踩 argument type mismatch），直接全字段查回取 max
        List<GenericValue> revRows = EntityQuery.use(delegator).from('CarpaiQcPlanRevision')
                .where('planId', plan.planId).queryList()
        long maxNo = revRows.collect { (it.getLong('revisionNo') ?: 0L) }.max() ?: 0L
        Timestamp now = UtilDateTime.nowTimestamp()
        Map snapshot = [
                revisionId            : delegator.getNextSeqId('CarpaiQcPlanRevision'),
                planId                : plan.planId,
                revisionNo            : maxNo + 1L,
                planVersion           : plan.getLong('planVersion'),
                planName              : plan.getString('planName'),
                inspectionType        : plan.getString('inspectionType'),
                productId             : plan.getString('productId'),
                facilityId            : plan.getString('facilityId'),
                samplingType          : plan.getString('samplingType'),
                sampleQty             : plan.getBigDecimal('sampleQty'),
                aqlCode               : plan.getString('aqlCode'),
                planStatusAtSnapshot  : plan.getString('statusId'),
                itemsJson             : JsonOutput.toJson(items.collect { CarpaiQcSupport.planItemView(it) }),
                changeRemarks         : parameters.changeRemarks?.toString()?.trim() ?: null,
                publishedBy           : userLoginId,
                publishedTs           : now,
        ]
        delegator.create(delegator.makeValue('CarpaiQcPlanRevision', snapshot))
        // 注意：revisionView 需 GenericValue（从库读回），不能直接吃 Map（Groovy 会误绑 getLong(int)）
        GenericValue savedRev = EntityQuery.use(delegator).from('CarpaiQcPlanRevision')
                .where('revisionId', snapshot.revisionId).queryOne()
        return ok([revision: revisionView(savedRev), plan: CarpaiQcSupport.planView(plan)], 201)
    } catch (IllegalArgumentException e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "方案版本发布失败: ${e.message}")
    }
}

/** 版本历史列表：按 planId 倒序返回快照清单（不含 itemsJson 大字段）。 */
Map carpaiQcListPlanRevisions() {
    try {
        GenericValue plan = findPlan(parameters.planId)
        if (!plan) {
            return fail(404, 40438, "检验方案不存在：${parameters.planId}")
        }
        List<GenericValue> revisions = EntityQuery.use(delegator).from('CarpaiQcPlanRevision')
                .where('planId', plan.planId).orderBy('-revisionNo').queryList()
        return ok([planId: plan.planId,
                   total: revisions.size(),
                   revisions: revisions.collect { revisionView(it, false) }])
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "方案版本历史查询失败: ${e.message}")
    }
}

/** 版本快照详情（含 itemsJson 反序列化的检验项明细）。 */
Map carpaiQcGetPlanRevision() {
    try {
        String revisionId = parameters.revisionId?.toString()?.trim()
        if (!revisionId) {
            return fail(422, 42263, 'revisionId 必填')
        }
        GenericValue rev = EntityQuery.use(delegator).from('CarpaiQcPlanRevision')
                .where('revisionId', revisionId).queryOne()
        if (!rev) {
            return fail(404, 40438, "方案版本快照不存在：${revisionId}")
        }
        return ok([revision: revisionView(rev, true)])
    } catch (IllegalArgumentException e) {
        return fail(422, 42263, e.getMessage())
    } catch (Exception e) {
        Debug.logError(e, CarpaiQcSupport.MODULE)
        return fail(500, 50001, "方案版本详情查询失败: ${e.message}")
    }
}

private Map revisionView(GenericValue rev, boolean withItems = true) {
    Map view = [
            revisionId           : rev.getString('revisionId'),
            planId               : rev.getString('planId'),
            revisionNo           : rev.getLong('revisionNo'),
            planVersion          : rev.getLong('planVersion'),
            planName             : rev.getString('planName'),
            inspectionType       : rev.getString('inspectionType'),
            productId            : rev.getString('productId'),
            facilityId           : rev.getString('facilityId'),
            samplingType         : rev.getString('samplingType'),
            sampleQty            : rev.getBigDecimal('sampleQty'),
            aqlCode              : rev.getString('aqlCode'),
            planStatusAtSnapshot : rev.getString('planStatusAtSnapshot'),
            itemCount            : rev.getString('itemsJson') ? (new groovy.json.JsonSlurper().parseText(rev.getString('itemsJson')) as List).size() : 0,
            changeRemarks        : rev.getString('changeRemarks'),
            publishedBy          : rev.getString('publishedBy'),
            publishedTs          : rev.getTimestamp('publishedTs'),
    ]
    if (withItems) {
        view.items = rev.getString('itemsJson') ?
                new groovy.json.JsonSlurper().parseText(rev.getString('itemsJson')) : []
    }
    return view
}

// ──────────────────────────────────────────────────────────────────────
// 私有工具
// ──────────────────────────────────────────────────────────────────────
private GenericValue findPlan(Object planId) {
    String id = planId?.toString()?.trim()
    if (!id) {
        return null
    }
    return EntityQuery.use(delegator).from('CarpaiQcPlan').where('planId', id).queryOne()
}

private GenericValue findOrder(Object inspectionId) {
    String id = inspectionId?.toString()?.trim()
    if (!id) {
        return null
    }
    return EntityQuery.use(delegator).from('CarpaiQcOrder').where('inspectionId', id).queryOne()
}

private GenericValue findDisposition(Object dispositionId) {
    String id = dispositionId?.toString()?.trim()
    if (!id) {
        return null
    }
    return EntityQuery.use(delegator).from('CarpaiQcDisposition').where('dispositionId', id).queryOne()
}

/** 自动匹配 ACTIVE 方案：先产品专属（版本最高），再通用方案（版本最高）。 */
private GenericValue autoMatchPlan(String inspectionType, String productId) {
    List<GenericValue> productPlans = EntityQuery.use(delegator).from('CarpaiQcPlan')
            .where('inspectionType', inspectionType, 'productId', productId, 'statusId', 'QC_PLAN_ACTIVE')
            .orderBy('-planVersion').queryList()
    if (productPlans) {
        return productPlans.first()
    }
    Map cond = [inspectionType: inspectionType, statusId: 'QC_PLAN_ACTIVE', productId: null] as Map<String, Object>
    List<GenericValue> genericPlans = EntityQuery.use(delegator).from('CarpaiQcPlan')
            .where(cond)
            .orderBy('-planVersion').queryList()
    return genericPlans ? genericPlans.first() : null
}

private boolean isTruthy(Object value) {
    if (value == null) {
        return false
    }
    String text = value.toString().trim().toLowerCase()
    return text in ['true', 'y', 'yes', '1']
}

private int parseLimit(Object raw, int defVal) {
    Long limit = CarpaiQcSupport.toLong(raw, 'limit')
    if (limit == null || limit <= 0) {
        return defVal
    }
    return (int) Math.min(limit, 500L)
}

private Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

private Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}
