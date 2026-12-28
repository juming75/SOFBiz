package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerProfitSupport.REQUIRED_COMPONENTS
import static org.apache.carpai.bridge.SellerProfitSupport.isEffective
import static org.apache.carpai.bridge.SellerProfitSupport.scale2
import static org.apache.carpai.bridge.SellerStockingSupport.PARAM_SCOPE_PRIORITY
import static org.apache.carpai.bridge.SellerStockingSupport.REQUIRED_PARAMS
import static org.apache.carpai.bridge.SellerStockingSupport.adviceDocument
import static org.apache.carpai.bridge.SellerStockingSupport.adviceKey
import static org.apache.carpai.bridge.SellerStockingSupport.buildGap
import static org.apache.carpai.bridge.SellerStockingSupport.configDecimal
import static org.apache.carpai.bridge.SellerStockingSupport.dedupeGaps
import static org.apache.carpai.bridge.SellerStockingSupport.endOfDay
import static org.apache.carpai.bridge.SellerStockingSupport.formatDateOnly
import static org.apache.carpai.bridge.SellerStockingSupport.parseDateOnly
import static org.apache.carpai.bridge.SellerStockingSupport.parseJsonMap
import static org.apache.carpai.bridge.SellerStockingSupport.scale6
import static org.apache.carpai.bridge.SellerStockingSupport.signalsHash
import static org.apache.carpai.bridge.SellerStockingSupport.writeAudit
import groovy.json.JsonOutput
import java.math.RoundingMode
import java.sql.Timestamp
import java.text.SimpleDateFormat
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1b 备货决策数据解析与建议持久化。
 */
class SellerStockingResolver {

    private final Delegator delegator

    SellerStockingResolver(Delegator delegator) {
        this.delegator = delegator
    }

    GenericValue findWarehouse(String warehouseId) {
        return EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                .where('warehouseId', warehouseId).queryOne()
    }

    Map resolveProductScope(List<String> productIds, List<String> categoryCodes) {
        SellerProfitResolver profitResolver = new SellerProfitResolver(delegator)
        Map<String, Map> products = [:]
        if (productIds != null && !productIds.isEmpty()) {
            for (String productId : productIds) {
                GenericValue product = EntityQuery.use(delegator).from('Product')
                        .where('productId', productId).queryOne()
                if (product == null) {
                    return [products: [], error: "商品不存在: ${productId}"]
                }
                products[productId] = [productId: productId, product: product,
                                       categoryCode: profitResolver.resolveCategoryCode(productId, product)]
            }
        }
        boolean needAll = (productIds == null || productIds.isEmpty()) &&
                (categoryCodes == null || categoryCodes.isEmpty())
        if (needAll || (categoryCodes != null && !categoryCodes.isEmpty())) {
            List<GenericValue> allProducts = EntityQuery.use(delegator).from('Product')
                    .orderBy('productId').queryList()
            for (GenericValue product : allProducts) {
                String productId = product.getString('productId')
                String categoryCode = profitResolver.resolveCategoryCode(productId, product)
                boolean include = needAll ? categoryCode != null :
                        (categoryCode != null && categoryCode in categoryCodes)
                if (include && !products.containsKey(productId)) {
                    products[productId] = [productId: productId, product: product, categoryCode: categoryCode]
                }
            }
        }
        if (products.isEmpty()) {
            return [products: [], error: '未匹配到可计算商品']
        }
        return products.size() > 200 ?
                [products: [], error: '单次最多计算 200 个商品'] :
                [products: products.values().asList(), error: null]
    }

    Map resolveParam(String paramType, String warehouseId, String categoryCode, String productId, Timestamp asOf) {
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingParam')
                .where('paramType', paramType, 'statusId', 'ACTIVE').queryList()
        List<GenericValue> matched = rows.findAll { GenericValue row ->
            if (!isEffective(row, asOf)) {
                return false
            }
            String scopeType = row.getString('scopeType')
            switch (scopeType) {
                case 'WAREHOUSE_PRODUCT':
                    return row.getString('warehouseId') == warehouseId && row.getString('productId') == productId
                case 'WAREHOUSE_CATEGORY':
                    return row.getString('warehouseId') == warehouseId && categoryCode != null &&
                            row.getString('categoryCode') == categoryCode
                case 'WAREHOUSE':
                    return row.getString('warehouseId') == warehouseId
                case 'CATEGORY':
                    return categoryCode != null && row.getString('categoryCode') == categoryCode
                case 'GLOBAL':
                    return true
                default:
                    return false
            }
        }
        if (matched.isEmpty()) {
            return [param: null, value: null]
        }
        matched.sort { GenericValue a, GenericValue b ->
            int priorityA = PARAM_SCOPE_PRIORITY[a.getString('scopeType')] ?: 99
            int priorityB = PARAM_SCOPE_PRIORITY[b.getString('scopeType')] ?: 99
            if (priorityA != priorityB) {
                return priorityA <=> priorityB
            }
            Timestamp fromA = a.getTimestamp('effectiveFrom')
            Timestamp fromB = b.getTimestamp('effectiveFrom')
            return fromB <=> fromA
        }
        GenericValue hit = matched.first()
        return [param: hit, value: hit.getBigDecimal('paramValue')]
    }

    Map resolveDemandSignals(String productId, Timestamp asOfDateStart, Timestamp asOfEnd, Timestamp windowStart) {
        List<GenericValue> items = EntityQuery.use(delegator).from('OrderItem')
                .where('productId', productId).queryList()
        Map<String, GenericValue> orderCache = [:]
        BigDecimal unitsSold = BigDecimal.ZERO
        Set<String> orderIds = new LinkedHashSet<>()
        Timestamp earliest = null
        BigDecimal recentUnits = BigDecimal.ZERO
        BigDecimal priorUnits = BigDecimal.ZERO
        Timestamp recentStart = new Timestamp(asOfDateStart.time - 13 * 86400000L)
        Timestamp priorStart = new Timestamp(asOfDateStart.time - 27 * 86400000L)
        Timestamp priorEnd = new Timestamp(asOfDateStart.time - 14 * 86400000L)
        Timestamp priceStart = new Timestamp(asOfDateStart.time - 29 * 86400000L)
        BigDecimal priceAmount = BigDecimal.ZERO
        BigDecimal priceQty = BigDecimal.ZERO
        String priceCurrency = null
        Map<String, BigDecimal> monthly = [:]
        for (GenericValue item : items) {
            String orderId = item.getString('orderId')
            if (!orderCache.containsKey(orderId)) {
                orderCache[orderId] = EntityQuery.use(delegator).from('OrderHeader')
                        .where('orderId', orderId).queryOne()
            }
            GenericValue order = orderCache[orderId]
            if (order == null || order.getString('orderTypeId') != 'SALES_ORDER') {
                continue
            }
            if (isCancelledOrder(order)) {
                continue
            }
            Timestamp orderDate = order.getTimestamp('orderDate')
            if (orderDate == null || orderDate.before(windowStart) || orderDate.after(asOfEnd)) {
                continue
            }
            BigDecimal qty = item.getBigDecimal('quantity') ?: BigDecimal.ZERO
            if (qty.signum() <= 0) {
                continue
            }
            unitsSold = unitsSold.add(qty)
            orderIds.add(orderId)
            if (earliest == null || orderDate.before(earliest)) {
                earliest = orderDate
            }
            if (!orderDate.before(recentStart)) {
                recentUnits = recentUnits.add(qty)
            } else if (!orderDate.before(priorStart) && orderDate.before(priorEnd)) {
                priorUnits = priorUnits.add(qty)
            }
            if (!orderDate.before(priceStart)) {
                BigDecimal price = item.getBigDecimal('unitPrice')
                if (price != null) {
                    priceAmount = priceAmount.add(price * qty)
                    priceQty = priceQty.add(qty)
                    priceCurrency = order.getString('currencyUom') ?: order.getString('currencyUomId') ?: 'CNY'
                }
            }
            String monthKey = new SimpleDateFormat('yyyy-MM', Locale.ROOT).format(orderDate)
            monthly[monthKey] = (monthly[monthKey] ?: BigDecimal.ZERO).add(qty)
        }
        int historyDays = 0
        if (earliest != null) {
            Timestamp earliestStart = parseDateOnly(formatDateOnly(earliest))
            historyDays = Math.max(1, (int) ((asOfDateStart.time - earliestStart.time) / 86400000L) + 1)
        }
        BigDecimal historyDivisor = BigDecimal.valueOf(historyDays)
        BigDecimal avgDaily = historyDays > 0 ? unitsSold.divide(historyDivisor, 6, RoundingMode.HALF_UP) :
                BigDecimal.ZERO.setScale(6)
        BigDecimal recentAvg = recentUnits.divide(BigDecimal.valueOf(14), 6, RoundingMode.HALF_UP)
        BigDecimal priorAvg = priorUnits.divide(BigDecimal.valueOf(14), 6, RoundingMode.HALF_UP)
        BigDecimal growthRate = priorAvg.signum() > 0 ?
                (recentAvg - priorAvg).divide(priorAvg, 6, RoundingMode.HALF_UP) : null
        BigDecimal seasonality = null
        if (historyDays >= 365) {
            BigDecimal monthlyTotal = BigDecimal.ZERO
            monthly.values().each { BigDecimal value -> monthlyTotal = monthlyTotal.add(value) }
            BigDecimal monthlyAvg = monthlyTotal.divide(BigDecimal.valueOf(12), 6, RoundingMode.HALF_UP)
            String currentMonth = new SimpleDateFormat('yyyy-MM', Locale.ROOT).format(asOfDateStart)
            BigDecimal currentUnits = monthly[currentMonth] ?: BigDecimal.ZERO
            if (monthlyAvg.signum() > 0) {
                seasonality = currentUnits.divide(monthlyAvg, 6, RoundingMode.HALF_UP)
            }
        }
        BigDecimal unitPrice = priceQty.signum() > 0 ?
                priceAmount.divide(priceQty, 2, RoundingMode.HALF_UP) : null
        return [unitsSold: unitsSold, orderCount: orderIds.size(), historyDays: historyDays,
                avgDailySales: avgDaily, recentAvgDailySales: recentAvg, priorAvgDailySales: priorAvg,
                growthRate: growthRate, seasonalityIndex: seasonality, unitSellingPrice: unitPrice,
                priceCurrencyUomId: priceCurrency,
                priceSource: unitPrice != null ? 'ORDER_30D_WEIGHTED_AVG' : null]
    }

    Map resolveProductPriceFallback(String productId, Timestamp asOfEnd) {
        List<GenericValue> prices = EntityQuery.use(delegator).from('ProductPrice')
                .where('productId', productId).orderBy('-fromDate').queryList()
        GenericValue hit = prices.find { GenericValue row ->
            Timestamp from = row.getTimestamp('fromDate')
            Timestamp thru = row.getTimestamp('thruDate')
            return (from == null || !from.after(asOfEnd)) && (thru == null || thru.after(asOfEnd)) &&
                    row.getBigDecimal('price') != null
        }
        return hit == null ? [price: null, currencyUomId: null, source: null] :
                [price: hit.getBigDecimal('price'), currencyUomId: hit.getString('currencyUomId') ?: 'CNY',
                 source: 'PRODUCT_PRICE_FALLBACK']
    }

    Map resolveInventorySignals(GenericValue warehouse, String productId) {
        List<GenericValue> inventory = EntityQuery.use(delegator).from('InventoryItem')
                .where('facilityId', warehouse.getString('facilityId'), 'productId', productId).queryList()
        BigDecimal onHand = BigDecimal.ZERO
        BigDecimal atp = BigDecimal.ZERO
        for (GenericValue row : inventory) {
            onHand = onHand.add(row.getBigDecimal('quantityOnHandTotal') ?: BigDecimal.ZERO)
            atp = atp.add(row.getBigDecimal('availableToPromiseTotal') ?: BigDecimal.ZERO)
        }
        List<GenericValue> inbounds = EntityQuery.use(delegator).from('CarpaiStockingInbound')
                .where('warehouseId', warehouse.getString('warehouseId'), 'productId', productId,
                        'statusId', 'OPEN').queryList()
        BigDecimal inTransit = BigDecimal.ZERO
        boolean missingEta = false
        for (GenericValue row : inbounds) {
            inTransit = inTransit.add(row.getBigDecimal('quantity') ?: BigDecimal.ZERO)
            if (row.getTimestamp('etaDate') == null) {
                missingEta = true
            }
        }
        return [onHandQty: onHand, atpQty: atp, inTransitQty: inTransit, inboundCount: inbounds.size(),
                inboundMissingEta: missingEta,
                inboundSource: inbounds.isEmpty() ? 'no_inbound_records' : 'CarpaiStockingInbound']
    }

    BigDecimal computeReturnRate(String productId, BigDecimal unitsSold, Timestamp windowStart, Timestamp asOfEnd) {
        if (unitsSold == null || unitsSold.signum() <= 0) {
            return BigDecimal.ZERO.setScale(6)
        }
        BigDecimal returned = BigDecimal.ZERO
        List<GenericValue> receipts = EntityQuery.use(delegator).from('CarpaiReturnReceiptItem')
                .where('productId', productId).queryList()
        for (GenericValue row : receipts) {
            Timestamp created = row.getTimestamp('createdDate')
            if (created == null || created.before(windowStart) || created.after(asOfEnd)) {
                continue
            }
            returned = returned.add(row.getBigDecimal('quantity') ?: BigDecimal.ZERO)
        }
        if (returned.signum() == 0) {
            List<GenericValue> returnItems = EntityQuery.use(delegator).from('ReturnItem')
                    .where('productId', productId).queryList()
            for (GenericValue row : returnItems) {
                GenericValue header = EntityQuery.use(delegator).from('ReturnHeader')
                        .where('returnId', row.getString('returnId')).queryOne()
                Timestamp entryDate = header?.getTimestamp('entryDate')
                if (entryDate == null || entryDate.before(windowStart) || entryDate.after(asOfEnd)) {
                    continue
                }
                BigDecimal qty = row.getBigDecimal('receivedQuantity') ?:
                        row.getBigDecimal('returnQuantity') ?: BigDecimal.ZERO
                returned = returned.add(qty)
            }
        }
        return returned.divide(unitsSold, 6, RoundingMode.HALF_UP)
    }

    Map computeLandedCostPerUnit(String productId, String categoryCode, String marketCode, String currencyUomId,
                                 Timestamp asOf, BigDecimal unitSellingPrice) {
        SellerProfitResolver profitResolver = new SellerProfitResolver(delegator)
        BigDecimal price = unitSellingPrice ?: BigDecimal.ZERO
        Map ctx = [currencyUomId: currencyUomId, channelCode: 'ALL', marketCode: marketCode,
                   quantity: BigDecimal.ONE, itemAmount: price, netRevenue: price]
        String hsCode = profitResolver.resolveHsCode(productId)
        Map<String, BigDecimal> resolved = [:]
        List<Map> gaps = []
        for (String component : REQUIRED_COMPONENTS) {
            Map result = profitResolver.resolveComponent(component, ctx, productId, categoryCode, hsCode, asOf,
                    resolved)
            if (result.statusId == 'RESOLVED') {
                resolved[component] = (BigDecimal) result.amount
            } else {
                gaps.add([componentTypeId: component, reason: result.missingReason])
            }
        }
        BigDecimal sum = BigDecimal.ZERO
        resolved.values().each { BigDecimal value -> sum = sum.add(value) }
        return [landedCostPerUnit: gaps.isEmpty() ? scale2(sum) : null,
                warehouseFeePerUnitDay: resolved.get('WAREHOUSE'),
                firstLegPerUnit: resolved.get('FIRST_LEG'),
                components: resolved, gaps: gaps, hsCode: hsCode]
    }

    Map buildSignals(GenericValue warehouse, Map productInfo, Map ruleConfig, Timestamp asOfDateStart,
                     String ruleVersionId) {
        String warehouseId = warehouse.getString('warehouseId')
        String marketCode = warehouse.getString('marketCode')
        String productId = (String) productInfo.productId
        String categoryCode = (String) productInfo.categoryCode
        Timestamp asOfEnd = endOfDay(asOfDateStart)
        String asOfDate = formatDateOnly(asOfDateStart)
        List<Map> gaps = []
        List<String> assumptions = []
        Map lookbackResult = resolveParam('GROWTH_LOOKBACK_DAYS', warehouseId, categoryCode, productId,
                asOfDateStart)
        int lookbackDays = lookbackResult.value != null ? ((BigDecimal) lookbackResult.value).intValue() : 365
        if (lookbackDays <= 0) {
            lookbackDays = 365
        }
        Timestamp windowStart = new Timestamp(asOfDateStart.time - (lookbackDays - 1) * 86400000L)
        assumptions.add("规则版本 ${ruleVersionId}；基准日 ${asOfDate}；销量回看窗口 ${lookbackDays} 天")
        if (lookbackResult.param != null) {
            assumptions.add("GROWTH_LOOKBACK_DAYS 来源 ${lookbackResult.param.getString('scopeType')}")
        }
        Map demand = resolveDemandSignals(productId, asOfDateStart, asOfEnd, windowStart)
        String priceCurrency = (String) demand.priceCurrencyUomId
        BigDecimal unitPrice = (BigDecimal) demand.unitSellingPrice
        String priceSource = (String) demand.priceSource
        if (unitPrice == null) {
            Map fallback = resolveProductPriceFallback(productId, asOfEnd)
            unitPrice = (BigDecimal) fallback.price
            priceCurrency = (String) fallback.currencyUomId
            priceSource = (String) fallback.source
        }
        if (unitPrice == null) {
            gaps.add(buildGap('UNIT_PRICE', 'PRODUCT', warehouseId, categoryCode, productId, 'PRICE_MISSING'))
            priceCurrency = 'CNY'
            assumptions.add('缺少近 30 天成交价与 ProductPrice，unitSellingPrice 为空')
        } else {
            assumptions.add("售价来源 ${priceSource}，币种 ${priceCurrency}")
        }
        Map inventory = resolveInventorySignals(warehouse, productId)
        BigDecimal returnRate = computeReturnRate(productId, (BigDecimal) demand.unitsSold, windowStart, asOfEnd)
        Map<String, BigDecimal> params = [:]
        for (String paramType : REQUIRED_PARAMS) {
            Map resolvedParam = resolveParam(paramType, warehouseId, categoryCode, productId, asOfDateStart)
            if (resolvedParam.param == null) {
                gaps.add(buildGap(paramType, 'UNRESOLVED', warehouseId, categoryCode, productId, 'PARAM_MISSING'))
            } else {
                BigDecimal value = (BigDecimal) resolvedParam.value
                boolean invalid = value == null || value.signum() < 0 ||
                        (paramType == 'MOQ' && value.signum() <= 0) ||
                        (paramType == 'CAPITAL_COST_RATE' && value > BigDecimal.ONE)
                if (invalid) {
                    gaps.add(buildGap(paramType, resolvedParam.param.getString('scopeType'), warehouseId,
                            categoryCode, productId, 'PARAM_INVALID'))
                } else {
                    params[paramType] = value
                    assumptions.add("${paramType} 来源 ${resolvedParam.param.getString('scopeType')} " +
                            "effectiveFrom=${resolvedParam.param.getTimestamp('effectiveFrom')}")
                }
            }
        }
        Map cost = computeLandedCostPerUnit(productId, categoryCode, marketCode, priceCurrency, asOfDateStart,
                unitPrice ?: BigDecimal.ZERO)
        for (Map costGap : (List<Map>) cost.gaps) {
            gaps.add(buildGap((String) costGap.componentTypeId, 'PRODUCT_MKT', warehouseId, categoryCode,
                    productId, (String) costGap.reason))
        }
        if (((List) cost.gaps).isEmpty()) {
            assumptions.add("落地成本按 CarpaiCostRate 解析，结算币种 ${priceCurrency}；缺汇率不默认 1.0")
        } else {
            assumptions.add("落地成本存在缺口（${priceCurrency}），不猜测缺失费率/汇率")
        }
        assumptions.add("退货率按 CarpaiReturnReceiptItem/ReturnItem 与销量比（窗口 ${lookbackDays} 天）")
        if ((int) demand.historyDays < 365) {
            assumptions.add('历史不足一年，seasonalityIndex 为空')
        }
        if (demand.growthRate == null) {
            assumptions.add('priorAvgDailySales=0，growthRate 为空')
        }
        if ((int) inventory.inboundCount == 0) {
            assumptions.add('无在途登记，inTransitQty=0（inboundSource=no_inbound_records）')
        }
        if ((boolean) inventory.inboundMissingEta) {
            assumptions.add('存在 OPEN 在途行但 etaDate 为空')
        }
        Map signals = [ruleVersionId: ruleVersionId, warehouseId: warehouseId, productId: productId,
                       categoryCode: categoryCode, marketCode: marketCode, asOfDate: asOfDate,
                       lookbackDays: lookbackDays, unitsSold: demand.unitsSold, orderCount: demand.orderCount,
                       historyDays: demand.historyDays, avgDailySales: demand.avgDailySales,
                       recentAvgDailySales: demand.recentAvgDailySales,
                       priorAvgDailySales: demand.priorAvgDailySales, growthRate: demand.growthRate,
                       seasonalityIndex: demand.seasonalityIndex, returnRate: scale6(returnRate),
                       atpQty: inventory.atpQty, onHandQty: inventory.onHandQty,
                       inTransitQty: inventory.inTransitQty, inboundCount: inventory.inboundCount,
                       inboundSource: inventory.inboundSource, unitSellingPrice: scale2(unitPrice),
                       priceCurrencyUomId: priceCurrency, priceSource: priceSource,
                       landedCostPerUnit: cost.landedCostPerUnit,
                       warehouseFeePerUnitDay: cost.warehouseFeePerUnitDay,
                       firstLegPerUnit: cost.firstLegPerUnit, costCurrencyUomId: priceCurrency,
                       leadTimeDays: params.LEAD_TIME_DAYS, transitDays: params.TRANSIT_DAYS, moq: params.MOQ,
                       safetyStockDays: params.SAFETY_STOCK_DAYS, reviewCycleDays: params.REVIEW_CYCLE_DAYS,
                       capitalCostRate: params.CAPITAL_COST_RATE,
                       minHistoryDays: configDecimal(ruleConfig, 'minHistoryDays'),
                       minSampleOrders: configDecimal(ruleConfig, 'minSampleOrders')]
        Map enriched = SellerStockingEngine.enrichSignals(signals)
        enriched.put('signalsHash', signalsHash(enriched))
        List<Map> deduped = dedupeGaps(gaps)
        return [signals: enriched, gaps: deduped, assumptions: assumptions]
    }

    Map computeAndPersistAdvice(GenericValue warehouse, Map productInfo, GenericValue rule,
                                Timestamp asOfDateStart, String batchId, String actor) {
        String ruleVersionId = rule.getString('ruleVersionId')
        Map ruleConfig = parseJsonMap(rule.getString('configJson'))
        Map built = buildSignals(warehouse, productInfo, ruleConfig, asOfDateStart, ruleVersionId)
        Map signals = (Map) built.signals
        List<Map> gaps = (List<Map>) built.gaps
        List<String> assumptions = (List<String>) built.assumptions
        String asOfDate = formatDateOnly(asOfDateStart)
        String hash = (String) signals.signalsHash
        String key = adviceKey(ruleVersionId, warehouse.getString('warehouseId'), (String) productInfo.productId,
                asOfDate, hash)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiStockingAdvice')
                .where('adviceKey', key).queryOne()
        if (existing != null) {
            return [advice: adviceDocument(existing), replayed: true]
        }
        Map evaluation = SellerStockingEngine.evaluate(signals, ruleConfig, gaps, assumptions)
        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue row = delegator.makeValue('CarpaiStockingAdvice', [
                adviceId: delegator.getNextSeqId('CarpaiStockingAdvice'),
                adviceKey: key,
                batchId: batchId,
                ruleVersionId: ruleVersionId,
                warehouseId: warehouse.getString('warehouseId'),
                productId: productInfo.productId,
                categoryCode: productInfo.categoryCode,
                marketCode: warehouse.getString('marketCode'),
                adviceType: evaluation.adviceType,
                qtyMin: evaluation.qtyMin,
                qtyMax: evaluation.qtyMax,
                reorderPoint: evaluation.reorderPoint,
                score: evaluation.score,
                reasons: JsonOutput.toJson(evaluation.reasons),
                assumptions: JsonOutput.toJson(evaluation.assumptions),
                gaps: JsonOutput.toJson(gaps),
                signalsSnapshot: JsonOutput.toJson(signals),
                dataAsOf: endOfDay(asOfDateStart),
                asOfDate: asOfDate,
                createdByUserLogin: actor,
                createdDate: now
        ])
        row.create()
        writeAudit(delegator, 'ADVICE_COMPUTED', 'ADVICE', row.getString('adviceId'), actor,
                [batchId: batchId, adviceType: evaluation.adviceType, qtyMin: evaluation.qtyMin,
                 qtyMax: evaluation.qtyMax, ruleVersionId: ruleVersionId, signalsHash: hash])
        return [advice: adviceDocument(row), replayed: false]
    }

    private boolean isCancelledOrder(GenericValue order) {
        String statusId = order.getString('statusId')
        return statusId != null && statusId.toUpperCase().contains('CANCELLED')
    }

}
