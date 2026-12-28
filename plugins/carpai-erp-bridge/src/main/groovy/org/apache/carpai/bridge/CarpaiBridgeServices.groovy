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

        // 价格用途拆分：销售报价优先 CARPAI_SALES；演示数据未铺销售价时，仅在显式允许
        // （默认允许以保持本地兼容）下回退 PURCHASE 价格，并在响应中标记 priceFallback=true。
        boolean allowPurchaseFallback = !'N'.equalsIgnoreCase(parameters.allowPurchaseFallback?.toString())
        GenericValue price = findActiveProductPrice(productId, 'CARPAI_SALES', now)
        String pricePurpose = 'CARPAI_SALES'
        boolean priceFallback = false
        if (price == null && allowPurchaseFallback) {
            price = findActiveProductPrice(productId, 'PURCHASE', now)
            pricePurpose = 'PURCHASE'
            priceFallback = price != null
        }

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
                currencyUomId: 'CNY',
                pricePurpose : priceLock != null ? 'PRICE_LOCK' : pricePurpose,
                priceFallback: priceLock == null && priceFallback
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

private GenericValue findActiveProductPrice(String productId, String purposeId, Timestamp asOf) {
    return EntityQuery.use(delegator).from('ProductPrice')
            .where('productId', productId, 'currencyUomId', 'CNY',
                    'productPriceTypeId', 'DEFAULT_PRICE',
                    'productPricePurposeId', purposeId)
            .filterByDate(asOf, 'fromDate', 'thruDate')
            .orderBy('-fromDate')
            .queryFirst()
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

        String channelCode = null
        String channelCodeRaw = parameters.channelCode?.toString()?.trim()
        if (channelCodeRaw) {
            channelCode = normalizeChannelCode(channelCodeRaw)
            if (!channelCode) {
                return fail(422, 42243, 'channelCode 非法（需 1-20 位大写字母/数字/下划线/连字符）')
            }
        }
        String inventoryModeRaw = parameters.inventoryMode?.toString()?.trim()
        String inventoryMode = null
        if (inventoryModeRaw) {
            inventoryMode = inventoryModeRaw.toUpperCase(Locale.ROOT)
            if (!(inventoryMode in ['SHARED', 'DEDICATED'])) {
                return fail(422, 42201, 'inventoryMode 必须为 SHARED 或 DEDICATED')
            }
        }
        if (inventoryMode == 'DEDICATED' && !channelCode) {
            return fail(422, 42243, 'inventoryMode=DEDICATED 时必须提供 channelCode')
        }
        String effectiveInventoryMode = channelCode ? (inventoryMode ?: 'SHARED') : inventoryMode

        Map hashPayload = [
                channelOrderId : channelOrderId,
                storeId        : parameters.storeId,
                customer       : parameters.customer,
                currencyUomId  : parameters.currencyUomId,
                lines          : lines,
                totals         : totals,
                shippingAddress: parameters.shippingAddress,
                placedAt       : parameters.placedAt,
                note           : parameters.note
        ]
        if (channelCode) {
            hashPayload.put('channelCode', channelCode)
        }
        if (inventoryMode) {
            hashPayload.put('inventoryMode', inventoryMode)
        }
        String requestHash = sha256(canonical(hashPayload))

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
        if (channelCode) {
            delegator.makeValue('OrderAttribute', [
                    orderId        : orderId,
                    attrName       : 'CARPAI_CHANNEL_CODE',
                    attrValue      : channelCode,
                    attrDescription: 'CarpAI channel short code'
            ]).create()
        }
        if (effectiveInventoryMode) {
            delegator.makeValue('OrderAttribute', [
                    orderId        : orderId,
                    attrName       : 'CARPAI_INVENTORY_MODE',
                    attrValue      : effectiveInventoryMode,
                    attrDescription: 'CarpAI inventory consumption mode'
            ]).create()
        }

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

    // 先按 (商品, 仓) 排序去重后统一加事务级咨询锁，避免多订单并发扣减同一批次时超扣或死锁。
    // DEDICATED 模式只锁分配涉及的 (商品, 分配仓)，顺序固定为先库存锁、再分配桶锁。
    String channelCode = getOrderAttributeValue(orderId, 'CARPAI_CHANNEL_CODE')
    String inventoryMode = getOrderAttributeValue(orderId, 'CARPAI_INVENTORY_MODE') ?: 'SHARED'
    boolean dedicated = inventoryMode == 'DEDICATED'
    TreeSet<String> stockLockKeys = new TreeSet<String>()
    TreeSet<String> allocLockKeys = new TreeSet<String>()
    for (GenericValue item : orderItems) {
        String productId = item.getString('productId')
        if (!productId) {
            continue
        }
        if (dedicated && channelCode) {
            for (GenericValue allocation : listDedicatedAllocations(channelCode, productId)) {
                String allocFacilityId = allocation.getString('facilityId')
                stockLockKeys.add("carpai-deduct-stock:${productId}:${allocFacilityId}".toString())
                allocLockKeys.add("carpai-channel-alloc:${productId}:${allocFacilityId}".toString())
            }
            continue
        }
        stockLockKeys.add("carpai-deduct-stock:${productId}:${resolveSalesDeductionFacility(productId)}".toString())
        String fallbackFacilityId = resolveFinishedGoodsFacility(productId)
        if (fallbackFacilityId) {
            stockLockKeys.add("carpai-deduct-stock:${productId}:${fallbackFacilityId}".toString())
        }
    }
    for (String lockKey : stockLockKeys) {
        acquireAdvisoryLock(lockKey)
    }
    for (String lockKey : allocLockKeys) {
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
        String facilityId
        String fallbackFacilityId = null
        BigDecimal fallbackDeducted = BigDecimal.ZERO
        BigDecimal deducted
        BigDecimal shortQty
        String firstItemId = null
        if (dedicated) {
            // DEDICATED：仅按 FEFO 消耗匹配渠道的 ACTIVE 分配，仅从分配仓物理扣减，不回退 FG/无分配库存
            facilityId = resolveSalesDeductionFacility(productId)
            boolean facilityAssigned = false
            BigDecimal remaining = requested
            List<GenericValue> allocations = channelCode ? listDedicatedAllocations(channelCode, productId) : []
            for (GenericValue allocation : allocations) {
                if (remaining.signum() <= 0) {
                    break
                }
                String allocationId = allocation.getString('allocationId')
                String allocFacilityId = allocation.getString('facilityId')
                BigDecimal allocRemaining = allocationRemaining(allocation)
                if (allocRemaining.signum() <= 0) {
                    continue
                }
                BigDecimal want = remaining.min(allocRemaining)
                Map outcome = deductFacilityStock(productId, allocFacilityId, want, orderId, itemSeqId, deductionId)
                BigDecimal taken = want.subtract((BigDecimal) outcome.remaining)
                if (taken.signum() <= 0) {
                    continue
                }
                if (firstItemId == null) {
                    firstItemId = (String) outcome.firstInventoryItemId
                }
                if (!facilityAssigned) {
                    facilityId = allocFacilityId
                    facilityAssigned = true
                }
                String consumeKey = "${orderId}:${itemSeqId}:${allocationId}".toString()
                GenericValue existingConsume = EntityQuery.use(delegator).from('CarpaiChannelAllocationEntry')
                        .where('idempotencyKey', consumeKey).queryOne()
                if (existingConsume == null) {
                    BigDecimal newConsumed = (allocation.getBigDecimal('consumedQuantity') ?: BigDecimal.ZERO).add(taken)
                    BigDecimal newAllocRemaining = allocRemaining.subtract(taken)
                    allocation.set('consumedQuantity', newConsumed)
                    allocation.set('statusId', newAllocRemaining.signum() <= 0 ? 'CLOSED' : 'ACTIVE')
                    allocation.set('updatedDate', now)
                    allocation.store()
                    delegator.makeValue('CarpaiChannelAllocationEntry', [
                            entryId       : delegator.getNextSeqId('CarpaiChannelAllocationEntry'),
                            allocationId  : allocationId,
                            channelCode   : channelCode,
                            productId     : productId,
                            facilityId    : allocFacilityId,
                            entryType     : 'CONSUME',
                            quantity      : taken,
                            orderId       : orderId,
                            orderItemSeqId: itemSeqId,
                            requestId     : consumeKey,
                            idempotencyKey: consumeKey,
                            note          : "DEDICATED order consumption ${orderId}",
                            createdDate   : now
                    ]).create()
                }
                remaining = remaining.subtract(taken)
            }
            deducted = requested.subtract(remaining)
            shortQty = remaining
        } else {
            facilityId = resolveSalesDeductionFacility(productId)
            fallbackFacilityId = resolveFinishedGoodsFacility(productId)
            BigDecimal remaining = requested
            // 主扣减仓：商品仓镜像仓（GW）
            Map primaryOutcome = deductFacilityStock(productId, facilityId, remaining, orderId, itemSeqId, deductionId)
            firstItemId = (String) primaryOutcome.firstInventoryItemId
            remaining = (BigDecimal) primaryOutcome.remaining
            // 商品仓可用不足时，从对应成品仓（FG）补扣（硬扣减仍由 OFBiz 唯一执行）
            if (remaining.signum() > 0 && fallbackFacilityId && fallbackFacilityId != facilityId) {
                Map fallbackOutcome = deductFacilityStock(productId, fallbackFacilityId, remaining, orderId, itemSeqId, deductionId)
                fallbackDeducted = remaining.subtract((BigDecimal) fallbackOutcome.remaining)
                if (firstItemId == null) {
                    firstItemId = (String) fallbackOutcome.firstInventoryItemId
                }
                remaining = (BigDecimal) fallbackOutcome.remaining
            }
            deducted = requested.subtract(remaining)
            shortQty = remaining
        }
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

String getOrderAttributeValue(String orderId, String attrName) {
    GenericValue attr = EntityQuery.use(delegator).from('OrderAttribute')
            .where('orderId', orderId, 'attrName', attrName).queryOne()
    return attr?.getString('attrValue')
}

/** DEDICATED 消耗候选批次：仅匹配渠道 + 商品的 ACTIVE 批次，按 createdDate、allocationId 升序（FEFO）。 */
List<GenericValue> listDedicatedAllocations(String channelCode, String productId) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
            .where('channelCode', channelCode, 'productId', productId).queryList()
            .findAll { GenericValue row ->
                row.getString('statusId') == 'ACTIVE' && allocationRemaining(row).signum() > 0
            }
    rows.sort { GenericValue a, GenericValue b ->
        def ta = a.getTimestamp('createdDate')
        def tb = b.getTimestamp('createdDate')
        long ca = ta == null ? 0L : ta.getTime()
        long cb = tb == null ? 0L : tb.getTime()
        if (ca != cb) {
            return ca < cb ? -1 : 1
        }
        String ia = a.getString('allocationId') ?: ''
        String ib = b.getString('allocationId') ?: ''
        if (ia == ib) {
            return 0
        }
        if (ia.isLong() && ib.isLong()) {
            return Long.compare(Long.parseLong(ia), Long.parseLong(ib))
        }
        return ia.compareTo(ib)
    }
    return rows
}

/** 重建 DEDICATED 订单的渠道分配消耗摘要（CONSUME 流水聚合）；SHARED 订单返回 null。 */
Map buildOrderChannelAllocationSummary(GenericValue deduction) {
    String orderId = deduction.getString('orderId')
    String mode = getOrderAttributeValue(orderId, 'CARPAI_INVENTORY_MODE')
    if (mode != 'DEDICATED') {
        return null
    }
    String channelCode = getOrderAttributeValue(orderId, 'CARPAI_CHANNEL_CODE')
    if (!channelCode) {
        return null
    }
    List<GenericValue> entries = EntityQuery.use(delegator).from('CarpaiChannelAllocationEntry')
            .where('orderId', orderId, 'entryType', 'CONSUME').queryList()
    Map<String, Map> byAllocation = new TreeMap<String, Map>()
    BigDecimal consumedTotal = BigDecimal.ZERO
    for (GenericValue entry : entries) {
        String allocationId = entry.getString('allocationId')
        BigDecimal qty = entry.getBigDecimal('quantity') ?: BigDecimal.ZERO
        Map bucket = byAllocation.get(allocationId)
        if (bucket == null) {
            bucket = [
                    allocationId    : allocationId,
                    facilityId      : entry.getString('facilityId'),
                    consumedQuantity: BigDecimal.ZERO
            ]
            byAllocation.put(allocationId, bucket)
        }
        bucket.consumedQuantity = ((BigDecimal) bucket.consumedQuantity).add(qty)
        consumedTotal = consumedTotal.add(qty)
    }
    return [
            channelCode     : channelCode,
            inventoryMode   : 'DEDICATED',
            consumedTotal   : consumedTotal,
            shortageQuantity: deduction.getBigDecimal('totalShortage') ?: BigDecimal.ZERO,
            allocations     : new ArrayList<Map>(byAllocation.values())
    ]
}

/** 构造销售出库扣减响应文档；重放时从明细表重建，保证同一订单返回一致结果。 */
Map buildSalesDeductionDocument(GenericValue deduction, boolean replay) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiSalesDeductionItem')
            .where('deductionId', deduction.getString('deductionId'))
            .orderBy('deductionItemId').queryList()
    List<Map> items = []
    for (GenericValue row : rows) {
        items.add([
                deductionItemId         : row.getString('deductionItemId'),
                deductionId             : row.getString('deductionId'),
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
    Map doc = [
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
    Map channelAllocation = buildOrderChannelAllocationSummary(deduction)
    if (channelAllocation != null) {
        doc.put('channelAllocation', channelAllocation)
    }
    return doc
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

// ===================== Task 4: 渠道库存分配桶（CarpaiChannelAllocation / Entry） =====================

String normalizeChannelCode(Object raw) {
    if (raw == null) {
        return null
    }
    String code = raw.toString().trim().toUpperCase(Locale.ROOT)
    if (!(code ==~ /^[A-Z0-9][A-Z0-9_-]{0,19}$/)) {
        return null
    }
    return code
}

BigDecimal parseAllocationQuantity(Object raw) {
    if (raw == null) {
        return null
    }
    String text = raw.toString().trim()
    if (!text) {
        return null
    }
    try {
        return new BigDecimal(text)
    } catch (Exception ignored) {
        return null
    }
}

BigDecimal allocationRemaining(GenericValue allocation) {
    BigDecimal quantity = allocation.getBigDecimal('quantity') ?: BigDecimal.ZERO
    BigDecimal consumed = allocation.getBigDecimal('consumedQuantity') ?: BigDecimal.ZERO
    BigDecimal released = allocation.getBigDecimal('releasedQuantity') ?: BigDecimal.ZERO
    return quantity.subtract(consumed).subtract(released)
}

/** 汇总某商品+仓的有效分配余量；channelCode 为空时汇总所有渠道。 */
BigDecimal sumAllocatedRemaining(String productId, String facilityId, String channelCode) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
            .where('productId', productId, 'facilityId', facilityId)
            .queryList()
    BigDecimal sum = BigDecimal.ZERO
    for (GenericValue row : rows) {
        if (row.getString('statusId') != 'ACTIVE') {
            continue
        }
        if (channelCode && row.getString('channelCode') != channelCode) {
            continue
        }
        BigDecimal remaining = allocationRemaining(row)
        if (remaining.signum() > 0) {
            sum = sum.add(remaining)
        }
    }
    return sum
}

Map buildChannelAllocationDocument(GenericValue allocation, boolean replay) {
    return [
            allocationId     : allocation.getString('allocationId'),
            requestId        : allocation.getString('requestId'),
            channelCode      : allocation.getString('channelCode'),
            productId        : allocation.getString('productId'),
            facilityId       : allocation.getString('facilityId'),
            quantity         : allocation.getBigDecimal('quantity'),
            consumedQuantity : allocation.getBigDecimal('consumedQuantity') ?: BigDecimal.ZERO,
            releasedQuantity : allocation.getBigDecimal('releasedQuantity') ?: BigDecimal.ZERO,
            remainingQuantity: allocationRemaining(allocation),
            statusId         : allocation.getString('statusId'),
            note             : allocation.getString('note'),
            createdDate      : rfc3339(allocation.getTimestamp('createdDate')),
            idempotentReplay : replay
    ]
}

/** O1: 创建渠道库存分配（不改变物理 onHand；自由可分配 = facilityAtp - 所有渠道 ACTIVE 余量）。 */
Map carpaiCreateChannelAllocation() {
    try {
        String channelCode = normalizeChannelCode(parameters.channelCode)
        if (!channelCode) {
            return fail(422, 42243, '渠道码非法（需 1-20 位大写字母/数字/下划线/连字符）')
        }
        String headerKey = parameters.get('Idempotency-Key')?.toString()?.trim()
        String requestId = parameters.requestId?.toString()?.trim() ?: headerKey
        if (!requestId) {
            return fail(422, 42201, 'requestId 不能为空（幂等键）')
        }
        if (headerKey && requestId != headerKey) {
            return fail(422, 42202, 'Idempotency-Key 与 requestId 不一致')
        }
        if (requestId.length() > 80) {
            return fail(422, 42243, 'requestId 长度不能超过 80')
        }
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42201, 'productId 不能为空')
        }
        BigDecimal quantity = parseAllocationQuantity(parameters.quantity)
        if (quantity == null || quantity.signum() <= 0) {
            return fail(422, 42243, 'quantity 必须为大于 0 的数字')
        }
        String facilityId = parameters.facilityId?.toString()?.trim() ?: resolveSalesDeductionFacility(productId)
        if (facilityId.length() > 20) {
            return fail(422, 42243, "facilityId 非法: ${facilityId}")
        }

        // 幂等重放优先于库存校验（历史已分配记录即使当前 ATP 变化也可重放）
        acquireAdvisoryLock('carpai-channel-req:' + requestId)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('requestId', requestId).queryOne()
        if (existing != null) {
            boolean same = existing.getString('channelCode') == channelCode
                    && existing.getString('productId') == productId
                    && existing.getString('facilityId') == facilityId
                    && existing.getBigDecimal('quantity').compareTo(quantity) == 0
            if (!same) {
                return fail(409, 40901, "幂等键冲突：requestId=${requestId} 的分配内容不一致")
            }
            return ok(buildChannelAllocationDocument(existing, true), 200)
        }

        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(422, 42243, "商品不存在: ${productId}")
        }
        if (!EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne()) {
            return fail(422, 42243, "仓库不存在: ${facilityId}")
        }

        // 固定锁顺序：先仓库存锁，再分配桶锁（与销售扣减/DEDICATED 消耗一致，防死锁）
        acquireAdvisoryLock("carpai-deduct-stock:${productId}:${facilityId}")
        acquireAdvisoryLock("carpai-channel-alloc:${productId}:${facilityId}")

        Map invResult = dispatcher.runSync('getInventoryAvailableByFacility', [
                productId : productId,
                facilityId: facilityId,
                userLogin : parameters.userLogin
        ])
        if (ServiceUtil.isError(invResult)) {
            return fail(500, 50001, ServiceUtil.getErrorMessage(invResult))
        }
        BigDecimal facilityAtp = (BigDecimal) (invResult.get('availableToPromiseTotal') ?: BigDecimal.ZERO)
        BigDecimal allocatedAll = sumAllocatedRemaining(productId, facilityId, null)
        BigDecimal freeToAllocate = facilityAtp.subtract(allocatedAll)
        if (freeToAllocate.signum() < 0) {
            return fail(422, 42244,
                    "自由可分配库存为负（数据异常）：facilityId=${facilityId}，ATP ${facilityAtp.stripTrailingZeros().toPlainString()}，已分配 ${allocatedAll.stripTrailingZeros().toPlainString()}")
        }
        if (freeToAllocate < quantity) {
            return fail(422, 42244,
                    "渠道可分配库存不足：facilityId=${facilityId}，自由可分配 ${freeToAllocate.stripTrailingZeros().toPlainString()}，请求 ${quantity.stripTrailingZeros().toPlainString()}")
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        String allocationId = delegator.getNextSeqId('CarpaiChannelAllocation')
        delegator.makeValue('CarpaiChannelAllocation', [
                allocationId      : allocationId,
                requestId         : requestId,
                channelCode       : channelCode,
                productId         : productId,
                facilityId        : facilityId,
                quantity          : quantity,
                consumedQuantity  : BigDecimal.ZERO,
                releasedQuantity  : BigDecimal.ZERO,
                statusId          : 'ACTIVE',
                note              : parameters.note?.toString(),
                createdByUserLogin: userLoginId,
                createdDate       : now,
                updatedDate       : now
        ]).create()
        delegator.makeValue('CarpaiChannelAllocationEntry', [
                entryId       : delegator.getNextSeqId('CarpaiChannelAllocationEntry'),
                allocationId  : allocationId,
                channelCode   : channelCode,
                productId     : productId,
                facilityId    : facilityId,
                entryType     : 'ALLOCATE',
                quantity      : quantity,
                requestId     : requestId,
                idempotencyKey: "allocate:${requestId}".toString(),
                note          : parameters.note?.toString(),
                createdDate   : now
        ]).create()
        GenericValue created = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('allocationId', allocationId).queryOne()
        return ok(buildChannelAllocationDocument(created, false), 201)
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

/** O2: 查询渠道分配列表（按 channelCode + 可选 productId/facilityId/statusId 过滤，limit 默认 50 最大 200）。 */
Map carpaiListChannelAllocations() {
    try {
        String channelCode = normalizeChannelCode(parameters.channelCode)
        if (!channelCode) {
            return fail(422, 42243, '渠道码非法（需 1-20 位大写字母/数字/下划线/连字符）')
        }
        String statusId = parameters.statusId?.toString()?.trim()
        if (statusId && !(statusId in ['ACTIVE', 'CLOSED'])) {
            return fail(422, 42243, 'statusId 必须为 ACTIVE/CLOSED')
        }
        int limit = 50
        String limitRaw = parameters.limit?.toString()?.trim()
        if (limitRaw) {
            try {
                limit = Integer.parseInt(limitRaw)
            } catch (Exception ignored) {
                return fail(422, 42243, 'limit 必须为 1-200 的整数')
            }
            if (limit < 1 || limit > 200) {
                return fail(422, 42243, 'limit 必须为 1-200 的整数')
            }
        }
        String productId = parameters.productId?.toString()?.trim()
        String facilityId = parameters.facilityId?.toString()?.trim()
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('channelCode', channelCode)
                .orderBy('createdDate', 'allocationId')
                .queryList()
                .findAll { GenericValue row ->
                    (!productId || row.getString('productId') == productId)
                            && (!facilityId || row.getString('facilityId') == facilityId)
                            && (!statusId || row.getString('statusId') == statusId)
                }
        int total = rows.size()
        List<Map> items = []
        for (GenericValue row : rows.take(limit)) {
            items.add(buildChannelAllocationDocument(row, false))
        }
        return ok([items: items, total: total], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** O3: 释放渠道库存分配（幂等键 release:allocationId:requestId；余量归零置 CLOSED）。 */
Map carpaiReleaseChannelAllocation() {
    try {
        String channelCode = normalizeChannelCode(parameters.channelCode)
        if (!channelCode) {
            return fail(422, 42243, '渠道码非法（需 1-20 位大写字母/数字/下划线/连字符）')
        }
        String allocationId = parameters.allocationId?.toString()?.trim()
        if (!allocationId) {
            return fail(422, 42201, 'allocationId 不能为空')
        }
        String headerKey = parameters.get('Idempotency-Key')?.toString()?.trim()
        String requestId = parameters.requestId?.toString()?.trim() ?: headerKey
        if (!requestId) {
            return fail(422, 42201, 'requestId 不能为空（幂等键）')
        }
        if (headerKey && requestId != headerKey) {
            return fail(422, 42202, 'Idempotency-Key 与 requestId 不一致')
        }
        if (requestId.length() > 80) {
            return fail(422, 42243, 'requestId 长度不能超过 80')
        }
        boolean quantityProvided = parameters.quantity != null && parameters.quantity.toString().trim()
        BigDecimal requestedQty = null
        if (quantityProvided) {
            requestedQty = parseAllocationQuantity(parameters.quantity)
            if (requestedQty == null || requestedQty.signum() <= 0) {
                return fail(422, 42243, 'quantity 必须为大于 0 的数字')
            }
        }

        acquireAdvisoryLock('carpai-channel-req:' + requestId)
        GenericValue allocation = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('allocationId', allocationId).queryOne()
        if (allocation == null || allocation.getString('channelCode') != channelCode) {
            return fail(404, 40420, "渠道库存分配批次不存在: ${allocationId}")
        }
        String productId = allocation.getString('productId')
        String facilityId = allocation.getString('facilityId')
        String idempotencyKey = "release:${allocationId}:${requestId}".toString()
        GenericValue existingEntry = EntityQuery.use(delegator).from('CarpaiChannelAllocationEntry')
                .where('idempotencyKey', idempotencyKey).queryOne()
        if (existingEntry != null) {
            boolean same = existingEntry.getString('allocationId') == allocationId
                    && existingEntry.getString('channelCode') == channelCode
                    && existingEntry.getString('productId') == productId
                    && existingEntry.getString('facilityId') == facilityId
                    && (!quantityProvided || existingEntry.getBigDecimal('quantity').compareTo(requestedQty) == 0)
            if (!same) {
                return fail(409, 40901, "幂等键冲突：requestId=${requestId} 的释放内容不一致")
            }
            return ok(buildChannelAllocationDocument(allocation, true), 200)
        }

        // 固定锁顺序：先仓库存锁，再分配桶锁
        acquireAdvisoryLock("carpai-deduct-stock:${productId}:${facilityId}")
        acquireAdvisoryLock("carpai-channel-alloc:${productId}:${facilityId}")
        allocation = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('allocationId', allocationId).queryOne()
        if (allocation == null || allocation.getString('channelCode') != channelCode) {
            return fail(404, 40420, "渠道库存分配批次不存在: ${allocationId}")
        }
        if (allocation.getString('statusId') == 'CLOSED') {
            return fail(409, 40909, "分配批次已关闭，不允许释放: ${allocationId}")
        }
        BigDecimal remaining = allocationRemaining(allocation)
        if (remaining.signum() <= 0) {
            return fail(409, 40909, "分配批次无可释放余量: ${allocationId}")
        }
        BigDecimal releaseQty = requestedQty ?: remaining
        if (releaseQty > remaining) {
            return fail(422, 42245,
                    "释放数量超过可释放余量：剩余 ${remaining.stripTrailingZeros().toPlainString()}，请求 ${releaseQty.stripTrailingZeros().toPlainString()}")
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        BigDecimal newReleased = (allocation.getBigDecimal('releasedQuantity') ?: BigDecimal.ZERO).add(releaseQty)
        BigDecimal newRemaining = remaining.subtract(releaseQty)
        allocation.set('releasedQuantity', newReleased)
        allocation.set('statusId', newRemaining.signum() <= 0 ? 'CLOSED' : 'ACTIVE')
        allocation.set('updatedDate', now)
        allocation.store()

        delegator.makeValue('CarpaiChannelAllocationEntry', [
                entryId       : delegator.getNextSeqId('CarpaiChannelAllocationEntry'),
                allocationId  : allocationId,
                channelCode   : channelCode,
                productId     : productId,
                facilityId    : facilityId,
                entryType     : 'RELEASE',
                quantity      : releaseQty,
                requestId     : requestId,
                idempotencyKey: idempotencyKey,
                note          : parameters.note?.toString(),
                createdDate   : now
        ]).create()
        return ok(buildChannelAllocationDocument(allocation, false), 201)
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

/** O4: 渠道分仓库存/可售快照（自由可分配 = atp - 所有渠道 ACTIVE 余量；sellable 按模式与缓冲）。 */
Map carpaiGetChannelInventory() {
    try {
        String channelCode = normalizeChannelCode(parameters.channelCode)
        if (!channelCode) {
            return fail(422, 42243, '渠道码非法（需 1-20 位大写字母/数字/下划线/连字符）')
        }
        String productId = parameters.productId?.toString()?.trim()
        if (!productId) {
            return fail(422, 42201, 'productId 不能为空')
        }
        if (!EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        BigDecimal buffer = BigDecimal.ZERO
        String bufferRaw = parameters.buffer?.toString()?.trim()
        if (bufferRaw) {
            buffer = parseAllocationQuantity(parameters.buffer)
            if (buffer == null || buffer.signum() < 0) {
                return fail(422, 42243, 'buffer 必须为不小于 0 的数字')
            }
        }
        String requestedMode = parameters.inventoryMode?.toString()?.trim()?.toUpperCase(Locale.ROOT)
        if (requestedMode && !(requestedMode in ['SHARED', 'DEDICATED'])) {
            return fail(422, 42243, 'inventoryMode 必须为 SHARED/DEDICATED')
        }
        List<GenericValue> channelAllocations = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('channelCode', channelCode, 'productId', productId)
                .queryList()
        boolean hasChannelAllocation = channelAllocations.any { GenericValue row ->
            row.getString('statusId') == 'ACTIVE' && allocationRemaining(row).signum() > 0
        }
        String modeHint = requestedMode ?: (hasChannelAllocation ? 'DEDICATED' : 'SHARED')

        String requestedFacility = parameters.facilityId?.toString()?.trim()
        List<String> facilities = []
        if (requestedFacility) {
            if (!EntityQuery.use(delegator).from('Facility').where('facilityId', requestedFacility).queryOne()) {
                return fail(422, 42243, "仓库不存在: ${requestedFacility}")
            }
            facilities.add(requestedFacility)
        } else {
            String goodsFacility = resolveSalesDeductionFacility(productId)
            if (goodsFacility) {
                facilities.add(goodsFacility)
            }
            String fgFacility = resolveFinishedGoodsFacility(productId)
            if (fgFacility && !facilities.contains(fgFacility)) {
                facilities.add(fgFacility)
            }
            for (GenericValue allocation : channelAllocations) {
                String fid = allocation.getString('facilityId')
                if (fid && !facilities.contains(fid)) {
                    facilities.add(fid)
                }
            }
            List<GenericValue> invItems = EntityQuery.use(delegator).from('InventoryItem')
                    .where('productId', productId).queryList()
            for (GenericValue invItem : invItems) {
                String fid = invItem.getString('facilityId')
                if (fid && !facilities.contains(fid)) {
                    facilities.add(fid)
                }
            }
        }

        List<Map> rows = []
        for (String facilityId : facilities) {
            Map balance = facilityBalance(productId, facilityId)
            BigDecimal onHand = (BigDecimal) (balance.get('onHand') ?: BigDecimal.ZERO)
            BigDecimal atp = (BigDecimal) (balance.get('availableToPromise') ?: BigDecimal.ZERO)
            BigDecimal allocatedRemaining = sumAllocatedRemaining(productId, facilityId, channelCode)
            BigDecimal allocatedAll = sumAllocatedRemaining(productId, facilityId, null)
            BigDecimal otherAllocated = allocatedAll.subtract(allocatedRemaining)
            BigDecimal freeToAllocate = atp.subtract(allocatedAll)
            BigDecimal sellableBase = modeHint == 'DEDICATED' ? allocatedRemaining : freeToAllocate
            BigDecimal sellable = sellableBase.subtract(buffer)
            if (sellable.signum() < 0) {
                sellable = BigDecimal.ZERO
            }
            rows.add([
                    facilityId       : facilityId,
                    onHand           : onHand,
                    atp              : atp,
                    allocatedRemaining: allocatedRemaining,
                    otherAllocated   : otherAllocated,
                    freeToAllocate   : freeToAllocate,
                    sellable         : sellable
            ])
        }
        return ok([
                channelCode      : channelCode,
                productId        : productId,
                inventoryModeHint: modeHint,
                buffer           : buffer,
                facilities       : rows
        ], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * O6: 渠道只读对账快照（Task 6）。返回分配头/流水、DEDICATED 订单销售扣减与相关库存余额，
 * 不做任何写操作；差异分类在 Medusa 侧 reconcileSummary 纯函数中完成。
 */
Map carpaiReconcileChannel() {
    try {
        String channelCode = normalizeChannelCode(parameters.channelCode)
        if (!channelCode) {
            return fail(422, 42243, '渠道码非法（需 1-20 位大写字母/数字/下划线/连字符）')
        }
        String productFilter = parameters.productId?.toString()?.trim()
        Timestamp now = UtilDateTime.nowTimestamp()

        List<GenericValue> allocationRows = EntityQuery.use(delegator).from('CarpaiChannelAllocation')
                .where('channelCode', channelCode)
                .orderBy('createdDate', 'allocationId')
                .queryList()
                .findAll { GenericValue row ->
                    !productFilter || row.getString('productId') == productFilter
                }
        Set<String> allocationIds = new TreeSet<String>()
        List<Map> allocations = []
        for (GenericValue row : allocationRows) {
            allocationIds.add(row.getString('allocationId'))
            allocations.add(buildChannelAllocationDocument(row, false))
        }

        List<GenericValue> entryRows = EntityQuery.use(delegator).from('CarpaiChannelAllocationEntry')
                .where('channelCode', channelCode)
                .orderBy('createdDate', 'entryId')
                .queryList()
        List<Map> entries = []
        for (GenericValue entry : entryRows) {
            if (!allocationIds.contains(entry.getString('allocationId'))) {
                continue
            }
            entries.add([
                    entryId       : entry.getString('entryId'),
                    allocationId  : entry.getString('allocationId'),
                    channelCode   : entry.getString('channelCode'),
                    productId     : entry.getString('productId'),
                    facilityId    : entry.getString('facilityId'),
                    entryType     : entry.getString('entryType'),
                    quantity      : entry.getBigDecimal('quantity'),
                    orderId       : entry.getString('orderId'),
                    orderItemSeqId: entry.getString('orderItemSeqId'),
                    requestId     : entry.getString('requestId'),
                    idempotencyKey: entry.getString('idempotencyKey'),
                    createdDate   : rfc3339(entry.getTimestamp('createdDate'))
            ])
        }

        List<GenericValue> channelOrderAttrs = EntityQuery.use(delegator).from('OrderAttribute')
                .where('attrName', 'CARPAI_CHANNEL_CODE', 'attrValue', channelCode)
                .queryList()
        List<Map> deductions = []
        for (GenericValue attr : channelOrderAttrs) {
            String orderId = attr.getString('orderId')
            if (!orderId || getOrderAttributeValue(orderId, 'CARPAI_INVENTORY_MODE') != 'DEDICATED') {
                continue
            }
            GenericValue deduction = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
                    .where('orderId', orderId).queryOne()
            if (deduction == null) {
                List<GenericValue> orderItems = EntityQuery.use(delegator).from('OrderItem')
                        .where('orderId', orderId, 'orderItemTypeId', 'PRODUCT_ORDER_ITEM')
                        .orderBy('orderItemSeqId').queryList()
                for (GenericValue orderItem : orderItems) {
                    String productId = orderItem.getString('productId')
                    if (productFilter && productId != productFilter) {
                        continue
                    }
                    BigDecimal requested = orderItem.getBigDecimal('quantity') ?: BigDecimal.ZERO
                    deductions.add([
                            orderId         : orderId,
                            orderItemSeqId  : orderItem.getString('orderItemSeqId'),
                            productId       : productId,
                            facilityId      : resolveSalesDeductionFacility(productId),
                            requestedQuantity: requested,
                            deductedQuantity: BigDecimal.ZERO,
                            shortQuantity   : requested,
                            missingDeduction: true
                    ])
                }
                continue
            }
            List<GenericValue> deductionItems = EntityQuery.use(delegator).from('CarpaiSalesDeductionItem')
                    .where('deductionId', deduction.getString('deductionId'))
                    .orderBy('deductionItemId').queryList()
            for (GenericValue item : deductionItems) {
                String productId = item.getString('productId')
                if (productFilter && productId != productFilter) {
                    continue
                }
                deductions.add([
                        orderId          : orderId,
                        deductionId      : deduction.getString('deductionId'),
                        orderItemSeqId   : item.getString('orderItemSeqId'),
                        productId        : productId,
                        facilityId       : item.getString('facilityId'),
                        requestedQuantity: item.getBigDecimal('requestedQuantity'),
                        deductedQuantity : item.getBigDecimal('deductedQuantity'),
                        shortQuantity    : item.getBigDecimal('shortQuantity'),
                        deductionStatusId: deduction.getString('statusId')
                ])
            }
        }

        TreeSet<String> pairKeys = new TreeSet<String>()
        Map<String, List<String>> pairs = [:]
        for (Map allocation : allocations) {
            String key = "${allocation.productId}|${allocation.facilityId}".toString()
            if (!pairs.containsKey(key)) {
                pairs.put(key, [allocation.productId as String, allocation.facilityId as String])
            }
        }
        for (Map deduction : deductions) {
            String productId = deduction.productId as String
            String facilityId = deduction.facilityId as String
            if (productId && facilityId) {
                String key = "${productId}|${facilityId}".toString()
                if (!pairs.containsKey(key)) {
                    pairs.put(key, [productId, facilityId])
                }
            }
        }
        pairKeys.addAll(pairs.keySet())
        List<Map> inventory = []
        for (String key : pairKeys) {
            List<String> pair = pairs.get(key)
            String productId = pair[0]
            String facilityId = pair[1]
            Map balance = facilityBalance(productId, facilityId)
            BigDecimal onHand = (BigDecimal) (balance.get('onHand') ?: BigDecimal.ZERO)
            BigDecimal atp = (BigDecimal) (balance.get('availableToPromise') ?: BigDecimal.ZERO)
            BigDecimal allocatedRemaining = sumAllocatedRemaining(productId, facilityId, channelCode)
            BigDecimal allocatedAll = sumAllocatedRemaining(productId, facilityId, null)
            BigDecimal freeToAllocate = atp.subtract(allocatedAll)
            inventory.add([
                    productId         : productId,
                    facilityId        : facilityId,
                    onHand            : onHand,
                    atp               : atp,
                    allocatedRemaining: allocatedRemaining,
                    otherAllocated    : allocatedAll.subtract(allocatedRemaining),
                    freeToAllocate    : freeToAllocate
            ])
        }

        return ok([
                channelCode: channelCode,
                generatedAt: rfc3339(now),
                allocations: allocations,
                entries    : entries,
                deductions : deductions,
                inventory  : inventory
        ], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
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
