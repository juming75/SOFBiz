package org.apache.carpai.bridge

import groovy.json.JsonOutput
import java.math.RoundingMode
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.sql.Timestamp
import java.time.Duration
import java.time.OffsetDateTime
import java.util.Locale
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.condition.EntityCondition
import org.apache.ofbiz.entity.condition.EntityComparisonOperator
import org.apache.ofbiz.entity.condition.EntityJoinOperator
import org.apache.ofbiz.entity.jdbc.SQLProcessor
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceUtil

/**
 * M4 售后/退货/退款/换货/质量异议与日对账快照服务。
 * Medusa 是渠道售后登记方；OFBiz Return/Quality 是 ERP 执行与状态来源。
 */
Map carpaiCreateAfterSale() {
    try {
        Map body = parameters
        String channelAfterSaleId = text(body.channelAfterSaleId)
        String channelOrderId = text(body.channelOrderId)
        String type = text(body.type)?.toUpperCase()
        if (!channelAfterSaleId || !channelOrderId || !type) {
            return fail(422, 42215, "缺少 channelAfterSaleId/channelOrderId/type")
        }
        if (!(type in ['RETURN', 'REFUND', 'EXCHANGE', 'QUALITY_DISPUTE'])) {
            return fail(422, 42215, "不支持的售后类型: ${type}")
        }

        String requestHash = sha256(JsonOutput.toJson(canonicalRequest(body)))
        GenericValue existingLink = EntityQuery.use(delegator).from('CarpaiAfterSaleLink')
                .where('channelAfterSaleId', channelAfterSaleId).queryOne()
        if (existingLink != null) {
            if (existingLink.getString('requestHash') && existingLink.getString('requestHash') != requestHash) {
                // 历史版本指纹曾包含 status/occurredAt 等重试易变字段。若稳定业务键仍一致，
                // 按“响应丢失后的同键重试”回读已建单据，并把指纹升级为稳定版本，避免补偿永久 409。
                if (!sameStableAfterSaleIntent(existingLink, body)) {
                    return fail(409, 40901, "相同 channelAfterSaleId 的请求业务内容不一致")
                }
                existingLink.set('requestHash', requestHash)
                existingLink.store()
            }
            return ok(buildAfterSaleDocument(existingLink), 200)
        }

        // externalId 未在核心 OrderHeader 上声明唯一约束，历史重试可能留下同键多行；
        // 售后链路只需要确定性地取最早一单，不能用 queryOne 触发 TooManyResults。
        GenericValue orderHeader = EntityQuery.use(delegator).from('OrderHeader')
                .where('externalId', channelOrderId)
                .orderBy('orderDate ASC', 'orderId ASC')
                .queryFirst()
        if (orderHeader == null) {
            orderHeader = EntityQuery.use(delegator).from('OrderHeader')
                    .where('orderId', channelOrderId).queryFirst()
        }
        if (orderHeader == null) {
            return fail(404, 40401, "OFBiz 订单不存在: ${channelOrderId}")
        }
        String orderId = orderHeader.getString('orderId')
        Timestamp now = UtilDateTime.nowTimestamp()
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        String currencyUomId = text(body.currencyUomId) ?: orderHeader.getString('currencyUom') ?: 'CNY'

        GenericValue orderRole = EntityQuery.use(delegator).from('OrderRole')
                .where('orderId', orderId, 'roleTypeId', 'PLACING_CUSTOMER').queryFirst()
        String fromPartyId = orderRole?.getString('partyId') ?: 'DemoCustCompany'

        List rawItems = body.items instanceof List ? (List) body.items : []
        boolean createReturn = type != 'QUALITY_DISPUTE' || !rawItems.isEmpty()
        String returnId = null
        if (createReturn) {
            returnId = delegator.getNextSeqId('ReturnHeader')
            delegator.makeValue('ReturnHeader', [
                    returnId                    : returnId,
                    returnHeaderTypeId          : 'CUSTOMER_RETURN',
                    statusId                    : 'RETURN_REQUESTED',
                    createdBy                   : userLoginId,
                    fromPartyId                 : fromPartyId,
                    currencyUomId               : currencyUomId,
                    entryDate                   : now,
                    needsInventoryReceive       : 'Y'
            ]).create()
            delegator.makeValue('ReturnStatus', [
                    returnStatusId      : delegator.getNextSeqId('ReturnStatus'),
                    returnId            : returnId,
                    statusId            : 'RETURN_REQUESTED',
                    statusDatetime      : now,
                    changeByUserLoginId : userLoginId
            ]).create()
        }

        BigDecimal calculatedAmount = BigDecimal.ZERO
        int sequence = 1
        for (Object rawItem : rawItems) {
            Map item = (Map) rawItem
            BigDecimal quantity = decimal(item.quantity, BigDecimal.ONE)
            if (quantity.signum() <= 0) {
                return fail(422, 42215, "售后数量必须大于 0")
            }

            GenericValue orderItem = findOrderItemForAfterSale(orderId, item)
            if (orderItem == null) {
                return fail(422, 42215, "无法定位售后订单行: ${item.orderLineId ?: item.lineExternalId ?: item.productId}")
            }

            BigDecimal unitAmount = item.unitAmount != null ? decimal(item.unitAmount, orderItem.getBigDecimal('unitPrice'))
                    : orderItem.getBigDecimal('unitPrice') ?: BigDecimal.ZERO
            BigDecimal lineAmount = unitAmount.multiply(quantity)
            calculatedAmount = calculatedAmount.add(lineAmount)

            if (returnId) {
                String requestedReasonCode = text(item.reasonCode) ?: text(body.reasonCode)
                String returnReasonId = resolveReturnReasonId(type, requestedReasonCode)
                delegator.makeValue('ReturnItem', [
                        returnId            : returnId,
                        returnItemSeqId     : String.format('%05d', sequence),
                        returnReasonId      : returnReasonId,
                        returnTypeId        : type == 'EXCHANGE' ? 'RTN_REPLACE' : 'RTN_REFUND',
                        returnItemTypeId    : 'RET_PROD_ITEM',
                        productId           : orderItem.getString('productId'),
                        orderId             : orderId,
                        orderItemSeqId      : orderItem.getString('orderItemSeqId'),
                        statusId            : 'RETURN_REQUESTED',
                        returnQuantity      : quantity,
                        receivedQuantity    : BigDecimal.ZERO,
                        returnPrice         : unitAmount
                ]).create()
                sequence++
            }
        }

        BigDecimal requestedAmount = body.requestedAmount != null ? decimal(body.requestedAmount, calculatedAmount) : calculatedAmount
        String disputeId = null
        if (type == 'QUALITY_DISPUTE') {
            disputeId = delegator.getNextSeqId('CarpaiQualityDispute')
            delegator.makeValue('CarpaiQualityDispute', [
                    disputeId           : disputeId,
                    channelDisputeId   : channelAfterSaleId,
                    channelOrderId     : channelOrderId,
                    orderId            : orderId,
                    returnId           : returnId,
                    statusId           : 'QD_SUBMITTED',
                    reasonCode         : text(body.reasonCode) ?: 'RTN_DEFECTIVE_ITEM',
                    reason             : text(body.reason),
                    description        : text(body.description),
                    claimedAmount      : requestedAmount,
                    currencyUomId      : currencyUomId,
                    evidenceUrls       : body.evidenceUrls != null ? JsonOutput.toJson(body.evidenceUrls) : null,
                    requestHash        : requestHash,
                    createdDate        : now
            ]).create()
        }

        String linkId = delegator.getNextSeqId('CarpaiAfterSaleLink')
        GenericValue link = delegator.makeValue('CarpaiAfterSaleLink', [
                linkId              : linkId,
                channelAfterSaleId  : channelAfterSaleId,
                channelOrderId      : channelOrderId,
                medusaOrderId       : text(body.medusaOrderId),
                orderId             : orderId,
                afterSaleKind       : type,
                returnId            : returnId,
                disputeId           : disputeId,
                statusId            : 'RETURN_REQUESTED',
                totalAmount         : requestedAmount,
                currencyUomId       : currencyUomId,
                requestHash         : requestHash,
                lastStatusDate      : now,
                createdDate         : now
        ])
        link.create()

        return ok(buildAfterSaleDocument(link), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAfterSaleServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiAfterSaleServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiGetAfterSale() {
    String channelAfterSaleId = text(parameters.channelAfterSaleId)
    if (!channelAfterSaleId) {
        return fail(422, 42215, "缺少 channelAfterSaleId")
    }
    GenericValue link = EntityQuery.use(delegator).from('CarpaiAfterSaleLink')
            .where('channelAfterSaleId', channelAfterSaleId).queryOne()
    if (link == null) {
        return fail(404, 40409, "售后单不存在: ${channelAfterSaleId}")
    }
    return ok(buildAfterSaleDocument(link))
}

Map carpaiUpdateAfterSaleStatus() {
    try {
        String channelAfterSaleId = text(parameters.channelAfterSaleId)
        String eventId = text(parameters.eventId)
        String targetStatus = text(parameters.status)?.toUpperCase()
        if (!channelAfterSaleId || !eventId || !targetStatus) {
            return fail(422, 42215, "缺少 channelAfterSaleId/eventId/status")
        }
        if (!(targetStatus in ['REQUESTED', 'ACCEPTED', 'RECEIVED', 'COMPLETED', 'REFUNDED', 'MAN_REFUND', 'CANCELLED', 'REJECTED'])) {
            return fail(422, 42215, "非法售后状态: ${targetStatus}")
        }

        GenericValue link = EntityQuery.use(delegator).from('CarpaiAfterSaleLink')
                .where('channelAfterSaleId', channelAfterSaleId).queryOne()
        if (link == null) {
            return fail(404, 40409, "售后单不存在: ${channelAfterSaleId}")
        }
        if (link.getString('lastEventId') == eventId) {
            return ok(buildAfterSaleDocument(link), 200)
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        String ofbizStatus = mapAfterSaleStatus(targetStatus)
        link.set('statusId', ofbizStatus)
        link.set('lastEventId', eventId)
        link.set('lastStatusDate', now)
        link.store()

        if (link.getString('returnId')) {
            GenericValue returnHeader = EntityQuery.use(delegator).from('ReturnHeader')
                    .where('returnId', link.getString('returnId')).queryOne()
            if (returnHeader != null) {
                returnHeader.set('statusId', ofbizStatus)
                returnHeader.store()
            }
            delegator.makeValue('ReturnStatus', [
                    returnStatusId      : delegator.getNextSeqId('ReturnStatus'),
                    returnId            : link.getString('returnId'),
                    statusId            : ofbizStatus,
                    statusDatetime      : now,
                    changeByUserLoginId : parameters.userLogin?.getString('userLoginId') ?: 'system'
            ]).create()
        }
        if (link.getString('disputeId')) {
            GenericValue dispute = EntityQuery.use(delegator).from('CarpaiQualityDispute')
                    .where('disputeId', link.getString('disputeId')).queryOne()
            if (dispute != null) {
                dispute.set('statusId', mapQualityStatus(targetStatus))
                if (targetStatus in ['COMPLETED', 'REFUNDED', 'MAN_REFUND', 'REJECTED', 'CANCELLED']) {
                    dispute.set('resolvedDate', now)
                }
                dispute.store()
            }
        }

        Map event = [
                eventId               : eventId,
                channelAfterSaleId    : channelAfterSaleId,
                channelOrderId        : link.getString('channelOrderId'),
                ofbizReturnId         : link.getString('returnId'),
                ofbizDisputeId        : link.getString('disputeId'),
                status                : targetStatus,
                occurredAt            : rfc3339(now),
                message               : text(parameters.message)
        ]
        List<String> warnings = pushAfterSaleStatusWebhook(event)
        Map data = buildAfterSaleDocument(link)
        data.warnings = warnings
        return ok(data)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAfterSaleServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiAfterSaleServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiGetDailyReconciliationSnapshot() {
    try {
        Timestamp[] window = resolveSnapshotWindow(parameters)
        Timestamp start = window[0]
        Timestamp end = window[1]
        int limit = Math.min(intValue(parameters.limit, 1000), 5000)

        EntityCondition dateCondition = EntityCondition.makeCondition([
                EntityCondition.makeCondition('orderDate', EntityComparisonOperator.GREATER_THAN_EQUAL_TO, start),
                EntityCondition.makeCondition('orderDate', EntityComparisonOperator.LESS_THAN, end)
        ], EntityJoinOperator.AND)

        List<GenericValue> allOrderHeaders = EntityQuery.use(delegator).from('OrderHeader')
                .where(dateCondition).orderBy('orderDate').queryList()
        int totalOrderCount = allOrderHeaders.size()
        boolean ordersTruncated = totalOrderCount > limit
        List<GenericValue> orderHeaders = ordersTruncated ? allOrderHeaders.take(limit) : allOrderHeaders

        List<Map<String, Object>> orders = []
        for (GenericValue orderHeader : orderHeaders) {
            String orderId = orderHeader.getString('orderId')
            List<GenericValue> orderItems = EntityQuery.use(delegator).from('OrderItem')
                    .where('orderId', orderId).orderBy('orderItemSeqId').queryList()
            List<Map<String, Object>> items = orderItems.collect { GenericValue item ->
                [
                        orderId         : orderId,
                        orderItemSeqId  : item.getString('orderItemSeqId'),
                        externalId      : item.getString('externalId'),
                        productId       : item.getString('productId'),
                        quantity        : item.getBigDecimal('quantity'),
                        unitPrice       : item.getBigDecimal('unitPrice'),
                        unitListPrice   : item.getBigDecimal('unitListPrice'),
                        statusId        : item.getString('statusId')
                ]
            }
            List<GenericValue> adjustments = EntityQuery.use(delegator).from('OrderAdjustment')
                    .where('orderId', orderId).queryList()
            BigDecimal taxTotal = BigDecimal.ZERO
            BigDecimal shippingTotal = BigDecimal.ZERO
            BigDecimal discountTotal = BigDecimal.ZERO
            for (GenericValue adjustment : adjustments) {
                BigDecimal amount = adjustment.getBigDecimal('amount') ?: BigDecimal.ZERO
                String adjustmentTypeId = adjustment.getString('orderAdjustmentTypeId')
                if ('SALES_TAX' == adjustmentTypeId) {
                    taxTotal = taxTotal.add(amount)
                } else if ('SHIPPING_CHARGES' == adjustmentTypeId) {
                    shippingTotal = shippingTotal.add(amount)
                } else if (adjustmentTypeId?.contains('PROMOTION')
                        || adjustmentTypeId?.contains('DISCOUNT')) {
                    discountTotal = discountTotal.add(amount)
                }
            }
            List<GenericValue> paymentPrefs = EntityQuery.use(delegator).from('OrderPaymentPreference')
                    .where('orderId', orderId).queryList()
            List<Map<String, Object>> payments = paymentPrefs.collect { GenericValue pref ->
                [
                        orderPaymentPreferenceId : pref.getString('orderPaymentPreferenceId'),
                        paymentMethodTypeId      : pref.getString('paymentMethodTypeId'),
                        statusId                 : pref.getString('statusId'),
                        maxAmount                : pref.getBigDecimal('maxAmount')
                ]
            }
            orders.add([
                    orderId         : orderId,
                    externalId      : orderHeader.getString('externalId'),
                    statusId        : orderHeader.getString('statusId'),
                    orderDate       : rfc3339(orderHeader.getTimestamp('orderDate')),
                    currencyUomId   : orderHeader.getString('currencyUom'),
                    productStoreId  : orderHeader.getString('productStoreId'),
                    grandTotal      : orderHeader.getBigDecimal('grandTotal'),
                    taxTotal        : taxTotal,
                    shippingTotal   : shippingTotal,
                    discountTotal   : discountTotal,
                    items           : items,
                    paymentPreferences: payments
            ])
        }

        List<GenericValue> allLinks = EntityQuery.use(delegator).from('CarpaiAfterSaleLink')
                .where(EntityCondition.makeCondition([
                        EntityCondition.makeCondition('createdDate', EntityComparisonOperator.GREATER_THAN_EQUAL_TO, start),
                        EntityCondition.makeCondition('createdDate', EntityComparisonOperator.LESS_THAN, end)
                ], EntityJoinOperator.AND)).orderBy('createdDate').queryList()
        int totalAfterSaleCount = allLinks.size()
        boolean afterSalesTruncated = totalAfterSaleCount > limit
        List<GenericValue> links = afterSalesTruncated ? allLinks.take(limit) : allLinks
        List<Map<String, Object>> afterSales = links.collect { GenericValue link -> buildAfterSaleDocument(link) }

        Map<String, Object> totals = [
                orderCount       : orders.size(),
                totalOrderCount  : totalOrderCount,
                afterSaleCount   : afterSales.size(),
                totalAfterSaleCount: totalAfterSaleCount,
                orderGrandTotal  : orders.sum { it.grandTotal ?: BigDecimal.ZERO } ?: BigDecimal.ZERO
        ]
        return ok([
                windowStart         : rfc3339(start),
                windowEnd           : rfc3339(end),
                limit               : limit,
                ordersTruncated     : ordersTruncated,
                afterSalesTruncated : afterSalesTruncated,
                orders              : orders,
                afterSales          : afterSales,
                totals              : totals
        ])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAfterSaleServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 售后退货收货回补：商品仓（GW） -N、售后仓（AS） +N。
 *
 * 业务规则（M4/仓储审计 R4）：
 * - Medusa/渠道负责登记退货；OFBiz 负责收货入库并把实收数量回写 ReturnItem.receivedQuantity；
 * - 收货动作按 requestId 幂等，重复提交返回首单结果（idempotentReplay=true）；
 * - 商品仓库存不足时拒绝收货（42231），不允许负库存；
 * - 全部退货行收齐后，ReturnHeader.needsInventoryReceive 置 N 并追加 ReturnStatus。
 */
Map carpaiReceiveReturn() {
    try {
        String channelAfterSaleId = text(parameters.channelAfterSaleId)
        String headerKey = parameters.get('Idempotency-Key')?.toString()?.trim()
        String requestId = text(parameters.requestId) ?: headerKey
        if (!channelAfterSaleId || !requestId) {
            return fail(422, 42215, "缺少 channelAfterSaleId/requestId")
        }
        if (headerKey && headerKey != requestId) {
            return fail(422, 42215, "Idempotency-Key 与 requestId 不一致")
        }
        List rawItems = parameters.items instanceof List ? (List) parameters.items : []
        if (rawItems.isEmpty()) {
            return fail(422, 42215, "缺少收货明细 items")
        }

        acquireReturnAdvisoryLock('carpai-return-receipt-req:' + requestId)
        GenericValue existingReceipt = EntityQuery.use(delegator).from('CarpaiReturnReceipt')
                .where('requestId', requestId).queryOne()
        if (existingReceipt != null) {
            if (existingReceipt.getString('channelAfterSaleId') != channelAfterSaleId) {
                return fail(409, 40901, "幂等键冲突：requestId=${requestId} 对应售后单不一致")
            }
            return ok(buildReturnReceiptDocument(existingReceipt, true), 200)
        }

        GenericValue link = EntityQuery.use(delegator).from('CarpaiAfterSaleLink')
                .where('channelAfterSaleId', channelAfterSaleId).queryOne()
        if (link == null) {
            return fail(404, 40409, "售后单不存在: ${channelAfterSaleId}")
        }
        String returnId = link.getString('returnId')
        if (!returnId) {
            return fail(422, 42215, "售后单 ${channelAfterSaleId} 无退货单，无法收货")
        }
        GenericValue returnHeader = EntityQuery.use(delegator).from('ReturnHeader')
                .where('returnId', returnId).queryOne()
        if (returnHeader == null) {
            return fail(404, 40409, "退货单不存在: ${returnId}")
        }
        if ((returnHeader.getString('statusId') ?: '') in ['RETURN_CANCELLED', 'RETURN_COMPLETED']) {
            return fail(409, 40903, "退货单状态不允许收货: ${returnHeader.getString('statusId')}")
        }

        List<GenericValue> returnItems = EntityQuery.use(delegator).from('ReturnItem')
                .where('returnId', returnId).orderBy('returnItemSeqId').queryList()
        if (returnItems.isEmpty()) {
            return fail(422, 42215, "退货单 ${returnId} 无退货行")
        }

        List<Map> lines = []
        BigDecimal totalQuantity = BigDecimal.ZERO
        for (Object rawItem : rawItems) {
            Map item = rawItem instanceof Map ? (Map) rawItem : [:]
            String seqId = text(item.returnItemSeqId) ?: text(item.orderItemSeqId)
            String productId = text(item.productId)
            GenericValue target = null
            if (seqId) {
                target = returnItems.find { GenericValue ri -> ri.getString('returnItemSeqId') == seqId }
            } else if (productId) {
                List<GenericValue> matches = returnItems.findAll { GenericValue ri -> ri.getString('productId') == productId }
                if (matches.size() == 1) {
                    target = matches[0]
                }
            }
            if (target == null) {
                return fail(422, 42215, "无法定位退货行: ${seqId ?: productId}")
            }
            BigDecimal quantity = decimal(item.quantity, BigDecimal.ZERO)
            if (quantity.signum() <= 0) {
                return fail(422, 42233, "收货数量必须大于 0")
            }
            BigDecimal requested = target.getBigDecimal('returnQuantity') ?: BigDecimal.ZERO
            BigDecimal received = target.getBigDecimal('receivedQuantity') ?: BigDecimal.ZERO
            if (received.add(quantity) > requested) {
                return fail(422, 42233,
                        "收货数量超过申请数量: 行 ${target.getString('returnItemSeqId')} 申请 ${requested.stripTrailingZeros().toPlainString()}，已收 ${received.stripTrailingZeros().toPlainString()}，本次 ${quantity.stripTrailingZeros().toPlainString()}")
            }
            lines << [returnItem: target, quantity: quantity, productId: target.getString('productId')]
            totalQuantity = totalQuantity.add(quantity)
        }

        // 按商品聚合后逐仓回补：同一商品一次收货只产生一组出入库流水。
        Map<String, BigDecimal> quantityByProduct = [:]
        lines.each { Map line ->
            String productId = line.productId as String
            quantityByProduct[productId] = (quantityByProduct[productId] ?: BigDecimal.ZERO) + (line.quantity as BigDecimal)
        }

        String receiptId = delegator.getNextSeqId('CarpaiReturnReceipt')
        Timestamp now = UtilDateTime.nowTimestamp()
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        String receiptFromFacilityId = null
        String receiptToFacilityId = null
        List<Map> receiptItems = []
        for (Map.Entry<String, BigDecimal> entry : quantityByProduct.entrySet()) {
            String productId = entry.key
            BigDecimal quantity = entry.value
            Map facilities = resolveReturnReceiptFacilities(productId, text(parameters.fromFacilityId), text(parameters.toFacilityId))
            String fromFacilityId = facilities.fromFacilityId as String
            String toFacilityId = facilities.toFacilityId as String
            if (receiptFromFacilityId == null) {
                receiptFromFacilityId = fromFacilityId
                receiptToFacilityId = toFacilityId
            }
            acquireReturnAdvisoryLock("carpai-return-stock:${productId}:${fromFacilityId}:${toFacilityId}")
            Map movement = moveReturnStock(productId, fromFacilityId, toFacilityId, quantity, receiptId, requestId)
            if (!movement.ok) {
                org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
                return fail(movement.httpStatus as int, movement.code as int, movement.message as String)
            }
            List<Map> productLines = lines.findAll { Map line -> line.productId == productId }
            for (Map line : productLines) {
                GenericValue returnItem = line.returnItem as GenericValue
                BigDecimal lineQuantity = line.quantity as BigDecimal
                String receiptItemId = delegator.getNextSeqId('CarpaiReturnReceiptItem')
                delegator.makeValue('CarpaiReturnReceiptItem', [
                        receiptItemId     : receiptItemId,
                        receiptId         : receiptId,
                        returnId          : returnId,
                        returnItemSeqId   : returnItem.getString('returnItemSeqId'),
                        productId         : productId,
                        quantity          : lineQuantity,
                        fromInventoryItemId: movement.fromInventoryItemId,
                        toInventoryItemId : movement.toInventoryItemId,
                        createdDate       : now
                ]).create()
                BigDecimal received = (returnItem.getBigDecimal('receivedQuantity') ?: BigDecimal.ZERO).add(lineQuantity)
                returnItem.set('receivedQuantity', received)
                if (received >= (returnItem.getBigDecimal('returnQuantity') ?: BigDecimal.ZERO)) {
                    returnItem.set('statusId', 'RETURN_RECEIVED')
                }
                returnItem.store()
                receiptItems << [returnItemSeqId: returnItem.getString('returnItemSeqId'), productId: productId, quantity: lineQuantity]
            }
        }

        delegator.makeValue('CarpaiReturnReceipt', [
                receiptId          : receiptId,
                requestId          : requestId,
                channelAfterSaleId : channelAfterSaleId,
                returnId           : returnId,
                fromFacilityId     : receiptFromFacilityId,
                toFacilityId       : receiptToFacilityId,
                totalQuantity      : totalQuantity,
                itemCount          : receiptItems.size(),
                statusId           : 'RECEIPT_COMPLETED',
                createdByUserLogin : userLoginId,
                createdDate        : now,
                note               : text(parameters.note)
        ]).create()

        boolean fullyReceived = EntityQuery.use(delegator).from('ReturnItem')
                .where('returnId', returnId).queryList()
                .every { GenericValue ri ->
                    (ri.getBigDecimal('receivedQuantity') ?: BigDecimal.ZERO) >= (ri.getBigDecimal('returnQuantity') ?: BigDecimal.ZERO)
                }
        if (fullyReceived) {
            returnHeader.set('needsInventoryReceive', 'N')
            returnHeader.set('statusId', 'RETURN_RECEIVED')
            returnHeader.store()
            delegator.makeValue('ReturnStatus', [
                    returnStatusId      : delegator.getNextSeqId('ReturnStatus'),
                    returnId            : returnId,
                    statusId            : 'RETURN_RECEIVED',
                    statusDatetime      : now,
                    changeByUserLoginId : userLoginId
            ]).create()
            link.set('statusId', 'RETURN_RECEIVED')
            link.set('lastStatusDate', now)
            link.store()
        }

        GenericValue created = EntityQuery.use(delegator).from('CarpaiReturnReceipt')
                .where('receiptId', receiptId).queryOne()
        return ok(buildReturnReceiptDocument(created, false), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiAfterSaleServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiAfterSaleServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/** 构造退货收货响应；重放时从收货明细重建，保证同一 requestId 返回一致结果。 */
private Map buildReturnReceiptDocument(GenericValue receipt, boolean replay) {
    List<GenericValue> receiptItems = EntityQuery.use(delegator).from('CarpaiReturnReceiptItem')
            .where('receiptId', receipt.getString('receiptId')).orderBy('receiptItemId').queryList()
    List<Map> items = []
    for (GenericValue receiptItem : receiptItems) {
        GenericValue returnItem = EntityQuery.use(delegator).from('ReturnItem')
                .where('returnId', receiptItem.getString('returnId'),
                        'returnItemSeqId', receiptItem.getString('returnItemSeqId')).queryOne()
        items << [
                returnItemSeqId: receiptItem.getString('returnItemSeqId'),
                productId      : receiptItem.getString('productId'),
                quantity       : receiptItem.getBigDecimal('quantity'),
                receivedQuantity: returnItem?.getBigDecimal('receivedQuantity'),
                returnQuantity : returnItem?.getBigDecimal('returnQuantity')
        ]
    }
    return [
            receiptId         : receipt.getString('receiptId'),
            requestId         : receipt.getString('requestId'),
            channelAfterSaleId: receipt.getString('channelAfterSaleId'),
            returnId          : receipt.getString('returnId'),
            fromFacilityId    : receipt.getString('fromFacilityId'),
            toFacilityId      : receipt.getString('toFacilityId'),
            totalQuantity     : receipt.getBigDecimal('totalQuantity'),
            statusId          : receipt.getString('statusId'),
            createdDate       : rfc3339(receipt.getTimestamp('createdDate')),
            idempotentReplay  : replay,
            items             : items
    ]
}

/**
 * 商品 -> (商品仓, 售后仓) 映射：沿用种子仓命名（CTN/CBL/SEN/STL 分组），
 * 非分组商品回落到默认渠道仓（CARPAI_FAC_GOODS -> CARPAI_FAC_GOODS_AS）。
 */
private static Map resolveReturnReceiptFacilities(String productId, String fromFacilityId, String toFacilityId) {
    if (fromFacilityId && toFacilityId) {
        return [fromFacilityId: fromFacilityId, toFacilityId: toFacilityId]
    }
    String group = null
    if (productId && productId.contains('-')) {
        String prefix = productId.substring(0, productId.indexOf('-')).toUpperCase(Locale.ROOT)
        if (prefix in ['CTN', 'CBL', 'SEN', 'STL']) {
            group = prefix
        }
    }
    String from = fromFacilityId ?: (group ? "CARPAI_FAC_${group}_GW".toString() : 'CARPAI_FAC_GOODS')
    String to = toFacilityId ?: (group ? "CARPAI_FAC_${group}_AS".toString() : 'CARPAI_FAC_GOODS_AS')
    return [fromFacilityId: from, toFacilityId: to]
}

/** 在商品仓扣减、售后仓入库，返回首批次库存项 ID；失败时返回 fail 语义。 */
private Map moveReturnStock(String productId, String fromFacilityId, String toFacilityId,
                            BigDecimal quantity, String receiptId, String requestId) {
    for (String facilityId : [fromFacilityId, toFacilityId]) {
        if (EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne() == null) {
            return [ok: false, httpStatus: 404, code: 40412, message: "仓库不存在: ${facilityId}"]
        }
    }
    List<GenericValue> sourceItems = EntityQuery.use(delegator).from('InventoryItem')
            .where('productId', productId, 'facilityId', fromFacilityId)
            .orderBy('datetimeReceived')
            .queryList()
            .findAll { GenericValue item ->
                (item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO).signum() > 0
            }
    BigDecimal totalAtp = sourceItems.inject(BigDecimal.ZERO) { BigDecimal sum, GenericValue item ->
        sum + (item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO)
    }
    if (totalAtp < quantity) {
        return [ok: false, httpStatus: 422, code: 42231,
                message: "商品仓可用库存不足: ${fromFacilityId} 可用 ${totalAtp.stripTrailingZeros().toPlainString()}，退货收货 ${quantity.stripTrailingZeros().toPlainString()}"]
    }

    BigDecimal remaining = quantity
    String firstFromItemId = null
    BigDecimal unitCost = BigDecimal.ZERO
    String lotId = null
    for (GenericValue item : sourceItems) {
        if (remaining.signum() <= 0) {
            break
        }
        BigDecimal itemAtp = item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO
        BigDecimal take = itemAtp.min(remaining)
        if (take.signum() <= 0) {
            continue
        }
        if (firstFromItemId == null) {
            firstFromItemId = item.getString('inventoryItemId')
            unitCost = item.getBigDecimal('unitCost') ?: BigDecimal.ZERO
            lotId = item.getString('lotId')
        }
        Map detailResult = dispatcher.runSync('createInventoryItemDetail', [
                inventoryItemId        : item.getString('inventoryItemId'),
                quantityOnHandDiff     : take.negate(),
                availableToPromiseDiff : take.negate(),
                unitCost               : item.getBigDecimal('unitCost'),
                comments               : "CARPAI_RETURN_OUT ${receiptId} ${requestId}".toString(),
                userLogin              : parameters.userLogin
        ])
        if (ServiceUtil.isError(detailResult)) {
            return [ok: false, httpStatus: 500, code: 50001, message: ServiceUtil.getErrorMessage(detailResult)]
        }
        remaining = remaining.subtract(take)
    }
    if (firstFromItemId == null || remaining.signum() > 0) {
        return [ok: false, httpStatus: 422, code: 42231, message: "商品仓可用库存不足: ${fromFacilityId}"]
    }

    GenericValue destItem = EntityQuery.use(delegator).from('InventoryItem')
            .where('productId', productId, 'facilityId', toFacilityId)
            .orderBy('-datetimeReceived')
            .queryList()
            .find { GenericValue item ->
                item.getString('inventoryItemTypeId') == 'NON_SERIAL_INV_ITEM' && !item.getString('serialNumber')
            }
    String destItemId
    if (destItem != null) {
        destItemId = destItem.getString('inventoryItemId')
    } else {
        destItemId = delegator.getNextSeqId('InventoryItem')
        delegator.makeValue('InventoryItem', [
                inventoryItemId        : destItemId,
                inventoryItemTypeId    : 'NON_SERIAL_INV_ITEM',
                productId              : productId,
                facilityId             : toFacilityId,
                quantityOnHandTotal    : BigDecimal.ZERO,
                availableToPromiseTotal: BigDecimal.ZERO,
                unitCost               : unitCost,
                lotId                  : lotId,
                datetimeReceived       : UtilDateTime.nowTimestamp(),
                comments               : "CARPAI_RETURN_IN ${receiptId} ${requestId}".toString()
        ]).create()
    }
    Map destDetail = dispatcher.runSync('createInventoryItemDetail', [
            inventoryItemId        : destItemId,
            quantityOnHandDiff     : quantity,
            availableToPromiseDiff : quantity,
            unitCost               : unitCost,
            comments               : "CARPAI_RETURN_IN ${receiptId} ${requestId}".toString(),
            userLogin              : parameters.userLogin
    ])
    if (ServiceUtil.isError(destDetail)) {
        return [ok: false, httpStatus: 500, code: 50001, message: ServiceUtil.getErrorMessage(destDetail)]
    }
    return [ok: true, fromInventoryItemId: firstFromItemId, toInventoryItemId: destItemId]
}

/** PostgreSQL 事务级 advisory lock；非 PostgreSQL 运行时退化为纯幂等预查。 */
private void acquireReturnAdvisoryLock(String lockKey) {
    SQLProcessor sqlProcessor = new SQLProcessor(
            delegator,
            delegator.getGroupHelperInfo(delegator.getEntityGroupName('OrderHeader'))
    )
    try {
        def connection = sqlProcessor.getConnection()
        String productName = connection.getMetaData().getDatabaseProductName()?.toLowerCase(Locale.ROOT)
        if (productName != null && productName.contains('postgresql')) {
            def statement = connection.prepareStatement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))')
            try {
                statement.setString(1, lockKey)
                statement.execute()
            } finally {
                statement.close()
            }
        }
    } finally {
        sqlProcessor.close()
    }
}

/**
 * Medusa/渠道原因码不保证与 OFBiz ReturnReason 主键同口径。优先接受 OFBiz 已登记
 * 原因码；对常见渠道语义做显式别名映射；无法识别时回退到售后类型默认原因，
 * 避免一个自由文本/渠道枚举导致整张售后单回滚。
 */
private String resolveReturnReasonId(String type, String requestedReasonCode) {
    String normalized = requestedReasonCode?.toUpperCase(Locale.ROOT)
    if (normalized) {
        GenericValue direct = EntityQuery.use(delegator).from('ReturnReason')
                .where('returnReasonId', normalized).queryOne()
        if (direct != null) {
            return normalized
        }
        if (normalized in ['CUSTOMER_RETURN', 'RTN_CUSTOMER_RETURN', 'NORMAL_RETURN', 'RETURN', 'BUYER_RETURN']) {
            return 'RTN_NORMAL_RETURN'
        }
        if (normalized in ['DEFECTIVE', 'DEFECTIVE_ITEM', 'QUALITY', 'QUALITY_DISPUTE', 'DAMAGED', 'RTN_DEFECTIVE']) {
            return 'RTN_DEFECTIVE_ITEM'
        }
        if (normalized in ['MISSHIP', 'WRONG_ITEM', 'MISSING_ITEM', 'RTN_MISSHIP']) {
            return 'RTN_MISSHIP_ITEM'
        }
        if (normalized in ['SIZE_EXCHANGE', 'EXCHANGE', 'SIZE_ISSUE']) {
            return 'RTN_SIZE_EXCHANGE'
        }
    }
    return type == 'QUALITY_DISPUTE' ? 'RTN_DEFECTIVE_ITEM'
            : (type == 'EXCHANGE' ? 'RTN_SIZE_EXCHANGE' : 'RTN_NORMAL_RETURN')
}

private GenericValue findOrderItemForAfterSale(String orderId, Map item) {
    String lineExternalId = text(item.lineExternalId) ?: text(item.orderLineExternalId)
    if (lineExternalId) {
        GenericValue byExternal = EntityQuery.use(delegator).from('OrderItem')
                .where('orderId', orderId, 'externalId', lineExternalId).queryFirst()
        if (byExternal != null) return byExternal
    }
    String orderLineId = text(item.orderLineId) ?: text(item.id)
    if (orderLineId && orderLineId.length() <= 20) {
        GenericValue bySeq = EntityQuery.use(delegator).from('OrderItem')
                .where('orderId', orderId, 'orderItemSeqId', orderLineId).queryFirst()
        if (bySeq != null) return bySeq
    }
    String productId = text(item.productId)
    if (productId) {
        return EntityQuery.use(delegator).from('OrderItem')
                .where('orderId', orderId, 'productId', productId).orderBy('orderItemSeqId').queryFirst()
    }
    return null
}

private Map<String, Object> buildAfterSaleDocument(GenericValue link) {
    Map<String, Object> doc = new LinkedHashMap<>()
    doc.put('channelAfterSaleId', link.getString('channelAfterSaleId'))
    doc.put('afterSaleId', link.getString('linkId'))
    doc.put('returnId', link.getString('returnId'))
    doc.put('disputeId', link.getString('disputeId'))
    doc.put('channelOrderId', link.getString('channelOrderId'))
    doc.put('medusaOrderId', link.getString('medusaOrderId'))
    doc.put('orderId', link.getString('orderId'))
    doc.put('type', link.getString('afterSaleKind'))
    doc.put('status', link.getString('statusId'))
    doc.put('totalAmount', link.getBigDecimal('totalAmount'))
    doc.put('currencyUomId', link.getString('currencyUomId'))

    if (link.getString('returnId')) {
        GenericValue returnHeader = EntityQuery.use(delegator).from('ReturnHeader')
                .where('returnId', link.getString('returnId')).queryOne()
        if (returnHeader != null) {
            doc.put('returnHeader', [
                    returnId           : returnHeader.getString('returnId'),
                    statusId           : returnHeader.getString('statusId'),
                    returnHeaderTypeId : returnHeader.getString('returnHeaderTypeId'),
                    entryDate          : rfc3339(returnHeader.getTimestamp('entryDate'))
            ])
            List<GenericValue> returnItems = EntityQuery.use(delegator).from('ReturnItem')
                    .where('returnId', link.getString('returnId')).orderBy('returnItemSeqId').queryList()
            doc.put('items', returnItems.collect { GenericValue ri ->
                [
                        returnItemSeqId : ri.getString('returnItemSeqId'),
                        orderId         : ri.getString('orderId'),
                        orderItemSeqId  : ri.getString('orderItemSeqId'),
                        productId       : ri.getString('productId'),
                        quantity        : ri.getBigDecimal('returnQuantity'),
                        receivedQuantity: ri.getBigDecimal('receivedQuantity'),
                        unitAmount      : ri.getBigDecimal('returnPrice'),
                        reasonCode      : ri.getString('returnReasonId'),
                        statusId        : ri.getString('statusId')
                ]
            })
            List<GenericValue> history = EntityQuery.use(delegator).from('ReturnStatus')
                    .where('returnId', link.getString('returnId')).orderBy('statusDatetime').queryList()
            doc.put('statusHistory', history.collect { GenericValue rs ->
                [statusId: rs.getString('statusId'), occurredAt: rfc3339(rs.getTimestamp('statusDatetime'))]
            })
        }
    }
    if (link.getString('disputeId')) {
        GenericValue dispute = EntityQuery.use(delegator).from('CarpaiQualityDispute')
                .where('disputeId', link.getString('disputeId')).queryOne()
        if (dispute != null) {
            doc.put('qualityDispute', [
                    disputeId     : dispute.getString('disputeId'),
                    statusId      : dispute.getString('statusId'),
                    reasonCode    : dispute.getString('reasonCode'),
                    reason        : dispute.getString('reason'),
                    description   : dispute.getString('description'),
                    claimedAmount : dispute.getBigDecimal('claimedAmount'),
                    resolution    : dispute.getString('resolution'),
                    createdDate   : rfc3339(dispute.getTimestamp('createdDate')),
                    resolvedDate  : rfc3339(dispute.getTimestamp('resolvedDate'))
            ])
        }
    }
    return compact(doc)
}

private List<String> pushAfterSaleStatusWebhook(Map event) {
    List<String> warnings = []
    try {
        String url = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.after-sale-webhook.url',
                'http://127.0.0.1:9000/hooks/ofbiz/after-sale-status').trim()
        String secret = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.medusa.webhook.secret', '').trim()
        if (secret.startsWith('__ENV__')) {
            secret = System.getenv(secret.substring(7)) ?: ''
        }
        if (!secret) {
            warnings.add('OFBIZ webhook secret 未配置，售后状态未推送 Medusa')
            return warnings
        }
        String body = JsonOutput.toJson(event)
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build()
        HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(8))
                .header('Content-Type', 'application/json')
                .header('Accept', 'application/json')
                .header('X-SOFBiz-Signature', hmacSha256Hex(secret, body))
                .header('X-Trace-Id', UUID.randomUUID().toString())
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .build()
        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            warnings.add("Medusa 售后 Webhook 返回 HTTP ${response.statusCode()}")
        }
    } catch (Exception e) {
        warnings.add("Medusa 售后 Webhook 推送失败: ${e.getMessage()}")
        Debug.logWarning(e, 'CarpaiAfterSaleServices')
    }
    return warnings
}

private static String mapAfterSaleStatus(String status) {
    switch (status) {
        case 'REQUESTED': return 'RETURN_REQUESTED'
        case 'ACCEPTED': return 'RETURN_ACCEPTED'
        case 'RECEIVED': return 'RETURN_RECEIVED'
        case 'COMPLETED':
        case 'REFUNDED':
        case 'MAN_REFUND': return 'RETURN_COMPLETED'
        case 'CANCELLED': return 'RETURN_CANCELLED'
        case 'REJECTED': return 'RETURN_CANCELLED'
        default: return status
    }
}

private static String mapQualityStatus(String status) {
    switch (status) {
        case 'REQUESTED': return 'QD_SUBMITTED'
        case 'ACCEPTED': return 'QD_ACCEPTED'
        case 'RECEIVED':
        case 'COMPLETED':
        case 'REFUNDED':
        case 'MAN_REFUND': return 'QD_CLOSED'
        case 'REJECTED':
        case 'CANCELLED': return 'QD_REJECTED'
        default: return 'QD_REVIEWING'
    }
}

private static Timestamp[] resolveSnapshotWindow(Map p) {
    String date = text(p.date)
    if (date ==~ /^\d{4}-\d{2}-\d{2}$/) {
        Timestamp start = Timestamp.valueOf("${date} 00:00:00")
        Timestamp end = new Timestamp(start.getTime() + 24L * 60L * 60L * 1000L)
        return [start, end] as Timestamp[]
    }
    Timestamp end = parseTimestamp(text(p.windowEnd)) ?: UtilDateTime.nowTimestamp()
    Timestamp start = parseTimestamp(text(p.windowStart)) ?: new Timestamp(end.getTime() - 24L * 60L * 60L * 1000L)
    return [start, end] as Timestamp[]
}

private static Map canonicalRequest(Map body) {
    Map result = new TreeMap()
    // 指纹只能包含创建售后单时确定的稳定业务载荷；status/occurredAt 会在状态回传和重试时变化。
    ['channelAfterSaleId', 'channelOrderId', 'medusaOrderId', 'type', 'reasonCode',
     'reason', 'description', 'requestedAmount', 'currencyUomId', 'customerEmail', 'items',
     'evidenceUrls'].each { key ->
        if (body.containsKey(key) && body.get(key) != null) result.put(key, body.get(key))
    }
    return result
}

private static boolean sameStableAfterSaleIntent(GenericValue link, Map body) {
    String channelOrderId = text(body.channelOrderId)
    String type = text(body.type)?.toUpperCase(Locale.ROOT)
    String currency = text(body.currencyUomId)?.toUpperCase(Locale.ROOT)
    if (link.getString('channelOrderId') != channelOrderId) return false
    if (link.getString('afterSaleKind') != type) return false
    if (currency && link.getString('currencyUomId') != currency) return false

    String requestedAmount = text(body.requestedAmount)
    if (requestedAmount) {
        BigDecimal expected = new BigDecimal(requestedAmount)
        BigDecimal actual = link.getBigDecimal('totalAmount')
        return actual != null && expected.compareTo(actual) == 0
    }
    return link.getBigDecimal('totalAmount') == null
}

private static String text(Object value) {
    if (value == null) return null
    String s = value.toString().trim()
    return s ? s : null
}

private static BigDecimal decimal(Object value, BigDecimal fallback) {
    if (value == null || value.toString().trim().isEmpty()) return fallback
    return new BigDecimal(value.toString())
}

private static int intValue(Object value, int fallback) {
    if (value == null) return fallback
    try { return Integer.parseInt(value.toString()) } catch (Exception ignored) { return fallback }
}

private static String rfc3339(Timestamp timestamp) {
    if (timestamp == null) return null
    return new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX").format(timestamp)
}

private static Timestamp parseTimestamp(String value) {
    if (!value) return null
    try {
        return Timestamp.from(OffsetDateTime.parse(value).toInstant())
    } catch (Exception ignored) {
        try {
            return Timestamp.from(java.time.LocalDateTime.parse(value).atZone(java.time.ZoneId.systemDefault()).toInstant())
        } catch (Exception e) {
            return null
        }
    }
}

private static String sha256(String text) {
    MessageDigest digest = MessageDigest.getInstance('SHA-256')
    return digest.digest(text.getBytes(StandardCharsets.UTF_8)).collect { String.format('%02x', it) }.join()
}

private static String hmacSha256Hex(String secret, String body) {
    javax.crypto.Mac mac = javax.crypto.Mac.getInstance('HmacSHA256')
    mac.init(new javax.crypto.spec.SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
    return mac.doFinal(body.getBytes(StandardCharsets.UTF_8)).collect { String.format('%02x', it) }.join()
}

private static Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: compact(data)]
}

private static Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

private static Object compact(Object value) {
    if (value instanceof Map) {
        Map result = new LinkedHashMap()
        ((Map) value).each { Object key, Object entry ->
            if (entry != null) result[key] = compact(entry)
        }
        return result
    }
    if (value instanceof List) {
        return ((List) value).collect { compact(it) }
    }
    return value
}
