package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.util.EntityQuery

import java.sql.Timestamp

/**
 * 检验单业务事件自动建单 ECA 触发器（与 D3 成本回填 carpaiRecordPurchaseReceiptCost 同构）：
 * 1) 采购收货提交（receiveInventoryProduct commit）→ IQC 检验单（sourceType=PURCHASE_RECEIPT）；
 * 2) 发货确认（shipOrder commit）→ OQC 检验单（sourceType=SALES_SHIPMENT，按 shipment 聚合）。
 * 触发纪律：
 * - 幂等：同 sourceRefId 已存在检验单（任意状态）则跳过，ECA commit 重复触发不重复建单；
 * - 无方案静默跳过：产品无 ACTIVE 检验方案（含类型级通用方案）时不建单，仅 Debug 日志；
 * - 全检跳过：自动匹配到全检方案（sampleQty>=sourceQty）时跳过建单（全检无抽样价值，避免看板噪音）；
 * - 失败静默：内部 catch-all + ECA run-on-error=false 双保险，自动建单失败绝不清算收货/发货主事务；
 * - auth=false：ECA 系统触发无登录上下文，建单人落 'system-eca'。
 */
Map carpaiQcAutoCreateOnReceipt() {
    try {
        Map context = parameters
        GenericValue receipt = resolveReceipt(context)
        if (receipt == null) {
            return skip('未找到采购收货 ShipmentReceipt，跳过自动建单')
        }
        String productId = receipt.getString('productId') ?: text(context.productId)
        // ShipmentReceipt 无 facilityId 字段；facilityId 仅从上下文取（收货事务通常携带）
        String facilityId = text(context.facilityId)
        if (!productId) {
            return skip('收货记录缺少 productId，跳过自动建单')
        }
        // ShipmentReceipt 实收口径 = quantityAccepted（无 quantityReceived 字段）
        BigDecimal qty = receipt.getBigDecimal('quantityAccepted')
        if (qty == null || qty <= BigDecimal.ZERO) {
            return skip("收货数量非正（${qty}），跳过自动建单")
        }
        return createAutoOrder('IQC', 'PURCHASE_RECEIPT', receipt.getString('receiptId'),
                productId, facilityId, qty)
    } catch (Exception e) {
        Debug.logWarning("IQC 自动建单异常（已忽略，不影响收货）: ${e.message}", CarpaiQcSupport.MODULE)
        return skip("异常忽略: ${e.message}")
    }
}

Map carpaiQcAutoCreateOnShipment() {
    try {
        Map context = parameters
        String shipmentId = text(context.shipmentId)
        if (!shipmentId) {
            return skip('发货上下文缺少 shipmentId，跳过自动建单')
        }
        List<GenericValue> shipItems = EntityQuery.use(delegator)
                .from('ShipmentItem').where('shipmentId', shipmentId).queryList()
        if (!shipItems) {
            return skip("shipment ${shipmentId} 无 ShipmentItem 行，跳过自动建单")
        }
        // 同 shipment 多行聚合为一张 OQC 单（逐行建单会重复）；产品取首个有值行
        // ShipmentItem 仅 shipmentId/shipmentItemSeqId/productId/quantity 等业务字段，facilityId 只从上下文取
        BigDecimal totalQty = BigDecimal.ZERO
        String productId = null
        String facilityId = text(context.facilityId)
        for (GenericValue item : shipItems) {
            totalQty += (item.getBigDecimal('quantity') ?: BigDecimal.ZERO)
            if (productId == null) {
                productId = item.getString('productId')
            }
        }
        if (!productId || totalQty <= BigDecimal.ZERO) {
            return skip("shipment ${shipmentId} 缺 productId 或非正数量，跳过自动建单")
        }
        return createAutoOrder('OQC', 'SALES_SHIPMENT', "SHIP-${shipmentId}",
                productId, facilityId, totalQty)
    } catch (Exception e) {
        Debug.logWarning("OQC 自动建单异常（已忽略，不影响发货）: ${e.message}", CarpaiQcSupport.MODULE)
        return skip("异常忽略: ${e.message}")
    }
}

// ── 私有实现 ──

private Map createAutoOrder(String inspectionType, String sourceType, String sourceRefId,
                                   String productId, String facilityId, BigDecimal sourceQty) {
    // 幂等：同来源引用已有检验单（任意状态）则跳过
    List<EntityCondition> conditions = [EntityCondition.makeCondition('sourceType', sourceType)]
    if (sourceRefId) {
        conditions.add(EntityCondition.makeCondition('sourceRefId', sourceRefId))
    }
    List<GenericValue> existing = EntityQuery.use(delegator).from('CarpaiQcOrder')
            .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition(conditions)).queryList()
    if (existing) {
        return skip("已存在 ${sourceType} 检验单（${existing.first().getString('inspectionNo')}），幂等跳过")
    }

    // 方案匹配：产品级 ACTIVE 方案优先，其次类型级通用方案；无方案/全检跳过
    GenericValue plan = matchActivePlan(inspectionType, productId)
    if (plan == null) {
        return skip("${inspectionType} 无 ACTIVE 方案（产品 ${productId}），静默跳过")
    }
    BigDecimal sampleQty = CarpaiQcSupport.computeSampleQty(
            plan.getString('samplingType'), plan.getBigDecimal('sampleQty'), sourceQty)
    if (sampleQty >= sourceQty) {
        return skip("${inspectionType} 方案 ${plan.getString('planId')} 为全检，跳过自动建单（避免看板噪音）")
    }

    Timestamp now = UtilDateTime.nowTimestamp()
    String inspectionNo = CarpaiQcSupport.nextBusinessNo(delegator, 'CarpaiQcOrder', 'inspectionNo', inspectionType, now)
    GenericValue order = delegator.makeValue('CarpaiQcOrder', [
            inspectionId  : delegator.getNextSeqId('CarpaiQcOrder'),
            inspectionNo  : inspectionNo,
            inspectionType: inspectionType,
            sourceType    : sourceType,
            sourceRefId   : sourceRefId,
            productId     : productId,
            planId        : plan.getString('planId'),
            planVersion   : plan.getLong('planVersion'),
            sourceQty     : sourceQty,
            sampleQty     : sampleQty,
            inspectedQty  : BigDecimal.ZERO,
            passQty       : BigDecimal.ZERO,
            failQty       : BigDecimal.ZERO,
            statusId      : 'QC_CREATED',
            facilityId    : facilityId,
            remarks       : "自动建单：${sourceType} ${sourceRefId}",
            createdByUserLogin: 'system-eca',
            createdDate   : now,
    ])
    order.create()
    Map result = [autoCreated: true, inspectionId: order.getString('inspectionId'),
                  inspectionNo: inspectionNo, inspectionType: inspectionType,
                  planId: plan.getString('planId'),
                  sampleQty: sampleQty, sourceQty: sourceQty, sourceRefId: sourceRefId]
    Debug.logInfo("自动建单成功: ${inspectionType} ${inspectionNo}（${sourceType} ${sourceRefId}）", CarpaiQcSupport.MODULE)
    return ok(result)
}

private GenericValue matchActivePlan(String inspectionType, String productId) {
    List<GenericValue> productPlans = EntityQuery.use(delegator).from('CarpaiQcPlan')
            .where('inspectionType', inspectionType, 'productId', productId, 'statusId', 'QC_PLAN_ACTIVE')
            .orderBy('-planVersion').queryList()
    if (productPlans) {
        return productPlans.first()
    }
    Map cond = [inspectionType: inspectionType, statusId: 'QC_PLAN_ACTIVE', productId: null] as Map<String, Object>
    List<GenericValue> genericPlans = EntityQuery.use(delegator).from('CarpaiQcPlan')
            .where(cond).orderBy('-planVersion').queryList()
    return genericPlans ? genericPlans.first() : null
}

private GenericValue resolveReceipt(Map context) {
    String receiptId = text(context.receiptId)
    if (receiptId) {
        return EntityQuery.use(delegator).from('ShipmentReceipt').where('receiptId', receiptId).queryOne()
    }
    Map<String, Object> criteria = [:]
    for (String field in ['inventoryItemId', 'orderId', 'orderItemSeqId', 'productId', 'facilityId', 'shipmentId']) {
        String value = text(context[field])
        if (value) {
            criteria[field] = value
        }
    }
    if (criteria.isEmpty()) {
        return null
    }
    List<GenericValue> rows = EntityQuery.use(delegator).from('ShipmentReceipt').where(criteria).queryList()
    return rows ? rows.first() : null
}

private Map skip(String reason) {
    return ok([autoCreated: false, reason: reason])
}

/** 信封口径与 QC 服务一致：成功=statusCode 风格 data（无 code 字段）；此处 ECA 内部服务仅用 data 形态。 */
private Map ok(Map data) {
    Map result = new LinkedHashMap()
    result.put('data', data)
    result.put('httpResponseStatus', 200)
    return result
}

private static String text(Object raw) {
    String value = raw?.toString()?.trim()
    return value ?: null
}