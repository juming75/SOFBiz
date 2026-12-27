/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
package org.apache.carpai.bridge

import java.math.RoundingMode
import java.security.MessageDigest
import java.sql.Timestamp
import java.text.SimpleDateFormat
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.jdbc.SQLProcessor
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceUtil

/**
 * CarpAI commerce contract services consumed through /rest/carpai/*.
 */
Map carpaiGetProduct() {
    try {
        String productId = parameters.productId
        GenericValue product = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).queryOne()
        if (product == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }

        List<Map<String, Object>> features = []
        EntityQuery.use(delegator).from('ProductFeatureAndAppl')
                .where('productId', productId)
                .filterByDate(UtilDateTime.nowTimestamp(), 'fromDate', 'thruDate')
                .orderBy('sequenceNum')
                .queryList()
                .each { feature ->
                    features.add([
                            typeId     : feature.getString('productFeatureTypeId'),
                            id         : feature.getString('productFeatureId'),
                            description: feature.getString('description')
                    ])
                }

        Map<String, Object> attributes = [:]
        EntityQuery.use(delegator).from('ProductAttribute')
                .where('productId', productId)
                .queryList()
                .each { attribute ->
                    attributes.put(attribute.getString('attrName'), attribute.getString('attrValue'))
                }

        Timestamp updatedAt = product.getTimestamp('lastUpdatedTxStamp')
                ?: product.getTimestamp('createdStamp')
                ?: UtilDateTime.nowTimestamp()

        Map<String, Object> data = [
                productId    : productId,
                productName  : product.getString('productName'),
                productTypeId: product.getString('productTypeId'),
                quantityUomId: product.getString('quantityUomId'),
                features     : features,
                attributes   : attributes,
                version      : (int) (updatedAt.getTime().longValue() / 1000L),
                updatedAt    : rfc3339(updatedAt)
        ]
        return ok(data)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiGetInventory() {
    try {
        String productId = parameters.productId
        GenericValue product = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).queryOne()
        if (product == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }

        String quantityUomId = product.getString('quantityUomId') ?: 'UOM_PIECE'
        List<String> facilities = []
        String requestedFacilityId = parameters.facilityId
        if (requestedFacilityId) {
            facilities.add(requestedFacilityId)
        } else {
            EntityQuery.use(delegator).from('InventoryItem')
                    .where('productId', productId)
                    .queryList()
                    .each { item ->
                        String facilityId = item.getString('facilityId')
                        if (facilityId && !facilities.contains(facilityId)) {
                            facilities.add(facilityId)
                        }
                    }
        }

        Timestamp asOf = UtilDateTime.nowTimestamp()
        List<Map<String, Object>> rows = []
        for (String facilityId : facilities) {
            Map<String, Object> result = dispatcher.runSync('getInventoryAvailableByFacility', [
                    productId : productId,
                    facilityId: facilityId,
                    userLogin : parameters.userLogin
            ])
            if (ServiceUtil.isError(result)) {
                return fail(500, 50001, ServiceUtil.getErrorMessage(result))
            }
            BigDecimal onHand = (BigDecimal) (result.get('quantityOnHandTotal') ?: BigDecimal.ZERO)
            BigDecimal atp = (BigDecimal) (result.get('availableToPromiseTotal') ?: BigDecimal.ZERO)
            rows.add([
                    productId         : productId,
                    facilityId        : facilityId,
                    quantityUomId     : quantityUomId,
                    onHand            : onHand,
                    availableToPromise: atp,
                    reserved          : onHand.subtract(atp),
                    asOf              : rfc3339(asOf)
            ])
        }
        return ok(rows)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * Transfers a product quantity between two facilities (e.g. finished-goods
 * warehouse -> goods warehouse mirror). Idempotent on requestId, writes a
 * CarpaiInventoryTransfer ledger row and InventoryItemDetail movements so the
 * entity ECA keeps InventoryItem totals in sync.
 */
Map carpaiTransferInventory() {
    try {
        String productId = parameters.productId?.toString()?.trim()
        String fromFacilityId = parameters.fromFacilityId?.toString()?.trim()
        String toFacilityId = parameters.toFacilityId?.toString()?.trim()
        String headerKey = parameters.get('Idempotency-Key')?.toString()?.trim()
        String requestId = parameters.requestId?.toString()?.trim() ?: headerKey
        if (!productId || !fromFacilityId || !toFacilityId) {
            return fail(422, 42201, 'productId/fromFacilityId/toFacilityId 不能为空')
        }
        if (headerKey && requestId && headerKey != requestId) {
            return fail(422, 42202, 'Idempotency-Key 与 requestId 不一致')
        }
        if (!requestId) {
            return fail(422, 42201, 'requestId 不能为空（幂等键）')
        }
        BigDecimal quantity
        try {
            quantity = new BigDecimal(parameters.quantity?.toString())
        } catch (Exception ignored) {
            return fail(422, 42232, 'quantity 必须为合法数字')
        }
        if (quantity.signum() <= 0) {
            return fail(422, 42232, 'quantity 必须大于 0')
        }
        if (fromFacilityId == toFacilityId) {
            return fail(422, 42232, 'fromFacilityId 与 toFacilityId 不能相同')
        }

        // 先按 requestId 串行化重试，再按 product+仓对 串行化库存扣减，避免并发双扣/双入。
        acquireAdvisoryLock('carpai-transfer-req:' + requestId)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiInventoryTransfer')
                .where('requestId', requestId).queryOne()
        if (existing != null) {
            boolean same = existing.getString('productId') == productId
                    && existing.getString('fromFacilityId') == fromFacilityId
                    && existing.getString('toFacilityId') == toFacilityId
                    && existing.getBigDecimal('quantity').compareTo(quantity) == 0
            if (!same) {
                return fail(409, 40901, "幂等键冲突：requestId=${requestId} 的调拨内容不一致")
            }
            return ok(transferResult(existing, true), 200)
        }

        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        for (String facilityId : [fromFacilityId, toFacilityId]) {
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
                return fail(404, 40412, "仓库不存在: ${facilityId}")
            }
        }

        acquireAdvisoryLock("carpai-transfer-stock:${productId}:${fromFacilityId}:${toFacilityId}")

        List<GenericValue> sourceItems = EntityQuery.use(delegator).from('InventoryItem')
                .where('productId', productId, 'facilityId', fromFacilityId)
                .orderBy('datetimeReceived')
                .queryList()
                .findAll { GenericValue item ->
                    BigDecimal atp = item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO
                    atp.signum() > 0
                }
        BigDecimal totalAtp = sourceItems.inject(BigDecimal.ZERO) { BigDecimal sum, GenericValue item ->
            sum + (item.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO)
        }
        if (totalAtp < quantity) {
            return fail(422, 42231,
                    "源仓可用库存不足: ${fromFacilityId} 可用 ${totalAtp.stripTrailingZeros().toPlainString()}，请求 ${quantity.stripTrailingZeros().toPlainString()}")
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
            String sourceItemId = item.getString('inventoryItemId')
            if (firstFromItemId == null) {
                firstFromItemId = sourceItemId
                unitCost = item.getBigDecimal('unitCost') ?: BigDecimal.ZERO
                lotId = item.getString('lotId')
            }
            Map detailResult = dispatcher.runSync('createInventoryItemDetail', [
                    inventoryItemId        : sourceItemId,
                    quantityOnHandDiff     : take.negate(),
                    availableToPromiseDiff : take.negate(),
                    unitCost               : item.getBigDecimal('unitCost'),
                    comments               : "CARPAI_TRANSFER_OUT ${requestId}".toString(),
                    userLogin              : parameters.userLogin
            ])
            if (ServiceUtil.isError(detailResult)) {
                return fail(500, 50001, ServiceUtil.getErrorMessage(detailResult))
            }
            remaining = remaining.subtract(take)
        }
        if (firstFromItemId == null || remaining.signum() > 0) {
            return fail(422, 42231, "源仓可用库存不足: ${fromFacilityId}")
        }

        // 目标仓复用已有非序列号库存项，否则新建；序列号商品转入统一落非序列化镜像项。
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
                    inventoryItemId     : destItemId,
                    inventoryItemTypeId : 'NON_SERIAL_INV_ITEM',
                    productId           : productId,
                    facilityId          : toFacilityId,
                    quantityOnHandTotal : BigDecimal.ZERO,
                    availableToPromiseTotal: BigDecimal.ZERO,
                    unitCost            : unitCost,
                    lotId               : lotId,
                    datetimeReceived    : UtilDateTime.nowTimestamp(),
                    comments            : "CARPAI_TRANSFER_IN ${requestId}".toString()
            ]).create()
        }
        Map destDetail = dispatcher.runSync('createInventoryItemDetail', [
                inventoryItemId        : destItemId,
                quantityOnHandDiff     : quantity,
                availableToPromiseDiff : quantity,
                unitCost               : unitCost,
                comments               : "CARPAI_TRANSFER_IN ${requestId}".toString(),
                userLogin              : parameters.userLogin
        ])
        if (ServiceUtil.isError(destDetail)) {
            return fail(500, 50001, ServiceUtil.getErrorMessage(destDetail))
        }

        String transferId = delegator.getNextSeqId('CarpaiInventoryTransfer')
        Timestamp now = UtilDateTime.nowTimestamp()
        delegator.makeValue('CarpaiInventoryTransfer', [
                transferId          : transferId,
                requestId           : requestId,
                productId           : productId,
                fromFacilityId      : fromFacilityId,
                toFacilityId        : toFacilityId,
                quantity            : quantity,
                fromInventoryItemId : firstFromItemId,
                toInventoryItemId   : destItemId,
                statusId            : 'TRANSFER_COMPLETED',
                createdByUserLogin  : parameters.userLogin?.getString('userLoginId') ?: 'system',
                createdDate         : now,
                note                : parameters.note?.toString()
        ]).create()

        GenericValue created = EntityQuery.use(delegator).from('CarpaiInventoryTransfer')
                .where('transferId', transferId).queryOne()
        return ok(transferResult(created, false), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiBridgeServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

Map transferResult(GenericValue transfer, boolean replay) {
    String productId = transfer.getString('productId')
    String fromFacilityId = transfer.getString('fromFacilityId')
    String toFacilityId = transfer.getString('toFacilityId')
    return [
            transferId      : transfer.getString('transferId'),
            requestId       : transfer.getString('requestId'),
            productId       : productId,
            fromFacilityId  : fromFacilityId,
            toFacilityId    : toFacilityId,
            quantity        : transfer.getBigDecimal('quantity'),
            statusId        : transfer.getString('statusId'),
            completedAt     : rfc3339(transfer.getTimestamp('createdDate')),
            idempotentReplay: replay,
            balances        : [
                    from: facilityBalance(productId, fromFacilityId),
                    to  : facilityBalance(productId, toFacilityId)
            ]
    ]
}

Map facilityBalance(String productId, String facilityId) {
    Map result = dispatcher.runSync('getInventoryAvailableByFacility', [
            productId : productId,
            facilityId: facilityId,
            userLogin : parameters.userLogin
    ])
    if (ServiceUtil.isError(result)) {
        return [facilityId: facilityId, onHand: BigDecimal.ZERO, availableToPromise: BigDecimal.ZERO]
    }
    BigDecimal onHand = (BigDecimal) (result.get('quantityOnHandTotal') ?: BigDecimal.ZERO)
    BigDecimal atp = (BigDecimal) (result.get('availableToPromiseTotal') ?: BigDecimal.ZERO)
    return [facilityId: facilityId, onHand: onHand, availableToPromise: atp]
}

Map carpaiGetPrice() {
    try {
        String productId = parameters.productId
        GenericValue product = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).queryOne()
        if (product == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }

        Timestamp now = UtilDateTime.nowTimestamp()

        // 决策 D5 修复：优先匹配 CarpaiPriceTier（客户专属阶梯价 > 通用阶梯价）。
        Map<String, Object> tierQuote = matchPriceTier(productId, parameters.partyId,
                (BigDecimal) parameters.quantity, now)
        if (tierQuote != null) {
            return ok(tierQuote)
        }

        GenericValue price = EntityQuery.use(delegator).from('ProductPrice')
                .where('productId', productId, 'currencyUomId', 'CNY',
                        'productPriceTypeId', 'DEFAULT_PRICE')
                .filterByDate(now, 'fromDate', 'thruDate')
                .orderBy('-fromDate')
                .queryFirst()

        GenericValue priceLock = EntityQuery.use(delegator).from('CarpaiPriceLock')
                .where('productId', productId, 'statusId', 'ACTIVE')
                .filterByDate(now, 'validFromDate', 'validThruDate')
                .orderBy('-validFromDate')
                .queryFirst()

        if (price == null && priceLock == null) {
            return fail(404, 40401, "商品价格不存在: ${productId}")
        }

        Map<String, Object> data = [
                productId    : productId,
                partyId      : parameters.partyId ?: null,
                quantity     : parameters.get('quantity'),
                currencyUomId: 'CNY'
        ]
        if (priceLock != null) {
            BigDecimal basePrice = (BigDecimal) (priceLock.get('basePrice') ?: BigDecimal.ZERO)
            BigDecimal premium = (BigDecimal) (priceLock.get('premium') ?: BigDecimal.ZERO)
            data.unitPrice = money(basePrice.add(premium))
            data.currencyUomId = priceLock.getString('currencyUomId') ?: 'CNY'
            data.validFrom = rfc3339(priceLock.getTimestamp('validFromDate'))
            data.validThru = rfc3339(priceLock.getTimestamp('validThruDate'))
            data.priceLockId = priceLock.getString('priceLockId')
        } else {
            data.unitPrice = money((BigDecimal) (price.get('price') ?: BigDecimal.ZERO))
            data.currencyUomId = price.getString('currencyUomId') ?: 'CNY'
            data.validFrom = rfc3339(price.getTimestamp('fromDate'))
            data.validThru = rfc3339(price.getTimestamp('thruDate'))
        }
        return ok(data)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * Resolves a CarpaiPriceTier hit for the product. Customer-specific tiers
 * (partyId match) win over generic tiers; among candidates the highest
 * fromQuantity <= requested quantity applies (thruQuantity is exclusive).
 * Returns null when no tier matches so the caller falls back to
 * ProductPrice/CarpaiPriceLock.
 */
Map<String, Object> matchPriceTier(String productId, String partyId, BigDecimal quantity, Timestamp now) {
    List<GenericValue> tiers = EntityQuery.use(delegator).from('CarpaiPriceTier')
            .where('productId', productId)
            .filterByDate(now, 'validFromDate', 'validThruDate')
            .queryList()
            .findAll { !it.getString('currencyUomId') || it.getString('currencyUomId') == 'CNY' }
    if (tiers.isEmpty()) {
        return null
    }
    BigDecimal qty = quantity ?: BigDecimal.ONE
    List<GenericValue> matching = tiers.findAll { tier ->
        BigDecimal from = (BigDecimal) (tier.get('fromQuantity') ?: BigDecimal.ZERO)
        BigDecimal thru = (BigDecimal) tier.get('thruQuantity')
        qty >= from && (thru == null || qty < thru)
    }
    if (matching.isEmpty()) {
        return null
    }
    List<GenericValue> partyTiers = partyId
            ? matching.findAll { it.getString('partyId') == partyId }
            : []
    List<GenericValue> candidates = partyTiers.isEmpty()
            ? matching.findAll { !it.getString('partyId') }
            : partyTiers
    if (candidates.isEmpty()) {
        return null
    }
    GenericValue chosen = candidates.max {
        (BigDecimal) (it.get('fromQuantity') ?: BigDecimal.ZERO)
    }
    Map<String, Object> data = [
            productId    : productId,
            partyId      : chosen.getString('partyId'),
            quantity     : qty,
            unitPrice    : money((BigDecimal) (chosen.get('unitPrice') ?: BigDecimal.ZERO)),
            currencyUomId: chosen.getString('currencyUomId') ?: 'CNY',
            validFrom    : rfc3339(chosen.getTimestamp('validFromDate')),
            validThru    : rfc3339(chosen.getTimestamp('validThruDate')),
            tier         : [
                    minQuantity: chosen.get('fromQuantity') ?: BigDecimal.ZERO,
                    maxQuantity: chosen.get('thruQuantity')
            ]
    ]
    return data
}

Map carpaiCreateOrder() {
    try {
        String channelOrderId = parameters.channelOrderId
        if (!channelOrderId) {
            return fail(422, 42201, 'channelOrderId 不能为空')
        }
        String storeId = parameters.storeId
        if (!storeId) {
            return fail(422, 42201, 'storeId 不能为空')
        }
        String headerKey = parameters.get('Idempotency-Key')
        if (headerKey && headerKey != channelOrderId) {
            return fail(422, 42202, 'Idempotency-Key 与 channelOrderId 不一致')
        }

        List lines = (List) parameters.lines
        if (lines == null || lines.isEmpty()) {
            return fail(422, 42201, 'lines 不能为空')
        }
        if (!parameters.currencyUomId) {
            return fail(422, 42201, 'currencyUomId 不能为空')
        }
        Map totals = (Map) parameters.totals
        if (totals == null || totals.get('grandTotal') == null) {
            return fail(422, 42201, 'totals.grandTotal 不能为空')
        }

        Timestamp placedAt = parseTimestamp(parameters.placedAt)
        if (placedAt == null) {
            return fail(422, 42201, 'placedAt 不是合法的 RFC 3339 时间')
        }

        String requestHash = sha256(canonical([
                channelOrderId : channelOrderId,
                storeId        : parameters.storeId,
                customer       : parameters.customer,
                currencyUomId  : parameters.currencyUomId,
                lines          : lines,
                totals         : totals,
                shippingAddress: parameters.shippingAddress,
                placedAt       : parameters.placedAt,
                note           : parameters.note
        ]))

        // OrderHeader.externalId 没有核心唯一约束，客户端超时重试或两个订阅器并发时，
        // check-then-create 会在第一个事务提交前往数据库插入重复渠道单。
        // 用 PostgreSQL 事务级咨询锁把同一 channelOrderId 的检查与建单串行化。
        acquireChannelOrderLock(channelOrderId)

        GenericValue existingOrder = EntityQuery.use(delegator).from('OrderHeader')
                .where('externalId', channelOrderId).queryFirst()
        if (existingOrder != null) {
            GenericValue existingHash = EntityQuery.use(delegator).from('OrderAttribute')
                    .where('orderId', existingOrder.getString('orderId'),
                            'attrName', 'CARPAI_REQUEST_HASH').queryOne()
            if (existingHash == null || requestHash != existingHash.getString('attrValue')) {
                return fail(409, 40901, '幂等键冲突：相同 channelOrderId 的请求内容不一致')
            }
            GenericValue existingDeduction = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
                    .where('orderId', existingOrder.getString('orderId')).queryOne()
            return ok([
                    ofbizOrderId      : existingOrder.getString('orderId'),
                    channelOrderId    : channelOrderId,
                    status            : existingOrder.getString('statusId') ?: 'ORDER_CREATED',
                    acceptedAt        : rfc3339(existingOrder.getTimestamp('orderDate')),
                    warnings          : [],
                    inventoryDeduction: existingDeduction == null ? null
                            : buildSalesDeductionDocument(existingDeduction, true)
            ], 200)
        }

        String partyId = resolveCustomerPartyId((Map) parameters.customer)
        if (!partyId) {
            return fail(422, 42203, '客户不存在：请提供有效 partyId 或已注册邮箱')
        }
        GenericValue productStore = EntityQuery.use(delegator).from('ProductStore')
                .where('productStoreId', storeId).queryOne()
        if (productStore == null) {
            return fail(422, 42203, "店铺不存在: ${storeId}")
        }

        for (Object rawLine : lines) {
            Map line = (Map) rawLine
            if (!line.get('lineId') || !line.get('productId') || !line.get('uomId')) {
                return fail(422, 42201, "订单行缺少 lineId/productId/uomId: ${line.get('lineId')}")
            }
            GenericValue product = EntityQuery.use(delegator).from('Product')
                    .where('productId', line.get('productId')).queryOne()
            if (product == null) {
                return fail(422, 42201, "商品不存在: ${line.get('productId')}")
            }
            if (line.get('quantity') == null || line.get('unitPrice') == null) {
                return fail(422, 42201, "订单行缺少 quantity 或 unitPrice: ${line.get('lineId')}")
            }
        }

        BigDecimal grandTotal = new BigDecimal(totals.get('grandTotal').toString())
        Map<String, Object> orderResult = dispatcher.runSync('createOrderHeader', [
                userLogin         : parameters.userLogin,
                orderTypeId       : 'SALES_ORDER',
                productStoreId    : storeId,
                externalId        : channelOrderId,
                currencyUom       : parameters.currencyUomId,
                grandTotal        : grandTotal,
                orderDate         : placedAt,
                statusId          : 'ORDER_CREATED',
                salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderName         : "CarpAI ${channelOrderId}"
        ])
        if (ServiceUtil.isError(orderResult)) {
            return fail(422, 42201, ServiceUtil.getErrorMessage(orderResult))
        }
        String orderId = (String) orderResult.get('orderId')
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'

        delegator.makeValue('OrderStatus', [
                orderStatusId  : delegator.getNextSeqId('OrderStatus'),
                orderId        : orderId,
                statusId       : 'ORDER_CREATED',
                statusDatetime : placedAt,
                statusUserLogin: userLoginId
        ]).create()

        int sequence = 1
        for (Object rawLine : lines) {
            Map line = (Map) rawLine
            String itemSeqId = String.format('%05d', sequence)
            String productId = line.get('productId')?.toString()
            BigDecimal quantity = new BigDecimal(line.get('quantity').toString())
            BigDecimal unitPrice = new BigDecimal(line.get('unitPrice').toString())

            delegator.makeValue('OrderItem', [
                    orderId         : orderId,
                    orderItemSeqId  : itemSeqId,
                    orderItemTypeId : 'PRODUCT_ORDER_ITEM',
                    productId       : productId,
                    quantity        : quantity,
                    selectedAmount  : BigDecimal.ZERO,
                    unitPrice       : unitPrice,
                    unitListPrice   : unitPrice,
                    itemDescription : line.get('description')?.toString() ?: productId,
                    externalId      : line.get('lineId')?.toString(),
                    statusId        : 'ITEM_CREATED'
            ]).create()

            delegator.makeValue('OrderStatus', [
                    orderStatusId  : delegator.getNextSeqId('OrderStatus'),
                    orderId        : orderId,
                    orderItemSeqId : itemSeqId,
                    statusId       : 'ITEM_CREATED',
                    statusDatetime : placedAt,
                    statusUserLogin: userLoginId
            ]).create()
            sequence++
        }

        persistChannelOrderAdjustments(orderId, totals, placedAt, userLoginId)

        for (String roleTypeId : ['PLACING_CUSTOMER', 'BILL_TO_CUSTOMER']) {
            GenericValue partyRole = EntityQuery.use(delegator).from('PartyRole')
                    .where('partyId', partyId, 'roleTypeId', roleTypeId).queryOne()
            if (partyRole == null) {
                delegator.makeValue('PartyRole', [
                        partyId   : partyId,
                        roleTypeId: roleTypeId
                ]).create()
            }
        }

        delegator.makeValue('OrderRole', [
                orderId   : orderId,
                partyId   : partyId,
                roleTypeId: 'PLACING_CUSTOMER'
        ]).create()
        delegator.makeValue('OrderRole', [
                orderId   : orderId,
                partyId   : partyId,
                roleTypeId: 'BILL_TO_CUSTOMER'
        ]).create()

        delegator.makeValue('OrderAttribute', [
                orderId        : orderId,
                attrName       : 'CARPAI_REQUEST_HASH',
                attrValue      : requestHash,
                attrDescription: 'CarpAI channel order request fingerprint'
        ]).create()

        List<String> warnings = []
        persistShippingAddress(orderId, partyId, (Map) parameters.shippingAddress, placedAt)

        // R3 销售出库硬扣减：订单成立时在同一事务内扣减商品仓镜像仓库存（唯一硬扣减点）。
        // 可用量不足时按可用量扣减并把短缺量登记到 CarpaiSalesDeductionItem，不产生负库存。
        Map deductionOutcome = deductSalesInventoryForOrder(orderId, userLoginId)
        Map deductionDoc = (Map) deductionOutcome.doc
        BigDecimal totalShortage = (BigDecimal) (deductionDoc.get('totalShortage') ?: BigDecimal.ZERO)
        if (totalShortage.signum() > 0) {
            warnings.add(("商品仓可用库存不足，短缺 ${totalShortage.stripTrailingZeros().toPlainString()} 已登记到销售出库扣减单").toString())
        }

        // 渠道订单已受理：入队 ORDER_CREATED 推送，后续状态由 changeOrderStatus ECA 驱动。
        Map enqueueResult = dispatcher.runSync('carpaiEnqueueOrderStatusPush', [
                orderId       : orderId,
                statusId      : 'ORDER_CREATED',
                statusDatetime: placedAt
        ])
        if (ServiceUtil.isError(enqueueResult)) {
            warnings.add('状态推送入队失败: ' + ServiceUtil.getErrorMessage(enqueueResult))
        }
        return ok([
                ofbizOrderId      : orderId,
                channelOrderId    : channelOrderId,
                status            : 'ORDER_CREATED',
                acceptedAt        : rfc3339(placedAt),
                warnings          : warnings,
                inventoryDeduction: deductionDoc
        ], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        // This service runs in a transaction. Roll it back here so the failure
        // envelope is returned instead of a commit-time rollback exception;
        // the dispatcher then has no transaction left to commit.
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiBridgeServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * R3 销售出库硬扣减（对已存在订单的幂等补偿/重放入口）。
 * 订单创建时已在同一事务内自动扣减；本服务用于历史订单补扣或排障重放，
 * 同一 orderId 只扣减一次（CarpaiSalesDeduction 唯一锚点）。
 */
Map carpaiDeductOrderInventory() {
    try {
        String orderId = parameters.orderId?.toString()?.trim()
        if (!orderId) {
            return fail(422, 42201, 'orderId 不能为空')
        }
        GenericValue order = EntityQuery.use(delegator).from('OrderHeader')
                .where('orderId', orderId).queryOne()
        if (order == null) {
            return fail(404, 40401, "订单不存在: ${orderId}")
        }
        acquireAdvisoryLock('carpai-deduct-order:' + orderId)
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        Map outcome = deductSalesInventoryForOrder(orderId, userLoginId)
        Map doc = (Map) outcome.doc
        return ok(doc, outcome.replay ? 200 : 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiBridgeServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/** 查询订单销售出库扣减单；订单存在但尚未扣减时返回 DEDUCTION_PENDING 空明细。 */
Map carpaiGetOrderInventoryDeduction() {
    try {
        String orderId = parameters.orderId?.toString()?.trim()
        if (!orderId) {
            return fail(422, 42201, 'orderId 不能为空')
        }
        GenericValue order = EntityQuery.use(delegator).from('OrderHeader')
                .where('orderId', orderId).queryOne()
        if (order == null) {
            return fail(404, 40401, "订单不存在: ${orderId}")
        }
        GenericValue deduction = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
                .where('orderId', orderId).queryOne()
        if (deduction == null) {
            return ok([
                    orderId       : orderId,
                    channelOrderId: order.getString('externalId'),
                    storeId       : order.getString('productStoreId'),
                    statusId      : 'DEDUCTION_PENDING',
                    totalRequested: BigDecimal.ZERO,
                    totalDeducted : BigDecimal.ZERO,
                    totalShortage : BigDecimal.ZERO,
                    idempotentReplay: false,
                    items         : []
            ], 200)
        }
        return ok(buildSalesDeductionDocument(deduction, false), 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 订单商品行硬扣减商品仓库存（FEFO：按 datetimeReceived 升序批次扣减）。
 * 幂等：已存在 CarpaiSalesDeduction(orderId) 时直接返回重放结果，不重复扣减。
 * 不足策略：按可用 ATP 扣减，短缺量登记到 CarpaiSalesDeductionItem.shortQuantity，
 * 并写 OrderAttribute CARPAI_INVENTORY_SHORTAGE=Y，不产生负库存。
 * 调用方必须处于事务中（本方法不自行开事务，失败抛出由外层回滚）。
 */
Map deductSalesInventoryForOrder(String orderId, String userLoginId) {
    GenericValue existing = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
            .where('orderId', orderId).queryOne()
    if (existing != null) {
        return [replay: true, doc: buildSalesDeductionDocument(existing, true)]
    }
    GenericValue order = EntityQuery.use(delegator).from('OrderHeader')
            .where('orderId', orderId).queryOne()
    if (order == null) {
        throw new IllegalStateException("订单不存在: ${orderId}")
    }
    List<GenericValue> orderItems = EntityQuery.use(delegator).from('OrderItem')
            .where('orderId', orderId, 'orderItemTypeId', 'PRODUCT_ORDER_ITEM')
            .orderBy('orderItemSeqId').queryList()

    // 先按 (商品, 商品仓) 排序去重后统一加事务级咨询锁，避免多订单并发扣减同一批次时超扣或死锁。
    TreeSet<String> lockKeys = new TreeSet<String>()
    for (GenericValue item : orderItems) {
        String productId = item.getString('productId')
        if (!productId) {
            continue
        }
        lockKeys.add("carpai-deduct-stock:${productId}:${resolveSalesDeductionFacility(productId)}".toString())
        String fallbackFacilityId = resolveFinishedGoodsFacility(productId)
        if (fallbackFacilityId) {
            lockKeys.add("carpai-deduct-stock:${productId}:${fallbackFacilityId}".toString())
        }
    }
    for (String lockKey : lockKeys) {
        acquireAdvisoryLock(lockKey)
    }

    String deductionId = delegator.getNextSeqId('CarpaiSalesDeduction')
    Timestamp now = UtilDateTime.nowTimestamp()
    List<Map> deductionItems = []
    BigDecimal totalRequested = BigDecimal.ZERO
    BigDecimal totalDeducted = BigDecimal.ZERO
    BigDecimal totalShortage = BigDecimal.ZERO
    for (GenericValue item : orderItems) {
        String productId = item.getString('productId')
        BigDecimal requested = item.getBigDecimal('quantity') ?: BigDecimal.ZERO
        if (!productId || requested.signum() <= 0) {
            continue
        }
        String itemSeqId = item.getString('orderItemSeqId')
        String facilityId = resolveSalesDeductionFacility(productId)
        String fallbackFacilityId = resolveFinishedGoodsFacility(productId)
        BigDecimal remaining = requested
        String firstItemId = null
        // 主扣减仓：商品仓镜像仓（GW）
        Map primaryOutcome = deductFacilityStock(productId, facilityId, remaining, orderId, itemSeqId, deductionId)
        firstItemId = (String) primaryOutcome.firstInventoryItemId
        remaining = (BigDecimal) primaryOutcome.remaining
        // 商品仓可用不足时，从对应成品仓（FG）补扣（硬扣减仍由 OFBiz 唯一执行）
        BigDecimal fallbackDeducted = BigDecimal.ZERO
        if (remaining.signum() > 0 && fallbackFacilityId && fallbackFacilityId != facilityId) {
            Map fallbackOutcome = deductFacilityStock(productId, fallbackFacilityId, remaining, orderId, itemSeqId, deductionId)
            fallbackDeducted = remaining.subtract((BigDecimal) fallbackOutcome.remaining)
            if (firstItemId == null) {
                firstItemId = (String) fallbackOutcome.firstInventoryItemId
            }
            remaining = (BigDecimal) fallbackOutcome.remaining
        }
        BigDecimal deducted = requested.subtract(remaining)
        BigDecimal shortQty = remaining
        totalRequested = totalRequested.add(requested)
        totalDeducted = totalDeducted.add(deducted)
        totalShortage = totalShortage.add(shortQty)
        deductionItems.add([
                deductionItemId         : delegator.getNextSeqId('CarpaiSalesDeductionItem'),
                deductionId             : deductionId,
                orderId                 : orderId,
                orderItemSeqId          : itemSeqId,
                productId               : productId,
                facilityId              : facilityId,
                requestedQuantity       : requested,
                deductedQuantity        : deducted,
                shortQuantity           : shortQty,
                fallbackFacilityId      : fallbackDeducted.signum() > 0 ? fallbackFacilityId : null,
                fallbackDeductedQuantity: fallbackDeducted,
                inventoryItemId         : firstItemId,
                createdDate             : now
        ])
    }

    String statusId = totalShortage.signum() > 0 ? 'DEDUCTION_SHORTAGE' : 'DEDUCTION_COMPLETED'
    delegator.makeValue('CarpaiSalesDeduction', [
            deductionId       : deductionId,
            orderId           : orderId,
            channelOrderId    : order.getString('externalId'),
            storeId           : order.getString('productStoreId'),
            totalRequested    : totalRequested,
            totalDeducted     : totalDeducted,
            totalShortage     : totalShortage,
            statusId          : statusId,
            createdByUserLogin: userLoginId,
            createdDate       : now,
            note              : totalShortage.signum() > 0 ? '部分扣减：商品仓可用库存不足，短缺量登记待补货/对账' : null
    ]).create()
    for (Map deductionItem : deductionItems) {
        delegator.makeValue('CarpaiSalesDeductionItem', deductionItem).create()
    }
    if (totalShortage.signum() > 0) {
        delegator.makeValue('OrderAttribute', [
                orderId        : orderId,
                attrName       : 'CARPAI_INVENTORY_SHORTAGE',
                attrValue      : 'Y',
                attrDescription: '商品仓可用库存不足，短缺量见 CarpaiSalesDeductionItem.shortQuantity'
        ]).create()
    }
    GenericValue created = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
            .where('deductionId', deductionId).queryOne()
    return [replay: false, doc: buildSalesDeductionDocument(created, false)]
}

/** 商品 -> 商品仓镜像仓映射：按 SKU 前缀分组，其余回落默认渠道商品仓（与退回收货/Medusa 映射同口径）。 */
String resolveSalesDeductionFacility(String productId) {
    if (productId && productId.contains('-')) {
        String prefix = productId.substring(0, productId.indexOf('-')).toUpperCase(Locale.ROOT)
        if (prefix in ['CTN', 'CBL', 'SEN', 'STL']) {
            return "CARPAI_FAC_${prefix}_GW".toString()
        }
    }
    return 'CARPAI_FAC_GOODS'
}

/** 商品 -> 对应成品仓（商品仓可用不足时的补扣来源）；非分组商品返回 null（无成品仓兜底）。 */
String resolveFinishedGoodsFacility(String productId) {
    if (productId && productId.contains('-')) {
        String prefix = productId.substring(0, productId.indexOf('-')).toUpperCase(Locale.ROOT)
        if (prefix in ['CTN', 'CBL', 'SEN', 'STL']) {
            return "CARPAI_FAC_${prefix}_FG".toString()
        }
    }
    return null
}

/**
 * 从单一仓库按 FEFO（datetimeReceived 升序）扣减商品库存：返回 [firstInventoryItemId, remaining]。
 * 仅扣减 ATP>0 的批次，不产生负库存；仓库不存在或可用不足时 remaining 保留未扣减量。
 */
Map deductFacilityStock(String productId, String facilityId, BigDecimal quantity, String orderId,
                        String itemSeqId, String deductionId) {
    BigDecimal remaining = quantity
    String firstItemId = null
    if (!facilityId || remaining.signum() <= 0) {
        return [firstInventoryItemId: null, remaining: remaining]
    }
    boolean facilityExists = EntityQuery.use(delegator).from('Facility')
            .where('facilityId', facilityId).queryOne() != null
    if (!facilityExists) {
        return [firstInventoryItemId: null, remaining: remaining]
    }
    List<GenericValue> sourceItems = EntityQuery.use(delegator).from('InventoryItem')
            .where('productId', productId, 'facilityId', facilityId)
            .orderBy('datetimeReceived')
            .queryList()
            .findAll { GenericValue invItem ->
                (invItem.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO).signum() > 0
            }
    for (GenericValue invItem : sourceItems) {
        if (remaining.signum() <= 0) {
            break
        }
        BigDecimal itemAtp = invItem.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO
        BigDecimal take = itemAtp.min(remaining)
        if (take.signum() <= 0) {
            continue
        }
        String inventoryItemId = invItem.getString('inventoryItemId')
        Map detailResult = dispatcher.runSync('createInventoryItemDetail', [
                inventoryItemId        : inventoryItemId,
                quantityOnHandDiff     : take.negate(),
                availableToPromiseDiff : take.negate(),
                unitCost               : invItem.getBigDecimal('unitCost'),
                comments               : "CARPAI_SALES_DEDUCT ${orderId} ${itemSeqId} ${facilityId} ${deductionId}".toString(),
                userLogin              : parameters.userLogin
        ])
        if (ServiceUtil.isError(detailResult)) {
            throw new IllegalStateException(ServiceUtil.getErrorMessage(detailResult))
        }
        if (firstItemId == null) {
            firstItemId = inventoryItemId
        }
        remaining = remaining.subtract(take)
    }
    return [firstInventoryItemId: firstItemId, remaining: remaining]
}

/** 构造销售出库扣减响应文档；重放时从明细表重建，保证同一订单返回一致结果。 */
Map buildSalesDeductionDocument(GenericValue deduction, boolean replay) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiSalesDeductionItem')
            .where('deductionId', deduction.getString('deductionId'))
            .orderBy('deductionItemId').queryList()
    List<Map> items = []
    for (GenericValue row : rows) {
        items.add([
                orderItemSeqId          : row.getString('orderItemSeqId'),
                productId               : row.getString('productId'),
                facilityId              : row.getString('facilityId'),
                requestedQuantity       : row.getBigDecimal('requestedQuantity'),
                deductedQuantity        : row.getBigDecimal('deductedQuantity'),
                shortQuantity           : row.getBigDecimal('shortQuantity'),
                fallbackFacilityId      : row.getString('fallbackFacilityId'),
                fallbackDeductedQuantity: row.getBigDecimal('fallbackDeductedQuantity') ?: BigDecimal.ZERO,
                inventoryItemId         : row.getString('inventoryItemId')
        ])
    }
    return [
            deductionId     : deduction.getString('deductionId'),
            orderId         : deduction.getString('orderId'),
            channelOrderId  : deduction.getString('channelOrderId'),
            storeId         : deduction.getString('storeId'),
            statusId        : deduction.getString('statusId'),
            totalRequested  : deduction.getBigDecimal('totalRequested'),
            totalDeducted   : deduction.getBigDecimal('totalDeducted'),
            totalShortage   : deduction.getBigDecimal('totalShortage'),
            createdDate     : rfc3339(deduction.getTimestamp('createdDate')),
            idempotentReplay: replay,
            items           : items
    ]
}

/**
 * Persist order-level totals as first-class OFBiz adjustments. The channel
 * contract sends positive discount amounts, while OFBiz discount adjustments
 * use negative amounts. Zero-value components are omitted to avoid noise.
 */
void persistChannelOrderAdjustments(String orderId, Map totals, Timestamp placedAt, String userLoginId) {
    createChannelOrderAdjustment(orderId, 'SHIPPING_CHARGES', channelAmount(totals, 'shipping'),
            'Channel shipping charge', placedAt, userLoginId)
    createChannelOrderAdjustment(orderId, 'SALES_TAX', channelAmount(totals, 'tax'),
            'Channel sales tax', placedAt, userLoginId)
    createChannelOrderAdjustment(orderId, 'DISCOUNT_ADJUSTMENT', channelAmount(totals, 'discount').negate(),
            'Channel discount', placedAt, userLoginId)
}

BigDecimal channelAmount(Map totals, String key) {
    Object value = totals?.get(key)
    if (value == null || value.toString().trim().isEmpty()) {
        return BigDecimal.ZERO.setScale(2)
    }
    return new BigDecimal(value.toString()).setScale(2, RoundingMode.HALF_UP)
}

void createChannelOrderAdjustment(String orderId, String adjustmentTypeId, BigDecimal amount,
                                  String description, Timestamp placedAt, String userLoginId) {
    if (amount == null || amount.signum() == 0) {
        return
    }
    delegator.makeValue('OrderAdjustment', [
            orderAdjustmentId  : delegator.getNextSeqId('OrderAdjustment'),
            orderAdjustmentTypeId: adjustmentTypeId,
            orderId            : orderId,
            orderItemSeqId     : '_NA_',
            shipGroupSeqId     : '_NA_',
            amount             : amount,
            description        : description,
            isManual           : 'Y',
            createdDate        : placedAt,
            createdByUserLogin : userLoginId,
            lastModifiedDate   : placedAt,
            lastModifiedByUserLogin: userLoginId
    ]).create()
}

/**
 * Acquire a transaction-scoped PostgreSQL advisory lock for one channel order.
 * The service is transactional, so the lock is released by commit/rollback.
 * Non-PostgreSQL runtimes keep the original check-then-create behavior.
 */
void acquireChannelOrderLock(String channelOrderId) {
    acquireAdvisoryLock(channelOrderId)
}

/**
 * Acquire a transaction-scoped PostgreSQL advisory lock for an arbitrary key.
 * Requires running inside a transactional service; released on commit/rollback.
 * Non-PostgreSQL runtimes keep the original check-then-create behavior.
 */
void acquireAdvisoryLock(String lockKey) {
    SQLProcessor sqlProcessor = new SQLProcessor(
            delegator,
            delegator.getGroupHelperInfo(delegator.getEntityGroupName('OrderHeader'))
    )
    try {
        def connection = sqlProcessor.getConnection()
        String productName = connection.getMetaData().getDatabaseProductName()?.toLowerCase(Locale.ROOT)
        if (productName != null && productName.contains('postgresql')) {
            def statement = connection.prepareStatement(
                    'SELECT pg_advisory_xact_lock(hashtextextended(?, 0))'
            )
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
 * Persists the channel shipping address as PostalAddress/TelecomNumber and
 * links it to both the customer party and the sales order.
 */
void persistShippingAddress(String orderId, String partyId, Map address, Timestamp now) {
    if (address == null) {
        return
    }
    String postalContactMechId = delegator.getNextSeqId('ContactMech')
    delegator.makeValue('ContactMech', [
            contactMechId    : postalContactMechId,
            contactMechTypeId: 'POSTAL_ADDRESS'
    ]).create()
    String countryGeoId = resolveCountryGeoId(address.country?.toString())
    delegator.makeValue('PostalAddress', [
            contactMechId     : postalContactMechId,
            toName            : address.contactName?.toString(),
            address1          : address.address1?.toString(),
            address2          : address.address2?.toString(),
            city              : address.city?.toString(),
            stateProvinceGeoId: resolveProvinceGeoId(countryGeoId, address.province?.toString()),
            postalCode        : address.postalCode?.toString(),
            countryGeoId      : countryGeoId
    ]).create()
    createPartyContactMech(partyId, postalContactMechId, 'SHIPPING_LOCATION', now)
    delegator.makeValue('OrderContactMech', [
            orderId                 : orderId,
            contactMechId           : postalContactMechId,
            contactMechPurposeTypeId: 'SHIPPING_LOCATION'
    ]).create()

    String phone = address.phone?.toString()
    if (phone) {
        String telecomContactMechId = delegator.getNextSeqId('ContactMech')
        delegator.makeValue('ContactMech', [
                contactMechId    : telecomContactMechId,
                contactMechTypeId: 'TELECOM_NUMBER'
        ]).create()
        delegator.makeValue('TelecomNumber', [
                contactMechId: telecomContactMechId,
                countryCode  : '86',
                contactNumber: phone
        ]).create()
        createPartyContactMech(partyId, telecomContactMechId, 'PHONE_SHIPPING', now)
        delegator.makeValue('OrderContactMech', [
                orderId                 : orderId,
                contactMechId           : telecomContactMechId,
                contactMechPurposeTypeId: 'PHONE_SHIPPING'
        ]).create()
    }
}

void createPartyContactMech(String partyId, String contactMechId, String purposeTypeId, Timestamp fromDate) {
    delegator.makeValue('PartyContactMech', [
            partyId      : partyId,
            contactMechId: contactMechId,
            fromDate     : fromDate
    ]).create()
    delegator.makeValue('PartyContactMechPurpose', [
            partyId                 : partyId,
            contactMechId           : contactMechId,
            contactMechPurposeTypeId: purposeTypeId,
            fromDate                : fromDate
    ]).create()
}

/**
 * Resolves an incoming country code (ISO-2 such as CN, ISO-3 such as CHN, or a
 * geoId) to a Geo.geoId so PostalAddress foreign keys stay valid.
 */
String resolveCountryGeoId(String country) {
    if (!country) {
        return 'CHN'
    }
    GenericValue byId = EntityQuery.use(delegator).from('Geo')
            .where('geoId', country, 'geoTypeId', 'COUNTRY').queryOne()
    if (byId != null) {
        return country
    }
    GenericValue byCode = EntityQuery.use(delegator).from('Geo')
            .where('geoCode', country, 'geoTypeId', 'COUNTRY').queryFirst()
    return byCode?.getString('geoId')
}

/**
 * Resolves a province/state name (e.g. 上海) or code to a Geo entry under the
 * given country. Unknown values return null so the nullable FK stays empty.
 */
String resolveProvinceGeoId(String countryGeoId, String province) {
    if (!province) {
        return null
    }
    GenericValue byId = EntityQuery.use(delegator).from('Geo')
            .where('geoId', province).queryOne()
    if (byId != null) {
        return province
    }
    if (!countryGeoId) {
        return null
    }
    List<String> childIds = []
    EntityQuery.use(delegator).from('GeoAssoc')
            .where('geoId', countryGeoId)
            .queryList()
            .each { childIds.add(it.getString('geoIdTo')) }
    if (childIds.isEmpty()) {
        return null
    }
    GenericValue byName = EntityQuery.use(delegator).from('Geo')
            .where(org.apache.ofbiz.entity.condition.EntityCondition.makeCondition('geoId',
                    org.apache.ofbiz.entity.condition.EntityOperator.IN, childIds))
            .where('geoName', province)
            .queryFirst()
    return byName?.getString('geoId')
}

String resolveCustomerPartyId(Map customer) {
    if (customer == null) {
        return null
    }
    String partyId = customer.get('partyId')?.toString()
    if (partyId) {
        GenericValue party = EntityQuery.use(delegator).from('Party')
                .where('partyId', partyId).queryOne()
        return party == null ? null : partyId
    }
    String email = customer.get('email')?.toString()
    if (!email) {
        return null
    }
    GenericValue emailAddress = EntityQuery.use(delegator).from('EmailAddress')
            .where('infoString', email).queryFirst()
    if (emailAddress == null) {
        return null
    }
    GenericValue contactMech = EntityQuery.use(delegator).from('PartyContactMech')
            .where('contactMechId', emailAddress.getString('contactMechId'))
            .orderBy('-fromDate').queryFirst()
    return contactMech?.getString('partyId')
}

Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: compact(data)]
}

/**
 * Removes null entries recursively so the JSON payload matches the OpenAPI
 * schemas, which express optional fields as absent keys rather than null.
 */
Object compact(Object value) {
    if (value instanceof Map) {
        Map result = new LinkedHashMap()
        ((Map) value).each { Object key, Object entry ->
            if (entry != null) {
                result[key] = compact(entry)
            }
        }
        return result
    }
    if (value instanceof List) {
        return ((List) value).collect { compact(it) }
    }
    return value
}

Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

String money(BigDecimal amount) {
    BigDecimal plain = amount.stripTrailingZeros()
    int scale = Math.max(plain.scale(), 2)
    return plain.setScale(scale, RoundingMode.UNNECESSARY).toPlainString()
}

String rfc3339(Timestamp timestamp) {
    if (timestamp == null) {
        return null
    }
    return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX").format(timestamp)
}

Timestamp parseTimestamp(String value) {
    if (!value) {
        return null
    }
    try {
        return Timestamp.from(OffsetDateTime.parse(value).toInstant())
    } catch (Exception ignored) {
        try {
            return Timestamp.from(LocalDateTime.parse(value)
                    .atZone(ZoneId.systemDefault()).toInstant())
        } catch (Exception e) {
            return null
        }
    }
}

String sha256(String text) {
    MessageDigest digest = MessageDigest.getInstance('SHA-256')
    return digest.digest(text.getBytes('UTF-8')).collect { String.format('%02x', it) }.join()
}

String canonical(Object value) {
    if (value == null) {
        return 'null'
    }
    if (value instanceof Map) {
        Map<String, Object> sorted = new TreeMap<String, Object>()
        ((Map) value).each { key, item -> sorted.put(key.toString(), item) }
        return '{' + sorted.collect { key, item -> quote(key) + ':' + canonical(item) }.join(',') + '}'
    }
    if (value instanceof List) {
        return '[' + ((List) value).collect { item -> canonical(item) }.join(',') + ']'
    }
    if (value instanceof Number || value instanceof Boolean) {
        return value.toString()
    }
    return quote(value.toString())
}

String quote(String text) {
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'
}
