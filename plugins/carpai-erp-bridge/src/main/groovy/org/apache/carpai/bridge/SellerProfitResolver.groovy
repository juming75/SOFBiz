package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerProfitSupport.CATEGORY_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.CHANNEL_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.MARKET_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.SCOPE_LEVEL
import static org.apache.carpai.bridge.SellerProfitSupport.componentOrder
import static org.apache.carpai.bridge.SellerProfitSupport.isEffective
import static org.apache.carpai.bridge.SellerProfitSupport.mapCountryToMarket
import static org.apache.carpai.bridge.SellerProfitSupport.scale2
import java.math.RoundingMode
import java.sql.Timestamp
import java.text.SimpleDateFormat
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1a 利润瀑布的订单上下文与费率解析器。
 */
class SellerProfitResolver {

    private final Delegator delegator

    SellerProfitResolver(Delegator delegator) {
        this.delegator = delegator
    }

    /** 按范围优先级解析费率；返回 [rate: GenericValue|null, missingReason: String|null]。 */
    Map resolveRateForScope(String rateTypeId, String productId, String categoryCode, String channelCode,
                            String marketCode, String hsCode, Timestamp asOf) {
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiCostRate')
                .where('rateTypeId', rateTypeId, 'statusId', 'ACTIVE').queryList()
        List<GenericValue> matched = rows.findAll { GenericValue row ->
            if (!isEffective(row, asOf)) {
                return false
            }
            String scopeType = row.getString('scopeType')
            boolean scopeOk
            switch (scopeType) {
                case 'PRODUCT_MKT_CH':
                    scopeOk = productId != null && row.getString('productId') == productId &&
                            marketCode != null && row.getString('marketCode') == marketCode &&
                            channelCode != null && row.getString('channelCode') == channelCode
                    break
                case 'PRODUCT_MKT':
                    scopeOk = productId != null && row.getString('productId') == productId &&
                            marketCode != null && row.getString('marketCode') == marketCode
                    break
                case 'PRODUCT':
                    scopeOk = productId != null && row.getString('productId') == productId
                    break
                case 'CATEGORY_MKT_CH':
                    scopeOk = categoryCode != null && row.getString('categoryCode') == categoryCode &&
                            marketCode != null && row.getString('marketCode') == marketCode &&
                            channelCode != null && row.getString('channelCode') == channelCode
                    break
                case 'CATEGORY_MKT':
                    scopeOk = categoryCode != null && row.getString('categoryCode') == categoryCode &&
                            marketCode != null && row.getString('marketCode') == marketCode
                    break
                case 'CATEGORY':
                    scopeOk = categoryCode != null && row.getString('categoryCode') == categoryCode
                    break
                default:
                    scopeOk = false
            }
            if (!scopeOk) {
                return false
            }
            if (rateTypeId == 'DUTY') {
                if (marketCode == null || row.getString('marketCode') != marketCode) {
                    return false
                }
                if (hsCode != null) {
                    return row.getString('hsCode') == hsCode
                }
                // 商品无 HS 编码时允许按品类级 DUTY 费率的 hsCode 缺省匹配
                return scopeType.startsWith('CATEGORY') && row.getString('hsCode') != null
            }
            return true
        }
        if (matched.isEmpty()) {
            String reason = 'RATE_MISSING'
            if (rateTypeId == 'DUTY') {
                if (marketCode == null) {
                    reason = 'MARKET_CODE_MISSING'
                } else if (hsCode == null) {
                    reason = 'HS_CODE_MISSING'
                }
            }
            return [rate: null, missingReason: reason]
        }
        matched.sort { GenericValue a, GenericValue b ->
            int levelCompare = (SCOPE_LEVEL[a.getString('scopeType')] ?: 99) <=>
                    (SCOPE_LEVEL[b.getString('scopeType')] ?: 99)
            if (levelCompare != 0) {
                return levelCompare
            }
            Timestamp aFrom = a.getTimestamp('effectiveFrom')
            Timestamp bFrom = b.getTimestamp('effectiveFrom')
            return bFrom <=> aFrom
        }
        return [rate: matched.first(), missingReason: null]
    }

    /** 返回 1 源币种可兑换多少目标币种；同币种返回 1；缺汇率返回 null。 */
    BigDecimal resolveFxRate(String fromCurrency, String toCurrency, Timestamp asOf) {
        if (!fromCurrency || !toCurrency || fromCurrency == toCurrency) {
            return BigDecimal.ONE
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiFxRate')
                .where('fromCurrencyUomId', fromCurrency, 'toCurrencyUomId', toCurrency, 'statusId', 'ACTIVE')
                .orderBy('-effectiveFrom').queryList()
        GenericValue hit = rows.find { GenericValue row -> isEffective(row, asOf) }
        return hit?.getBigDecimal('conversionRate')
    }

    String summaryBucket(GenericValue row, String groupBy, Timestamp orderDate, Map<String, String> categoryCache) {
        switch (groupBy) {
            case 'day':
                return new SimpleDateFormat('yyyy-MM-dd', Locale.ROOT).format(orderDate)
            case 'product':
                return row.getString('productId') ?: '_UNKNOWN_'
            case 'category':
                String productId = row.getString('productId')
                if (!categoryCache.containsKey(productId)) {
                    GenericValue product = EntityQuery.use(delegator).from('Product')
                            .where('productId', productId).queryOne()
                    categoryCache[productId] = resolveCategoryCode(productId, product) ?: '_UNKNOWN_'
                }
                return categoryCache[productId]
            case 'channel':
                return row.getString('channelCode') ?: '_UNKNOWN_'
            case 'market':
                return row.getString('marketCode') ?: '_UNKNOWN_'
            default:
                return '_UNKNOWN_'
        }
    }

    Map resolveComponent(String componentTypeId, Map ctx, String productId, String categoryCode,
                         String hsCode, Timestamp asOf, Map<String, BigDecimal> resolvedAmounts) {
        String orderCurrency = (String) ctx.currencyUomId
        BigDecimal quantity = (BigDecimal) ctx.quantity
        BigDecimal itemAmount = (BigDecimal) ctx.itemAmount
        BigDecimal netRevenue = (BigDecimal) ctx.netRevenue
        Map lookup = resolveRateForScope(componentTypeId, productId, categoryCode, (String) ctx.channelCode,
                (String) ctx.marketCode, hsCode, asOf)
        GenericValue rate = (GenericValue) lookup.rate
        if (rate == null) {
            return [componentTypeId: componentTypeId, statusId: 'MISSING', amount: scale2(BigDecimal.ZERO),
                    missingReason: lookup.missingReason, rate: null]
        }
        String calcMethod = rate.getString('calcMethod')
        Map base = [componentTypeId: componentTypeId, rate: rate, calcMethod: calcMethod,
                    percentBase: rate.getString('percentBase'), unitAmount: rate.getBigDecimal('unitAmount'),
                    percentRate: rate.getBigDecimal('percentRate')]
        if (calcMethod == 'FIXED_PER_UNIT') {
            String rateCurrency = rate.getString('currencyUomId')
            BigDecimal fx = resolveFxRate(rateCurrency, orderCurrency, asOf)
            if (fx == null) {
                base.statusId = 'MISSING'
                base.amount = scale2(BigDecimal.ZERO)
                base.missingReason = 'FX_RATE_MISSING'
                return base
            }
            BigDecimal convertedUnit = rate.getBigDecimal('unitAmount') * fx
            base.amount = scale2(convertedUnit * quantity)
            base.fxRate = rateCurrency == orderCurrency ? null : fx
            base.statusId = 'RESOLVED'
            return base
        }
        String percentBase = rate.getString('percentBase')
        BigDecimal basis
        if (percentBase == 'ITEM_AMOUNT') {
            basis = itemAmount
        } else if (percentBase == 'NET_REVENUE') {
            basis = netRevenue
        } else {
            BigDecimal purchase = resolvedAmounts.get('PURCHASE')
            BigDecimal firstLeg = resolvedAmounts.get('FIRST_LEG')
            if (purchase == null || firstLeg == null) {
                base.statusId = 'MISSING'
                base.amount = scale2(BigDecimal.ZERO)
                base.missingReason = 'BASE_MISSING'
                return base
            }
            basis = purchase.add(firstLeg)
        }
        base.basisAmount = scale2(basis)
        base.amount = scale2(basis * rate.getBigDecimal('percentRate'))
        base.statusId = 'RESOLVED'
        return base
    }

    Map buildOrderContext(GenericValue order, List<GenericValue> items) {
        String orderId = order.getString('orderId')
        String currency = order.getString('currencyUom') ?: order.getString('currencyUomId') ?: 'CNY'
        Map<String, BigDecimal> itemAmounts = [:]
        BigDecimal total = BigDecimal.ZERO
        for (GenericValue item : items) {
            BigDecimal qty = item.getBigDecimal('quantity') ?: BigDecimal.ZERO
            BigDecimal unitPrice = item.getBigDecimal('unitPrice') ?: BigDecimal.ZERO
            BigDecimal amount = scale2(unitPrice * qty)
            itemAmounts[item.getString('orderItemSeqId')] = amount
            total = total.add(amount)
        }
        List<GenericValue> adjustments = EntityQuery.use(delegator).from('OrderAdjustment')
                .where('orderId', orderId).queryList()
        Map<String, BigDecimal> lineDiscounts = [:]
        BigDecimal orderDiscount = BigDecimal.ZERO
        for (GenericValue adjustment : adjustments) {
            if (adjustment.getString('orderAdjustmentTypeId') != 'DISCOUNT_ADJUSTMENT') {
                continue
            }
            BigDecimal amount = adjustment.getBigDecimal('amount') ?: BigDecimal.ZERO
            if (amount.signum() == 0) {
                continue
            }
            BigDecimal discount = amount.abs()
            String seq = adjustment.getString('orderItemSeqId')
            if (seq && seq != '_NA_') {
                lineDiscounts[seq] = (lineDiscounts[seq] ?: BigDecimal.ZERO).add(discount)
            } else {
                orderDiscount = orderDiscount.add(discount)
            }
        }
        Map<String, BigDecimal> orderAlloc = [:]
        String largestSeq = null
        BigDecimal largestAmount = BigDecimal.ZERO
        for (GenericValue item : items) {
            String seq = item.getString('orderItemSeqId')
            BigDecimal amount = itemAmounts[seq]
            if (amount > largestAmount) {
                largestAmount = amount
                largestSeq = seq
            }
            BigDecimal allocated = total.signum() == 0 ? BigDecimal.ZERO.setScale(2) :
                    scale2((orderDiscount * amount).divide(total, 6, RoundingMode.HALF_UP))
            orderAlloc[seq] = allocated
        }
        BigDecimal allocatedSum = BigDecimal.ZERO
        orderAlloc.values().each { BigDecimal value -> allocatedSum = allocatedSum.add(value) }
        BigDecimal residual = orderDiscount.subtract(allocatedSum)
        if (largestSeq != null && residual.signum() != 0) {
            orderAlloc[largestSeq] = orderAlloc[largestSeq].add(residual)
        }
        Map<String, BigDecimal> discounts = [:]
        for (GenericValue item : items) {
            String seq = item.getString('orderItemSeqId')
            discounts[seq] = scale2((lineDiscounts[seq] ?: BigDecimal.ZERO).add(orderAlloc[seq] ?: BigDecimal.ZERO))
        }
        return [orderId: orderId, storeId: order.getString('productStoreId'), currencyUomId: currency,
                channelCode: resolveChannelCode(order), marketCode: resolveMarketCode(orderId),
                itemAmounts: itemAmounts, discountAmounts: discounts]
    }

    List<GenericValue> loadSnapshotItems(String landedCostId) {
        List<GenericValue> items = EntityQuery.use(delegator).from('CarpaiLandedCostItem')
                .where('landedCostId', landedCostId).queryList()
        return items.sort { GenericValue a, GenericValue b ->
            int aIndex = componentOrder(a.getString('componentTypeId'))
            int bIndex = componentOrder(b.getString('componentTypeId'))
            return aIndex <=> bIndex
        }
    }

    String resolveMarketCode(String orderId) {
        String attr = getOrderAttributeValue(orderId, 'CARPAI_MARKET_CODE')
        if (attr) {
            String market = attr.trim().toUpperCase()
            if (market in MARKET_CODES) {
                return market
            }
        }
        List<GenericValue> links = EntityQuery.use(delegator).from('OrderContactMech')
                .where('orderId', orderId, 'contactMechPurposeTypeId', 'SHIPPING_LOCATION').queryList()
        for (GenericValue link : links) {
            GenericValue address = EntityQuery.use(delegator).from('PostalAddress')
                    .where('contactMechId', link.getString('contactMechId')).queryOne()
            String market = mapCountryToMarket(address?.getString('countryGeoId'))
            if (market) {
                return market
            }
        }
        return null
    }

    String resolveChannelCode(GenericValue order) {
        String orderId = order.getString('orderId')
        String attr = getOrderAttributeValue(orderId, 'CARPAI_CHANNEL_CODE')
        if (attr) {
            String channel = attr.trim().toUpperCase()
            if (channel in CHANNEL_CODES) {
                return channel
            }
        }
        if (getOrderAttributeValue(orderId, 'LIVE_SESSION_ID')) {
            return 'LIVE'
        }
        String salesChannel = order.getString('salesChannelEnumId')
        return salesChannel && salesChannel.toUpperCase().contains('LIVE') ? 'LIVE' : 'STOREFRONT'
    }

    String resolveCategoryCode(String productId, GenericValue product) {
        String primaryCategory = product?.getString('primaryProductCategoryId')
        if (primaryCategory && primaryCategory in CATEGORY_CODES) {
            return primaryCategory
        }
        GenericValue attr = EntityQuery.use(delegator).from('ProductAttribute')
                .where('productId', productId, 'attrName', 'SELLER_CATEGORY_CODE').queryOne()
        String value = attr?.getString('attrValue')?.trim()?.toUpperCase()
        return (value && value in CATEGORY_CODES) ? value : null
    }

    String resolveHsCode(String productId) {
        List<GenericValue> identifications = EntityQuery.use(delegator).from('GoodIdentification')
                .where('productId', productId, 'goodIdentificationTypeId', 'HS_CODE').queryList()
        if (!identifications.isEmpty()) {
            String value = identifications.first().getString('goodIdentificationId')?.trim()
            if (value) {
                return value
            }
        }
        GenericValue attr = EntityQuery.use(delegator).from('ProductAttribute')
                .where('productId', productId, 'attrName', 'HS_CODE').queryOne()
        String value = attr?.getString('attrValue')?.trim()
        return value ?: null
    }

    private String getOrderAttributeValue(String orderId, String attrName) {
        GenericValue attr = EntityQuery.use(delegator).from('OrderAttribute')
                .where('orderId', orderId, 'attrName', attrName).queryOne()
        return attr?.getString('attrValue')
    }

}
