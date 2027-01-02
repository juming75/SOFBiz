package org.apache.carpai.bridge

import groovy.json.JsonOutput
import java.math.RoundingMode
import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * 采购收货 -> CarpaiProductCost/CarpaiCostSnapshot 自动回填（D3）。
 *
 * 边界：
 * - 仅采购订单收货进入成本回填；销售退货、生产入库、盘点调整由 ECA 上下文/订单类型识别并跳过；
 * - 经销商可售仓（GW/FG/BATCH/OVERSEAS/GOODS）按移动加权平均更新 CarpaiProductCost.basePrice；
 * - 工厂原料/半成品仓（RAW/WIP）只写采购成本快照与台账，不覆盖成品成本；
 * - ShipmentReceipt.receiptId 是幂等锚点；ECA 重复提交或人工重试不得重复累加。
 */
Map carpaiRecordPurchaseReceiptCost() {
    try {
        Map context = parameters
        GenericValue receipt = resolveReceipt(context)
        if (receipt == null) {
            return fail(422, 42256, '未找到采购收货 ShipmentReceipt；请传 receiptId，或确认收货事务已提交')
        }

        GenericValue existing = EntityQuery.use(delegator).from('CarpaiPurchaseCostBackfill')
                .where('receiptId', receipt.getString('receiptId')).queryOne()
        if (existing != null && existing.getString('statusId') == 'PROCESSED') {
            Map replay = backfillView(existing)
            replay.idempotentReplay = true
            return ok(replay)
        }

        String productId = receipt.getString('productId') ?: text(context.productId)
        // facilityId 来自 ECA 上下文或 receipt.inventoryItemId → InventoryItem.facilityId
        GenericValue receiptInventoryItem = inventoryItemFor(receipt, context)
        String facilityId = text(context.facilityId) ?:
                receiptInventoryItem?.getString('facilityId')
        String orderId = receipt.getString('orderId') ?: text(context.orderId)
        String orderItemSeqId = receipt.getString('orderItemSeqId') ?: text(context.orderItemSeqId)
        String inventoryItemId = receipt.getString('inventoryItemId') ?: text(context.inventoryItemId)
        if (!productId || !facilityId) {
            return markFailed(existing, receipt, productId, facilityId, null, null,
                    '收货记录缺少 productId/facilityId', context)
        }

        GenericValue product = EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()
        if (product == null) {
            return markFailed(existing, receipt, productId, facilityId, orderId, orderItemSeqId,
                    "商品不存在: ${productId}", context)
        }
        GenericValue facility = EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()
        if (facility == null) {
            return markFailed(existing, receipt, productId, facilityId, orderId, orderItemSeqId,
                    "仓库不存在: ${facilityId}", context)
        }

        GenericValue orderHeader = orderId ?
                EntityQuery.use(delegator).from('OrderHeader').where('orderId', orderId).queryOne() : null
        if (orderHeader == null || orderHeader.getString('orderTypeId') != 'PURCHASE_ORDER') {
            Map skipped = upsertBackfill(existing, receipt, [
                    productId: productId,
                    facilityId: facilityId,
                    orderId: orderId,
                    orderItemSeqId: orderItemSeqId,
                    inventoryItemId: inventoryItemId,
                    quantity: receipt.getBigDecimal('quantityAccepted'),
                    unitCost: null,
                    totalCost: null,
                    currencyUomId: resolveCurrency(orderHeader, context),
                    costDomain: 'SKIPPED',
                    costMethod: 'NONE',
                    statusId: 'SKIPPED',
                    message: orderHeader == null ? '非订单收货，跳过采购成本回填' :
                            "订单类型 ${orderHeader.getString('orderTypeId')} 非 PURCHASE_ORDER，跳过",
            ], context)
            return ok(skipped)
        }

        BigDecimal quantity = receipt.getBigDecimal('quantityAccepted') ?: decimalOrNull(context.quantityAccepted)
        GenericValue inventoryItem = receiptInventoryItem ?: (inventoryItemId ?
                EntityQuery.use(delegator).from('InventoryItem').where('inventoryItemId', inventoryItemId).queryOne() : null)
        BigDecimal unitCost = inventoryItem?.getBigDecimal('unitCost') ?:
                decimalOrNull(context.unitCost) ?: decimalOrNull(context.orderCurrencyUnitPrice)
        if (quantity == null || quantity.signum() <= 0 || unitCost == null || unitCost.signum() < 0) {
            return markFailed(existing, receipt, productId, facilityId, orderId, orderItemSeqId,
                    "收货数量或单位成本无效: quantity=${quantity}, unitCost=${unitCost}", context)
        }
        unitCost = scale(unitCost)
        BigDecimal totalCost = scale(quantity * unitCost)
        String currencyUomId = resolveCurrency(orderHeader, context)
        String facilityRole = resolveFacilityRole(productId, facilityId)
        boolean materialOnly = facilityRole in ['RAW', 'WIP'] ||
                facilityId.endsWith('_RM') || facilityId.endsWith('_WIP') || facilityId == 'CARPAI_FAC_STL_02'
        String costDomain = materialOnly ? 'MATERIAL_ONLY' : 'RESALE'

        GenericValue previousSnapshot = EntityQuery.use(delegator).from('CarpaiCostSnapshot')
                .where('productId', productId, 'costDomain', 'PURCHASE')
                .orderBy('-createdDate', '-snapshotId').queryFirst()
        BigDecimal cumulativeQuantity = (previousSnapshot?.getBigDecimal('cumulativeQuantity') ?:
                previousSnapshot?.getBigDecimal('quantity') ?: BigDecimal.ZERO).add(quantity)
        BigDecimal cumulativeCost = (previousSnapshot?.getBigDecimal('cumulativeCost') ?:
                previousSnapshot?.getBigDecimal('totalCost') ?: BigDecimal.ZERO).add(totalCost)
        BigDecimal weightedAvg = cumulativeCost.divide(cumulativeQuantity, 2, RoundingMode.HALF_UP)

        String snapshotId = delegator.getNextSeqId('CarpaiCostSnapshot')
        Map detail = [
                receiptId: receipt.getString('receiptId'),
                orderId: orderId,
                orderItemSeqId: orderItemSeqId,
                inventoryItemId: inventoryItemId,
                facilityRole: facilityRole,
                materialOnly: materialOnly,
                nativeAverageCost: queryNativeAverageCost(productId, facilityId),
        ]
        delegator.makeValue('CarpaiCostSnapshot', [
                snapshotId: snapshotId,
                productId: productId,
                facilityId: facilityId,
                costDomain: 'PURCHASE',
                sourceType: 'PURCHASE_RECEIPT',
                sourceId: receipt.getString('receiptId'),
                unitCost: unitCost,
                quantity: quantity,
                totalCost: totalCost,
                currencyUomId: currencyUomId,
                weightedAvgUnitCost: weightedAvg,
                cumulativeQuantity: cumulativeQuantity,
                cumulativeCost: scale(cumulativeCost),
                detailJson: JsonOutput.toJson(detail),
                createdByUserLogin: text(context.userLogin?.getString('userLoginId')) ?: 'system',
                createdDate: UtilDateTime.nowTimestamp(),
        ]).create()

        String costMethod = 'WEIGHTED_AVERAGE'
        if (!materialOnly) {
            Map costResult = dispatcher.runSync('carpaiUpdateProductCost', [
                    productId: productId,
                    currencyUomId: currencyUomId,
                    basePrice: weightedAvg,
                    note: "采购收货 ${receipt.getString('receiptId')} 移动加权平均回填",
                    userLogin: context.userLogin,
            ])
            if (costResult?.get('httpResponseStatus') != 200 && costResult?.get('httpResponseStatus') != 201) {
                throw new IllegalStateException("carpaiUpdateProductCost failed: ${costResult?.get('message')}")
            }
        }

        Map processed = upsertBackfill(existing, receipt, [
                productId: productId,
                facilityId: facilityId,
                orderId: orderId,
                orderItemSeqId: orderItemSeqId,
                inventoryItemId: inventoryItemId,
                quantity: quantity,
                unitCost: unitCost,
                totalCost: totalCost,
                currencyUomId: currencyUomId,
                costDomain: costDomain,
                costMethod: costMethod,
                statusId: 'PROCESSED',
                message: materialOnly ?
                        '原料/半成品采购成本已入快照，不覆盖成品 CarpaiProductCost' :
                        "可售商品成本已按移动加权平均回填，snapshotId=${snapshotId}",
        ], context)
        processed.snapshotId = snapshotId
        processed.weightedAvgUnitCost = weightedAvg
        return ok(processed)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPurchaseCostServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiPurchaseCostServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/** 人工/外部重试入口：仅管理员；PROCESSED 同体重放，FAILED/SKIPPED 重新解析收货。 */
Map carpaiRetryPurchaseCostBackfill() {
    try {
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isCostAdmin(userLoginId)) {
            return fail(403, 40308, '当前账号无采购成本回填重试权限（需 FULLADMIN 或 CARPAI_PRC_APPROVER）')
        }
        String backfillId = text(parameters.backfillId)
        String receiptId = text(parameters.receiptId)
        GenericValue backfill = null
        if (backfillId) {
            backfill = EntityQuery.use(delegator).from('CarpaiPurchaseCostBackfill')
                    .where('backfillId', backfillId).queryOne()
            if (backfill == null) {
                return fail(404, 40431, "采购成本回填台账不存在: ${backfillId}")
            }
            receiptId = receiptId ?: backfill.getString('receiptId')
        }
        if (!receiptId) {
            return fail(422, 42256, '缺少 backfillId 或 receiptId')
        }
        if (backfill != null && backfill.getString('statusId') == 'PROCESSED') {
            Map replay = backfillView(backfill)
            replay.idempotentReplay = true
            return ok(replay)
        }
        Map result = carpaiRecordPurchaseReceiptCost()
        if (result?.data instanceof Map && backfillId) {
            result.data.requestedBackfillId = backfillId
        }
        return result
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPurchaseCostServices')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiListCostSnapshots() {
    try {
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isCostAdmin(userLoginId)) {
            return fail(403, 40308, '成本快照含敏感进货价，仅 FULLADMIN/CARPAI_PRC_APPROVER 可查询')
        }
        EntityQuery snapshotQuery = EntityQuery.use(delegator).from('CarpaiCostSnapshot')
        EntityCondition snapshotCondition = buildSnapshotFilters()
        if (snapshotCondition != null) {
            snapshotQuery.where(snapshotCondition)
        }
        List<GenericValue> rows = snapshotQuery.orderBy('-createdDate', '-snapshotId').queryList()
        Integer limit = intOrNull(parameters.limit) ?: 100
        if (limit > 500) {
            limit = 500
        }
        List<Map> items = rows.take(limit).collect { GenericValue row -> snapshotView(row) }
        return ok([items: items, count: items.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPurchaseCostServices')
        return fail(500, 50001, e.getMessage())
    }
}

private static String resolveCurrency(GenericValue orderHeader, Map context) {
    return orderHeader?.getString('currencyUom') ?: text(context.currencyUomId) ?: 'CNY'
}

private static Map backfillView(GenericValue row) {
    return [
            backfillId: row.getString('backfillId'),
            receiptId: row.getString('receiptId'),
            orderId: row.getString('orderId'),
            orderItemSeqId: row.getString('orderItemSeqId'),
            inventoryItemId: row.getString('inventoryItemId'),
            productId: row.getString('productId'),
            facilityId: row.getString('facilityId'),
            quantity: row.getBigDecimal('quantity'),
            unitCost: row.getBigDecimal('unitCost'),
            totalCost: row.getBigDecimal('totalCost'),
            currencyUomId: row.getString('currencyUomId'),
            costDomain: row.getString('costDomain'),
            costMethod: row.getString('costMethod'),
            statusId: row.getString('statusId'),
            idempotentReplay: row.getString('idempotentReplay') == 'Y',
            message: row.getString('message'),
            createdByUserLogin: row.getString('createdByUserLogin'),
            createdDate: row.getTimestamp('createdDate')?.toString(),
            updatedDate: row.getTimestamp('updatedDate')?.toString(),
    ]
}

private static Map snapshotView(GenericValue row) {
    return [
            snapshotId: row.getString('snapshotId'),
            productId: row.getString('productId'),
            facilityId: row.getString('facilityId'),
            costDomain: row.getString('costDomain'),
            sourceType: row.getString('sourceType'),
            sourceId: row.getString('sourceId'),
            unitCost: row.getBigDecimal('unitCost'),
            quantity: row.getBigDecimal('quantity'),
            totalCost: row.getBigDecimal('totalCost'),
            currencyUomId: row.getString('currencyUomId'),
            weightedAvgUnitCost: row.getBigDecimal('weightedAvgUnitCost'),
            cumulativeQuantity: row.getBigDecimal('cumulativeQuantity'),
            cumulativeCost: row.getBigDecimal('cumulativeCost'),
            detail: row.getString('detailJson'),
            createdByUserLogin: row.getString('createdByUserLogin'),
            createdDate: row.getTimestamp('createdDate')?.toString(),
    ]
}

private static BigDecimal decimalOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    BigDecimal parsed = null
    try {
        parsed = new BigDecimal(value.toString().trim()).setScale(2, RoundingMode.HALF_UP)
    } catch (Exception ignored) {
        parsed = null
    }
    return parsed
}

private static BigDecimal scale(BigDecimal value) {
    return value == null ? null : value.setScale(2, RoundingMode.HALF_UP)
}

private static Integer intOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    Integer parsed = null
    try {
        parsed = Integer.valueOf(value.toString().trim())
    } catch (NumberFormatException ignored) {
        parsed = null
    }
    return parsed
}

private static String text(Object value) {
    String text = value?.toString()?.trim()
    return text ?: null
}

private static Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private static Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}

private GenericValue resolveReceipt(Map context) {
    String receiptId = text(context.receiptId)
    if (receiptId) {
        return EntityQuery.use(delegator).from('ShipmentReceipt').where('receiptId', receiptId).queryOne()
    }
    // ShipmentReceipt 实体没有 facilityId 字段（仓库在 InventoryItem.facilityId 上），
    // 按字段回退查询会抛 IllegalArgumentException，criteria 里只保留实体存在的字段
    Map<String, Object> criteria = [:]
    for (String field in ['inventoryItemId', 'orderId', 'orderItemSeqId', 'productId', 'shipmentId']) {
        String value = text(context[field])
        if (value) {
            criteria[field] = value
        }
    }
    if (criteria.isEmpty()) {
        return null
    }
    return EntityQuery.use(delegator).from('ShipmentReceipt').where(criteria)
            .orderBy('-datetimeReceived', '-receiptId').queryFirst()
}

/** ECA 上下文优先，其次 receipt 自带 inventoryItemId；查不到返回 null（facilityId 缺失走 markFailed 分支） */
private GenericValue inventoryItemFor(GenericValue receipt, Map context) {
    String invId = text(context.inventoryItemId) ?: receipt?.getString('inventoryItemId')
    if (!invId) {
        return null
    }
    return EntityQuery.use(delegator).from('InventoryItem').where('inventoryItemId', invId).queryOne()
}

private Map upsertBackfill(GenericValue existing, GenericValue receipt, Map values, Map context) {
    Timestamp now = UtilDateTime.nowTimestamp()
    GenericValue row = existing ?: delegator.makeValue('CarpaiPurchaseCostBackfill', [
            backfillId: delegator.getNextSeqId('CarpaiPurchaseCostBackfill'),
            receiptId: receipt.getString('receiptId'),
            createdByUserLogin: text(context.userLogin?.getString('userLoginId')) ?: 'system',
            createdDate: now,
    ])
    values.each { String key, Object value -> row.set(key, value) }
    row.set('updatedDate', now)
    if (existing == null) {
        row.create()
    } else {
        row.store()
    }
    return backfillView(row)
}

private Map markFailed(GenericValue existing, GenericValue receipt, String productId, String facilityId,
                       String orderId, String orderItemSeqId, String message, Map context) {
    Map failed = upsertBackfill(existing, receipt, [
            productId: productId,
            facilityId: facilityId,
            orderId: orderId,
            orderItemSeqId: orderItemSeqId,
            inventoryItemId: receipt?.getString('inventoryItemId') ?: text(context.inventoryItemId),
            quantity: receipt?.getBigDecimal('quantityAccepted'),
            unitCost: null,
            totalCost: null,
            currencyUomId: resolveCurrency(null, context),
            costDomain: 'FAILED',
            costMethod: 'NONE',
            statusId: 'FAILED',
            message: message,
    ], context)
    return fail(422, 42256, message + "；backfillId=${failed.backfillId}")
}

private String resolveFacilityRole(String productId, String facilityId) {
    GenericValue mapping = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
            .where('facilityId', facilityId, 'statusId', 'ACTIVE')
            .orderBy('-priority').queryList()
            .find { GenericValue row ->
                (!row.getString('productId') || row.getString('productId') == productId) &&
                        (!row.getString('productPrefix') || productId?.startsWith(row.getString('productPrefix') + '-'))
            }
    return mapping?.getString('facilityRole') ?: 'UNKNOWN'
}

private BigDecimal queryNativeAverageCost(String productId, String facilityId) {
    BigDecimal averageCost = null
    try {
        GenericValue average = EntityQuery.use(delegator).from('ProductAverageCost')
                .where('productId', productId, 'facilityId', facilityId,
                        'productAverageCostTypeId', 'SIMPLE_AVG_COST')
                .filterByDate().queryFirst()
        averageCost = average?.getBigDecimal('averageCost')
    } catch (Exception ignored) {
        averageCost = null
    }
    return averageCost
}

private EntityCondition buildSnapshotFilters() {
    List<EntityCondition> conditions = []
    for (String field in ['productId', 'facilityId', 'costDomain', 'sourceType', 'sourceId', 'currencyUomId']) {
        String value = text(parameters[field])
        if (value) {
            conditions.add(EntityCondition.makeCondition(field,
                    org.apache.ofbiz.entity.condition.EntityOperator.EQUALS, value))
        }
    }
    if (!conditions) {
        return null
    }
    return EntityCondition.makeCondition(conditions,
            org.apache.ofbiz.entity.condition.EntityOperator.AND)
}

private boolean isCostAdmin(String userLoginId) {
    if (!userLoginId) {
        return false
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
            .findAll { GenericValue membership ->
                Timestamp fromDate = membership.getTimestamp('fromDate')
                Timestamp thruDate = membership.getTimestamp('thruDate')
                (fromDate == null || !fromDate.after(now)) && (thruDate == null || !thruDate.after(now))
            }
    return memberships.any { GenericValue membership ->
        membership.getString('groupId') in ['FULLADMIN', 'SUPER', 'CARPAI_PRC_APPROVER']
    }
}
