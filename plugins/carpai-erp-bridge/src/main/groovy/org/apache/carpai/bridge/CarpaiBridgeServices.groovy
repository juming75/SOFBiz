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

Map carpaiGetPrice() {
    try {
        String productId = parameters.productId
        GenericValue product = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).queryOne()
        if (product == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }

        Timestamp now = UtilDateTime.nowTimestamp()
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

Map carpaiCreateOrder() {
    try {
        String channelOrderId = parameters.channelOrderId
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

        GenericValue existingOrder = EntityQuery.use(delegator).from('OrderHeader')
                .where('externalId', channelOrderId).queryFirst()
        if (existingOrder != null) {
            GenericValue existingHash = EntityQuery.use(delegator).from('OrderAttribute')
                    .where('orderId', existingOrder.getString('orderId'),
                            'attrName', 'CARPAI_REQUEST_HASH').queryOne()
            if (existingHash != null && requestHash != existingHash.getString('attrValue')) {
                return fail(409, 40901, '幂等键冲突：相同 channelOrderId 的请求内容不一致')
            }
            return ok([
                    ofbizOrderId  : existingOrder.getString('orderId'),
                    channelOrderId: channelOrderId,
                    status        : existingOrder.getString('statusId') ?: 'ORDER_CREATED',
                    acceptedAt    : rfc3339(existingOrder.getTimestamp('orderDate')),
                    warnings      : []
            ], 200)
        }

        String partyId = resolveCustomerPartyId((Map) parameters.customer)
        if (!partyId) {
            return fail(422, 42203, '客户不存在：请提供有效 partyId 或已注册邮箱')
        }
        String storeId = parameters.storeId
        GenericValue productStore = EntityQuery.use(delegator).from('ProductStore')
                .where('productStoreId', storeId).queryOne()
        if (productStore == null) {
            return fail(422, 42203, "店铺不存在: ${storeId}")
        }

        for (Object rawLine : lines) {
            Map line = (Map) rawLine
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
        if (parameters.shippingAddress != null) {
            warnings.add('shippingAddress 暂未写入 OrderContactMech')
        }
        return ok([
                ofbizOrderId  : orderId,
                channelOrderId: channelOrderId,
                status        : 'ORDER_CREATED',
                acceptedAt    : rfc3339(placedAt),
                warnings      : warnings
        ], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiBridgeServices')
        return fail(500, 50001, e.getMessage())
    }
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
    return [code: 0, message: 'ok', httpResponseStatus: httpStatus, data: data]
}

Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

String money(BigDecimal amount) {
    return amount.setScale(2, RoundingMode.HALF_UP).toPlainString()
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
