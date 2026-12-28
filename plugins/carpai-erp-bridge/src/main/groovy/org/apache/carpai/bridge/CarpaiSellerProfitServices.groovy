import static org.apache.carpai.bridge.SellerProfitSupport.CALC_VERSION
import static org.apache.carpai.bridge.SellerProfitSupport.CATEGORY_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.CHANNEL_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.MARKET_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.PERCENT_BASES
import static org.apache.carpai.bridge.SellerProfitSupport.RATE_TYPES
import static org.apache.carpai.bridge.SellerProfitSupport.REQUIRED_COMPONENTS
import static org.apache.carpai.bridge.SellerProfitSupport.SCOPE_TYPES
import static org.apache.carpai.bridge.SellerProfitSupport.SOURCE_TYPES
import static org.apache.carpai.bridge.SellerProfitSupport.canonicalDate
import static org.apache.carpai.bridge.SellerProfitSupport.costRateDocument
import static org.apache.carpai.bridge.SellerProfitSupport.decimalEquals
import static org.apache.carpai.bridge.SellerProfitSupport.decimalOrNull
import static org.apache.carpai.bridge.SellerProfitSupport.fail
import static org.apache.carpai.bridge.SellerProfitSupport.fxRateDocument
import static org.apache.carpai.bridge.SellerProfitSupport.isCurrency
import static org.apache.carpai.bridge.SellerProfitSupport.isEffective
import static org.apache.carpai.bridge.SellerProfitSupport.ok
import static org.apache.carpai.bridge.SellerProfitSupport.parseBool
import static org.apache.carpai.bridge.SellerProfitSupport.parseDate
import static org.apache.carpai.bridge.SellerProfitSupport.parseLimit
import static org.apache.carpai.bridge.SellerProfitSupport.parseMissingComponents
import static org.apache.carpai.bridge.SellerProfitSupport.scale2
import static org.apache.carpai.bridge.SellerProfitSupport.sha256Hex
import static org.apache.carpai.bridge.SellerProfitSupport.sameTimestamp
import static org.apache.carpai.bridge.SellerProfitSupport.snapshotDocument
import static org.apache.carpai.bridge.SellerProfitSupport.text
import static org.apache.carpai.bridge.SellerProfitSupport.upperOrNull
import groovy.json.JsonOutput
import java.math.RoundingMode
import java.sql.Timestamp
import org.apache.carpai.bridge.SellerComplianceResolver
import org.apache.carpai.bridge.SellerProfitResolver
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1a 利润瀑布与落地成本（seller-data-decisions Task 5）。
 *
 * 口径见 contracts/mappings/seller-profit-stocking.md：
 * - 成本要素费率按 商品/品类 × 市场 × 渠道 × 生效日期 版本化只追加；
 * - 利润瀑布按订单行计算 8 个必需成本要素（COMPLIANCE 可选），缺费率/汇率/HS/市场输出缺口清单，不猜测；
 * - 金额 HALF_UP 2 位、毛利率 6 位，聚合与明细零容差勾稽；
 * - 同一订单行同一 calcVersion 幂等，重算递增 revision。
 */

/** P1 GET /rest/carpai/costs/rates — 查询成本要素费率（支持 asOf 生效过滤）。 */
Map carpaiListCostRates() {
    try {
        String rateTypeId = upperOrNull(parameters.rateTypeId)
        if (rateTypeId != null && !(rateTypeId in RATE_TYPES)) {
            return fail(422, 42248, "未知 rateTypeId: ${rateTypeId}")
        }
        Timestamp asOf = parseDate(parameters.asOf)
        if (text(parameters.asOf) != null && asOf == null) {
            return fail(422, 42248, 'asOf 时间格式非法')
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String channelCode = upperOrNull(parameters.channelCode)
        String currencyUomId = upperOrNull(parameters.currencyUomId)
        String statusId = upperOrNull(parameters.statusId)
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiCostRate')
                .orderBy('-effectiveFrom').queryList()
        List<Map> rates = rows.findAll { GenericValue row ->
            (rateTypeId == null || row.getString('rateTypeId') == rateTypeId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (channelCode == null || row.getString('channelCode') == channelCode) &&
                    (currencyUomId == null || row.getString('currencyUomId') == currencyUomId) &&
                    (statusId == null || row.getString('statusId') == statusId) &&
                    (asOf == null || isEffective(row, asOf))
        }.take(limit).collect { GenericValue row -> costRateDocument(row) }
        return ok([rates: rates, count: rates.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** P2 POST /rest/carpai/costs/rates — 新增成本要素费率（rateKey 幂等，同键不同体 40910）。 */
Map carpaiCreateCostRate() {
    try {
        Map<String, Object> normalized = [:]
        String error = normalizeCostRateInput(parameters, normalized)
        if (error != null) {
            return fail(422, 42248, error)
        }
        String rateKey = 'CR' + sha256Hex([
                normalized.rateTypeId, normalized.scopeType, normalized.productId, normalized.categoryCode,
                normalized.marketCode, normalized.channelCode, normalized.hsCode, normalized.currencyUomId,
                canonicalDate((Timestamp) normalized.effectiveFrom)
        ].join('|')).substring(0, 17)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiCostRate')
                .where('rateKey', rateKey).queryOne()
        if (existing != null) {
            if (sameCostRatePayload(existing, normalized)) {
                return ok([rate: costRateDocument(existing), replayed: true], 200)
            }
            return fail(409, 40910, "成本费率幂等键冲突: ${rateKey}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        Map<String, Object> fields = [
                rateId: delegator.getNextSeqId('CarpaiCostRate'),
                rateKey: rateKey,
                rateTypeId: normalized.rateTypeId,
                scopeType: normalized.scopeType,
                productId: normalized.productId,
                categoryCode: normalized.categoryCode,
                marketCode: normalized.marketCode,
                channelCode: normalized.channelCode,
                hsCode: normalized.hsCode,
                calcMethod: normalized.calcMethod,
                unitAmount: normalized.unitAmount,
                percentRate: normalized.percentRate,
                percentBase: normalized.percentBase,
                currencyUomId: normalized.currencyUomId,
                effectiveFrom: normalized.effectiveFrom,
                effectiveTo: normalized.effectiveTo,
                statusId: 'ACTIVE',
                sourceType: normalized.sourceType,
                sourceRef: normalized.sourceRef,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now,
                note: normalized.note
        ]
        GenericValue row = delegator.makeValue('CarpaiCostRate', fields)
        try {
            row.create()
        } catch (Exception createEx) {
            // R2：并发同 rateKey 双创建时唯一索引拒绝失败方；回滚中止事务后回读获胜行，同体重放/异体 409
            GenericValue raced = SellerIdempotencySupport.rollbackAndFind(
                    delegator, 'CarpaiCostRate', [rateKey: rateKey], createEx)
            if (raced == null) {
                throw createEx
            }
            if (sameCostRatePayload(raced, normalized)) {
                return ok([rate: costRateDocument(raced), replayed: true], 200)
            }
            return fail(409, 40910, "成本费率幂等键并发冲突: ${rateKey}")
        }
        writeAudit('COST', 'RATE_CREATED', 'COST_RATE', row.getString('rateId'), actor,
                [rateKey: rateKey, rateTypeId: normalized.rateTypeId, scopeType: normalized.scopeType,
                 unitAmount: normalized.unitAmount, percentRate: normalized.percentRate,
                 percentBase: normalized.percentBase, currencyUomId: normalized.currencyUomId,
                 effectiveFrom: canonicalDate((Timestamp) normalized.effectiveFrom)])
        return ok([rate: costRateDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** P3 POST /rest/carpai/costs/rates/{rateId}/disable — 停用费率（不改历史快照，重复停用幂等）。 */
Map carpaiDisableCostRate() {
    try {
        String rateId = text(parameters.rateId)
        if (!rateId) {
            return fail(400, 40003, '缺少 rateId')
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiCostRate').where('rateId', rateId).queryOne()
        if (row == null) {
            return fail(404, 40422, "成本费率不存在: ${rateId}")
        }
        if (row.getString('statusId') == 'INACTIVE') {
            return ok([rateId: rateId, statusId: 'INACTIVE', replayed: true])
        }
        String actor = currentActor()
        row.set('statusId', 'INACTIVE')
        row.set('lastUpdated', UtilDateTime.nowTimestamp())
        String note = text(parameters.note)
        if (note) {
            row.set('note', note)
        }
        row.store()
        writeAudit('COST', 'RATE_DISABLED', 'COST_RATE', rateId, actor, [note: note])
        return ok([rateId: rateId, statusId: 'INACTIVE', replayed: false])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** P4 GET /rest/carpai/costs/fx-rates — 查询人工维护汇率。 */
Map carpaiListFxRates() {
    try {
        String fromCurrency = upperOrNull(parameters.fromCurrencyUomId)
        String toCurrency = upperOrNull(parameters.toCurrencyUomId)
        Timestamp asOf = parseDate(parameters.asOf)
        if (text(parameters.asOf) != null && asOf == null) {
            return fail(422, 42248, 'asOf 时间格式非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiFxRate')
                .orderBy('-effectiveFrom').queryList()
        List<Map> fxRates = rows.findAll { GenericValue row ->
            (fromCurrency == null || row.getString('fromCurrencyUomId') == fromCurrency) &&
                    (toCurrency == null || row.getString('toCurrencyUomId') == toCurrency) &&
                    (asOf == null || isEffective(row, asOf))
        }.collect { GenericValue row -> fxRateDocument(row) }
        return ok([fxRates: fxRates, count: fxRates.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** P5 POST /rest/carpai/costs/fx-rates — 新增人工汇率（fxKey 幂等，同键不同体 40910）。 */
Map carpaiCreateFxRate() {
    try {
        String fromCurrency = upperOrNull(parameters.fromCurrencyUomId)
        String toCurrency = upperOrNull(parameters.toCurrencyUomId)
        BigDecimal rate = decimalOrNull(parameters.conversionRate)
        Timestamp effectiveFrom = parseDate(parameters.effectiveFrom)
        Timestamp effectiveTo = parseDate(parameters.effectiveTo)
        String sourceType = upperOrNull(parameters.sourceType)
        String sourceRef = text(parameters.sourceRef)
        if (!isCurrency(fromCurrency) || !isCurrency(toCurrency)) {
            return fail(422, 42248, '币种必须为 3 位 ISO 大写代码')
        }
        if (fromCurrency == toCurrency) {
            return fail(422, 42248, '源币种与目标币种不能相同')
        }
        if (rate == null || rate.signum() <= 0) {
            return fail(422, 42248, 'conversionRate 必须为正数')
        }
        if (effectiveFrom == null) {
            return fail(422, 42248, '缺少或非法 effectiveFrom')
        }
        if (text(parameters.effectiveTo) != null && effectiveTo == null) {
            return fail(422, 42248, 'effectiveTo 时间格式非法')
        }
        if (effectiveTo != null && !effectiveTo.after(effectiveFrom)) {
            return fail(422, 42248, 'effectiveTo 必须晚于 effectiveFrom')
        }
        if (!sourceType || !(sourceType in SOURCE_TYPES)) {
            return fail(422, 42248, 'sourceType 非法')
        }
        if (sourceType != 'MANUAL' && !sourceRef) {
            return fail(422, 42248, '非 MANUAL 来源必须填写 sourceRef')
        }
        BigDecimal scaledRate = rate.setScale(6, RoundingMode.HALF_UP)
        String fxKey = 'FX' + sha256Hex([fromCurrency, toCurrency, canonicalDate(effectiveFrom)].join('|'))
                .substring(0, 17)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiFxRate').where('fxKey', fxKey).queryOne()
        if (existing != null) {
            boolean same = existing.getString('fromCurrencyUomId') == fromCurrency &&
                    existing.getString('toCurrencyUomId') == toCurrency &&
                    existing.getBigDecimal('conversionRate') == scaledRate &&
                    sameTimestamp(existing.getTimestamp('effectiveTo'), effectiveTo) &&
                    existing.getString('sourceType') == sourceType &&
                    existing.getString('sourceRef') == sourceRef
            if (same) {
                return ok([fxRate: fxRateDocument(existing), replayed: true], 200)
            }
            return fail(409, 40910, "汇率幂等键冲突: ${fxKey}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiFxRate', [
                fxRateId: delegator.getNextSeqId('CarpaiFxRate'),
                fxKey: fxKey,
                fromCurrencyUomId: fromCurrency,
                toCurrencyUomId: toCurrency,
                conversionRate: scaledRate,
                effectiveFrom: effectiveFrom,
                effectiveTo: effectiveTo,
                statusId: 'ACTIVE',
                sourceType: sourceType,
                sourceRef: sourceRef,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now,
                note: text(parameters.note)
        ])
        row.create()
        writeAudit('COST', 'FX_CREATED', 'FX_RATE', row.getString('fxRateId'), actor,
                [fxKey: fxKey, from: fromCurrency, to: toCurrency, rate: scaledRate.toPlainString()])
        return ok([fxRate: fxRateDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** P6 POST /rest/carpai/margin/waterfall/compute — 按订单行计算/重算利润瀑布快照。 */
Map carpaiComputeMarginWaterfall() {
    try {
        List<String> orderIds = resolveOrderIdList()
        if (orderIds == null || orderIds.isEmpty()) {
            return fail(400, 40003, '缺少 orderId 或 orderIds')
        }
        if (orderIds.size() > 200) {
            return fail(422, 42249, 'orderIds 最多 200 个')
        }
        boolean recalculate = parseBool(parameters.recalculate)
        String actor = currentActor()
        Map<String, GenericValue> orders = [:]
        Map<String, List<GenericValue>> orderItems = [:]
        for (String orderId : orderIds) {
            GenericValue order = EntityQuery.use(delegator).from('OrderHeader').where('orderId', orderId).queryOne()
            if (order == null) {
                return fail(422, 42249, "订单不存在: ${orderId}")
            }
            List<GenericValue> items = EntityQuery.use(delegator).from('OrderItem').where('orderId', orderId)
                    .orderBy('orderItemSeqId').queryList()
                    .findAll { GenericValue item -> (item.getBigDecimal('quantity') ?: BigDecimal.ZERO).signum() > 0 }
            if (items.isEmpty()) {
                return fail(422, 42249, "订单无可计算行: ${orderId}")
            }
            orders[orderId] = order
            orderItems[orderId] = items
        }
        SellerProfitResolver resolver = new SellerProfitResolver(delegator)
        List<Map> snapshots = []
        int completeCount = 0
        int incompleteCount = 0
        Map<String, Map> gapMap = [:]
        for (String orderId : orderIds) {
            GenericValue order = orders[orderId]
            List<GenericValue> items = orderItems[orderId]
            Map ctx = resolver.buildOrderContext(order, items)
            items.each { GenericValue item ->
                Map snapshot = computeAndPersistLine(order, item, ctx, recalculate, actor)
                snapshots.add(snapshot)
                if (snapshot.statusId == 'COMPLETE') {
                    completeCount++
                } else {
                    incompleteCount++
                }
                ((List) snapshot.missingComponents).each { Map gap ->
                    gapMap["${gap.componentTypeId}|${gap.reason}"] = gap
                }
            }
        }
        return ok([snapshots: snapshots, completeCount: completeCount, incompleteCount: incompleteCount,
                   gaps: gapMap.values().asList()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** P7 GET /rest/carpai/margin/waterfall — 查询落地成本快照与要素明细。 */
Map carpaiQueryMarginWaterfall() {
    try {
        Timestamp from = parseDate(parameters.from)
        Timestamp to = parseDate(parameters.to)
        if (text(parameters.from) != null && from == null) {
            return fail(422, 42249, 'from 时间格式非法')
        }
        if (text(parameters.to) != null && to == null) {
            return fail(422, 42249, 'to 时间格式非法')
        }
        if (from != null && to != null && from.after(to)) {
            return fail(422, 42249, 'from 不能晚于 to')
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        String orderId = text(parameters.orderId)
        String productId = text(parameters.productId)
        String storeId = text(parameters.storeId)
        String statusId = upperOrNull(parameters.statusId)
        String currencyUomId = upperOrNull(parameters.currencyUomId)
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLandedCost')
                .orderBy('-computedAt').queryList()
        List<GenericValue> selected = rows.findAll { GenericValue row ->
            (orderId == null || row.getString('orderId') == orderId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (storeId == null || row.getString('storeId') == storeId) &&
                    (statusId == null || row.getString('statusId') == statusId) &&
                    (currencyUomId == null || row.getString('currencyUomId') == currencyUomId) &&
                    (from == null || !row.getTimestamp('computedAt')?.before(from)) &&
                    (to == null || !row.getTimestamp('computedAt')?.after(to))
        }.take(limit)
        SellerProfitResolver resolver = new SellerProfitResolver(delegator)
        List<Map> snapshots = selected.collect { GenericValue row ->
            snapshotDocument(row, resolver.loadSnapshotItems(row.getString('landedCostId')))
        }
        Map<String, Map> gapMap = [:]
        snapshots.each { Map snapshot ->
            ((List) snapshot.missingComponents).each { Map gap ->
                gapMap["${gap.componentTypeId}|${gap.reason}"] = gap
            }
        }
        return ok([snapshots: snapshots, count: snapshots.size(), gaps: gapMap.values().asList()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** P8 GET /rest/carpai/margin/summary — 按时间/商品/品类/渠道/市场聚合真实毛利与覆盖率。 */
Map carpaiGetMarginSummary() {
    try {
        Timestamp from = parseDate(parameters.from)
        Timestamp to = parseDate(parameters.to)
        if (text(parameters.from) == null || from == null || text(parameters.to) == null || to == null) {
            return fail(422, 42249, '缺少或非法 from/to')
        }
        if (from.after(to)) {
            return fail(422, 42249, 'from 不能晚于 to')
        }
        String groupBy = (text(parameters.groupBy) ?: 'day').toLowerCase()
        if (!(groupBy in ['day', 'product', 'category', 'channel', 'market'])) {
            return fail(422, 42249, "groupBy 非法: ${groupBy}")
        }
        String storeId = text(parameters.storeId)
        String currencyUomId = upperOrNull(parameters.currencyUomId)
        if (text(parameters.currencyUomId) != null && !isCurrency(currencyUomId)) {
            return fail(422, 42249, 'currencyUomId 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiLandedCost').queryList()
        SellerProfitResolver resolver = new SellerProfitResolver(delegator)
        Map<String, Timestamp> orderDateCache = [:]
        Map<String, String> categoryCache = [:]
        Map<String, Map> groups = [:]
        Map<String, Map> gapMap = [:]
        BigDecimal netRevenueCovered = BigDecimal.ZERO.setScale(2)
        BigDecimal netRevenueTotal = BigDecimal.ZERO.setScale(2)
        for (GenericValue row : rows) {
            if (storeId != null && row.getString('storeId') != storeId) {
                continue
            }
            if (currencyUomId != null && row.getString('currencyUomId') != currencyUomId) {
                continue
            }
            String orderId = row.getString('orderId')
            if (!orderDateCache.containsKey(orderId)) {
                GenericValue order = EntityQuery.use(delegator).from('OrderHeader').where('orderId', orderId).queryOne()
                orderDateCache[orderId] = order?.getTimestamp('orderDate')
            }
            Timestamp orderDate = orderDateCache[orderId]
            if (orderDate == null || orderDate.before(from) || orderDate.after(to)) {
                continue
            }
            boolean complete = row.getString('statusId') == 'COMPLETE'
            BigDecimal netRevenue = row.getBigDecimal('netRevenue') ?: BigDecimal.ZERO.setScale(2)
            netRevenueTotal = netRevenueTotal.add(netRevenue)
            if (complete) {
                netRevenueCovered = netRevenueCovered.add(netRevenue)
            } else {
                parseMissingComponents(row.getString('missingComponents')).each { Map gap ->
                    gapMap["${gap.componentTypeId}|${gap.reason}"] = gap
                }
            }
            String bucket = resolver.summaryBucket(row, groupBy, orderDate, categoryCache)
            String currency = row.getString('currencyUomId')
            String key = "${bucket}|${currency}"
            if (!groups.containsKey(key)) {
                groups[key] = [bucket: bucket, currencyUomId: currency,
                               netRevenue: BigDecimal.ZERO.setScale(2), totalCost: BigDecimal.ZERO.setScale(2),
                               grossProfit: BigDecimal.ZERO.setScale(2),
                               lineCount: 0, completeCount: 0, incompleteCount: 0]
            }
            Map group = groups[key]
            group.lineCount = ((Integer) group.lineCount) + 1
            if (complete) {
                group.completeCount = ((Integer) group.completeCount) + 1
                group.netRevenue = ((BigDecimal) group.netRevenue).add(netRevenue)
                group.totalCost = ((BigDecimal) group.totalCost)
                        .add(row.getBigDecimal('totalCost') ?: BigDecimal.ZERO.setScale(2))
                group.grossProfit = ((BigDecimal) group.grossProfit)
                        .add(row.getBigDecimal('grossProfit') ?: BigDecimal.ZERO.setScale(2))
            } else {
                group.incompleteCount = ((Integer) group.incompleteCount) + 1
            }
        }
        List<Map> outRows = groups.values().sort { Map a, Map b -> a.bucket <=> b.bucket }.collect { Map group ->
            BigDecimal netRevenue = (BigDecimal) group.netRevenue
            BigDecimal grossProfit = (BigDecimal) group.grossProfit
            [bucket: group.bucket,
             currencyUomId: group.currencyUomId,
             netRevenue: scale2(netRevenue),
             totalCost: scale2((BigDecimal) group.totalCost),
             grossProfit: scale2(grossProfit),
             grossMarginRate: netRevenue.signum() == 0 ? null :
                     grossProfit.divide(netRevenue, 6, RoundingMode.HALF_UP),
             lineCount: group.lineCount,
             completeCount: group.completeCount,
             incompleteCount: group.incompleteCount]
        }
        Map coverage = [
                netRevenueCovered: scale2(netRevenueCovered),
                netRevenueTotal: scale2(netRevenueTotal),
                ratio: netRevenueTotal.signum() == 0 ? null :
                        netRevenueCovered.divide(netRevenueTotal, 6, RoundingMode.HALF_UP)
        ]
        return ok([range: [from: from.toString(), to: to.toString()], groupBy: groupBy, rows: outRows,
                   gaps: gapMap.values().asList(), coverage: coverage,
                   scope_filter_applied: storeId != null])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** P9 GET /rest/carpai/margin/gaps — 按商品/市场/渠道检查 8 个必需成本要素的配置缺口。 */
Map carpaiListMarginGaps() {
    try {
        String productId = text(parameters.productId)
        String marketCode = upperOrNull(parameters.marketCode)
        String channelCode = upperOrNull(parameters.channelCode)
        if (marketCode != null && !(marketCode in MARKET_CODES)) {
            return fail(422, 42249, "marketCode 非法: ${marketCode}")
        }
        if (channelCode != null && !(channelCode in CHANNEL_CODES)) {
            return fail(422, 42249, "channelCode 非法: ${channelCode}")
        }
        Timestamp asOf = parseDate(parameters.asOf) ?: UtilDateTime.nowTimestamp()
        if (text(parameters.asOf) != null && parseDate(parameters.asOf) == null) {
            return fail(422, 42249, 'asOf 时间格式非法')
        }
        GenericValue product = productId ?
                EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() : null
        SellerProfitResolver resolver = new SellerProfitResolver(delegator)
        String categoryCode = productId ? resolver.resolveCategoryCode(productId, product) : null
        String hsCode = productId ? resolver.resolveHsCode(productId) : null
        List<Map> gaps = []
        List<Map> resolved = []
        for (String component : REQUIRED_COMPONENTS) {
            Map result = resolver.resolveRateForScope(component, productId, categoryCode, channelCode, marketCode,
                    hsCode, asOf)
            GenericValue rate = (GenericValue) result.rate
            if (rate == null) {
                gaps.add([componentTypeId: component, reason: result.missingReason,
                          scope: [productId: productId, categoryCode: categoryCode, marketCode: marketCode,
                                  channelCode: channelCode, hsCode: hsCode]])
            } else {
                resolved.add([componentTypeId: component, rate: costRateDocument(rate)])
            }
        }
        return ok([gaps: gaps, resolved: resolved])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSellerProfitServices')
        return fail(500, 50001, e.getMessage())
    }
}

// ==================== 参数校验与通用工具 ====================

private String normalizeCostRateInput(Map params, Map<String, Object> out) {
    String rateTypeId = upperOrNull(params.rateTypeId)
    String scopeType = upperOrNull(params.scopeType)
    if (!rateTypeId || !(rateTypeId in RATE_TYPES)) {
        return "rateTypeId 非法: ${rateTypeId}"
    }
    if (!scopeType || !(scopeType in SCOPE_TYPES)) {
        return "scopeType 非法: ${scopeType}"
    }
    String productId = text(params.productId)
    String categoryCode = upperOrNull(params.categoryCode)
    String marketCode = upperOrNull(params.marketCode)
    String channelCode = upperOrNull(params.channelCode)
    String hsCode = text(params.hsCode)
    boolean needsProduct = scopeType.startsWith('PRODUCT')
    boolean needsCategory = scopeType.startsWith('CATEGORY')
    boolean needsMarket = scopeType.contains('_MKT')
    boolean needsChannel = scopeType.endsWith('_CH')
    if (needsProduct && !productId) {
        return "scopeType=${scopeType} 必须提供 productId"
    }
    if (needsCategory && !categoryCode) {
        return "scopeType=${scopeType} 必须提供 categoryCode"
    }
    if (needsMarket && !marketCode) {
        return "scopeType=${scopeType} 必须提供 marketCode"
    }
    if (needsChannel && !channelCode) {
        return "scopeType=${scopeType} 必须提供 channelCode"
    }
    if (!needsProduct && productId) {
        return "scopeType=${scopeType} 不允许提供 productId"
    }
    if (!needsCategory && categoryCode) {
        return "scopeType=${scopeType} 不允许提供 categoryCode"
    }
    if (!needsMarket && marketCode) {
        return "scopeType=${scopeType} 不允许提供 marketCode"
    }
    if (!needsChannel && channelCode) {
        return "scopeType=${scopeType} 不允许提供 channelCode"
    }
    if (productId && EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() == null) {
        return "商品不存在: ${productId}"
    }
    if (categoryCode && !(categoryCode in CATEGORY_CODES)) {
        return "categoryCode 非法: ${categoryCode}"
    }
    if (marketCode && !(marketCode in MARKET_CODES)) {
        return "marketCode 非法: ${marketCode}"
    }
    if (channelCode && !(channelCode in CHANNEL_CODES)) {
        return "channelCode 非法: ${channelCode}"
    }
    if (rateTypeId == 'DUTY') {
        if (!needsMarket) {
            return 'DUTY 费率 scopeType 必须包含市场维度'
        }
        if (!hsCode || !(hsCode ==~ /^[0-9.]{6,12}$/)) {
            return 'DUTY 费率必须提供合法 hsCode（6-12 位数字/点号）'
        }
    } else if (hsCode) {
        return '仅 DUTY 费率可提供 hsCode'
    }
    String calcMethod = upperOrNull(params.calcMethod)
    BigDecimal unitAmount = decimalOrNull(params.unitAmount)
    BigDecimal percentRate = decimalOrNull(params.percentRate)
    String percentBase = upperOrNull(params.percentBase)
    List<String> fixedOnly = ['PURCHASE', 'FIRST_LEG', 'LAST_MILE', 'WAREHOUSE']
    List<String> percentOnly = ['PAYMENT_FEE', 'COMMISSION', 'RETURN_LOSS']
    if (rateTypeId in fixedOnly && calcMethod != 'FIXED_PER_UNIT') {
        return "${rateTypeId} 仅支持 FIXED_PER_UNIT"
    }
    if (rateTypeId in percentOnly && calcMethod != 'PERCENT') {
        return "${rateTypeId} 仅支持 PERCENT"
    }
    if (rateTypeId in ['DUTY', 'COMPLIANCE'] && !(calcMethod in ['FIXED_PER_UNIT', 'PERCENT'])) {
        return "${rateTypeId} 仅支持 FIXED_PER_UNIT 或 PERCENT"
    }
    if (calcMethod == 'FIXED_PER_UNIT') {
        if (unitAmount == null || unitAmount.signum() < 0) {
            return 'FIXED_PER_UNIT 必须提供非负 unitAmount'
        }
        if (percentRate != null || percentBase) {
            return 'FIXED_PER_UNIT 不允许提供 percentRate/percentBase'
        }
    } else {
        if (percentRate == null || percentRate.signum() < 0 || percentRate > BigDecimal.ONE) {
            return 'PERCENT 必须提供 0-1 之间的 percentRate'
        }
        if (unitAmount != null) {
            return 'PERCENT 不允许提供 unitAmount'
        }
        if (!percentBase || !(percentBase in PERCENT_BASES)) {
            return 'PERCENT 必须提供合法 percentBase'
        }
        if (rateTypeId == 'DUTY' && percentBase != 'DECLARED_VALUE') {
            return 'DUTY 的 percentBase 必须为 DECLARED_VALUE'
        }
        if (rateTypeId in percentOnly && percentBase == 'DECLARED_VALUE') {
            return "${rateTypeId} 的 percentBase 不能为 DECLARED_VALUE"
        }
    }
    String currencyUomId = upperOrNull(params.currencyUomId)
    if (!isCurrency(currencyUomId)) {
        return 'currencyUomId 必须为 3 位 ISO 大写代码'
    }
    Timestamp effectiveFrom = parseDate(params.effectiveFrom)
    Timestamp effectiveTo = parseDate(params.effectiveTo)
    if (effectiveFrom == null) {
        return '缺少或非法 effectiveFrom'
    }
    if (text(params.effectiveTo) != null && effectiveTo == null) {
        return 'effectiveTo 时间格式非法'
    }
    if (effectiveTo != null && !effectiveTo.after(effectiveFrom)) {
        return 'effectiveTo 必须晚于 effectiveFrom'
    }
    String sourceType = upperOrNull(params.sourceType)
    String sourceRef = text(params.sourceRef)
    if (!sourceType || !(sourceType in SOURCE_TYPES)) {
        return 'sourceType 非法'
    }
    if (sourceType != 'MANUAL' && !sourceRef) {
        return '非 MANUAL 来源必须填写 sourceRef'
    }
    out.putAll([
            rateTypeId: rateTypeId,
            scopeType: scopeType,
            productId: productId,
            categoryCode: categoryCode,
            marketCode: marketCode,
            channelCode: channelCode,
            hsCode: hsCode,
            calcMethod: calcMethod,
            unitAmount: unitAmount == null ? null : scale2(unitAmount),
            percentRate: percentRate == null ? null : percentRate.setScale(6, RoundingMode.HALF_UP),
            percentBase: percentBase,
            currencyUomId: currencyUomId,
            effectiveFrom: effectiveFrom,
            effectiveTo: effectiveTo,
            sourceType: sourceType,
            sourceRef: sourceRef,
            note: text(params.note)
    ])
    return null
}

private boolean sameCostRatePayload(GenericValue existing, Map<String, Object> n) {
    return existing.getString('rateTypeId') == n.rateTypeId &&
            existing.getString('scopeType') == n.scopeType &&
            existing.getString('productId') == n.productId &&
            existing.getString('categoryCode') == n.categoryCode &&
            existing.getString('marketCode') == n.marketCode &&
            existing.getString('channelCode') == n.channelCode &&
            existing.getString('hsCode') == n.hsCode &&
            existing.getString('calcMethod') == n.calcMethod &&
            decimalEquals(existing.getBigDecimal('unitAmount'), (BigDecimal) n.unitAmount) &&
            decimalEquals(existing.getBigDecimal('percentRate'), (BigDecimal) n.percentRate) &&
            existing.getString('percentBase') == n.percentBase &&
            existing.getString('currencyUomId') == n.currencyUomId &&
            sameTimestamp(existing.getTimestamp('effectiveTo'), (Timestamp) n.effectiveTo) &&
            existing.getString('sourceType') == n.sourceType &&
            existing.getString('sourceRef') == n.sourceRef
}

private Map computeAndPersistLine(GenericValue order, GenericValue item, Map ctx, boolean recalculate,
                                  String actor) {
    SellerProfitResolver resolver = new SellerProfitResolver(delegator)
    String orderId = order.getString('orderId')
    String seq = item.getString('orderItemSeqId')
    String productId = item.getString('productId')
    String idempotencyKey = 'LC' + sha256Hex("${orderId}|${seq}|${CALC_VERSION}").substring(0, 17)
    GenericValue existing = EntityQuery.use(delegator).from('CarpaiLandedCost')
            .where('idempotencyKey', idempotencyKey).queryOne()
    if (existing != null && !recalculate) {
        return snapshotDocument(existing, resolver.loadSnapshotItems(existing.getString('landedCostId')))
    }
    BigDecimal quantity = item.getBigDecimal('quantity')
    BigDecimal itemAmount = (BigDecimal) ctx.itemAmounts[seq]
    BigDecimal discountAmount = (BigDecimal) ctx.discountAmounts[seq]
    BigDecimal netRevenue = scale2(itemAmount.subtract(discountAmount))
    String currency = (String) ctx.currencyUomId
    Timestamp asOf = order.getTimestamp('orderDate') ?: UtilDateTime.nowTimestamp()
    GenericValue product = EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne()
    String categoryCode = resolver.resolveCategoryCode(productId, product)
    String hsCode = resolver.resolveHsCode(productId)
    Map<String, BigDecimal> resolvedAmounts = [:]
    List<Map> componentResults = []
    List<Map> gaps = []
    Map lineCtx = new HashMap(ctx)
    lineCtx.quantity = quantity
    lineCtx.itemAmount = itemAmount
    lineCtx.netRevenue = netRevenue
    Map scope = [marketCode: ctx.marketCode, channelCode: ctx.channelCode, productId: productId,
                 categoryCode: categoryCode, hsCode: hsCode]
    for (String component : REQUIRED_COMPONENTS) {
        Map result = resolver.resolveComponent(component, lineCtx, productId, categoryCode, hsCode, asOf,
                resolvedAmounts)
        componentResults.add(result)
        if (result.statusId == 'RESOLVED') {
            resolvedAmounts[component] = (BigDecimal) result.amount
        } else {
            gaps.add([componentTypeId: component, reason: result.missingReason, scope: scope])
        }
    }
    Map complianceResult = resolver.resolveComponent('COMPLIANCE', lineCtx, productId, categoryCode, hsCode, asOf,
            resolvedAmounts)
    if (complianceResult.rate != null) {
        componentResults.add(complianceResult)
        if (complianceResult.statusId == 'RESOLVED') {
            resolvedAmounts.COMPLIANCE = (BigDecimal) complianceResult.amount
        } else {
            gaps.add([componentTypeId: 'COMPLIANCE', reason: complianceResult.missingReason, scope: scope])
        }
    } else {
        Map ruleCompliance = resolveComplianceFromRules(lineCtx, productId, categoryCode, (String) ctx.marketCode,
                asOf, resolver)
        if (!ruleCompliance.isEmpty()) {
            componentResults.add(ruleCompliance)
            if (ruleCompliance.statusId == 'RESOLVED') {
                resolvedAmounts.COMPLIANCE = (BigDecimal) ruleCompliance.amount
            } else if (ruleCompliance.statusId == 'MISSING') {
                gaps.add([componentTypeId: 'COMPLIANCE', reason: ruleCompliance.missingReason, scope: scope])
            }
        }
    }
    String statusId = gaps.isEmpty() ? 'COMPLETE' : 'INCOMPLETE'
    BigDecimal totalCost = null
    BigDecimal grossProfit = null
    BigDecimal grossMarginRate = null
    if (statusId == 'COMPLETE') {
        BigDecimal sum = BigDecimal.ZERO
        resolvedAmounts.values().each { BigDecimal value -> sum = sum.add(value) }
        totalCost = scale2(sum)
        grossProfit = scale2(netRevenue.subtract(totalCost))
        grossMarginRate = netRevenue.signum() == 0 ? null :
                grossProfit.divide(netRevenue, 6, RoundingMode.HALF_UP)
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    int revision = 1
    GenericValue snapshotRow
    if (existing != null) {
        snapshotRow = existing
        revision = (existing.getBigDecimal('revision')?.intValue() ?: 1) + 1
        List<GenericValue> oldItems = EntityQuery.use(delegator).from('CarpaiLandedCostItem')
                .where('landedCostId', existing.getString('landedCostId')).queryList()
        oldItems.each { GenericValue oldItem -> oldItem.remove() }
    } else {
        snapshotRow = delegator.makeValue('CarpaiLandedCost', [
                landedCostId: delegator.getNextSeqId('CarpaiLandedCost'),
                idempotencyKey: idempotencyKey,
                calcVersion: CALC_VERSION,
                createdDate: now
        ])
    }
    Map<String, Object> fields = [
            orderId: orderId,
            orderItemSeqId: seq,
            productId: productId,
            storeId: ctx.storeId,
            channelCode: ctx.channelCode,
            marketCode: ctx.marketCode,
            quantity: quantity,
            currencyUomId: currency,
            itemAmount: scale2(itemAmount),
            discountAmount: scale2(discountAmount),
            netRevenue: netRevenue,
            totalCost: totalCost,
            grossProfit: grossProfit,
            grossMarginRate: grossMarginRate,
            statusId: statusId,
            missingComponents: JsonOutput.toJson(gaps),
            computedAt: now,
            revision: new BigDecimal(revision),
            createdByUserLogin: actor,
            lastUpdated: now
    ]
    fields.each { String key, Object value -> snapshotRow.set(key, value) }
    if (existing == null) {
        snapshotRow.create()
    } else {
        snapshotRow.store()
    }
    List<GenericValue> createdItems = []
    for (Map result : componentResults) {
        GenericValue rate = (GenericValue) result.rate
        GenericValue itemRow = delegator.makeValue('CarpaiLandedCostItem', [
                costItemId: delegator.getNextSeqId('CarpaiLandedCostItem'),
                landedCostId: snapshotRow.getString('landedCostId'),
                orderId: orderId,
                orderItemSeqId: seq,
                componentTypeId: result.componentTypeId,
                rateId: rate?.getString('rateId'),
                rateKey: rate?.getString('rateKey'),
                calcMethod: result.calcMethod,
                percentBase: result.percentBase,
                unitAmount: result.unitAmount == null ? null : scale2((BigDecimal) result.unitAmount),
                percentRate: result.percentRate,
                basisAmount: result.basisAmount,
                amount: result.amount == null ? scale2(BigDecimal.ZERO) : scale2((BigDecimal) result.amount),
                currencyUomId: currency,
                fxRate: result.fxRate,
                statusId: result.statusId,
                missingReason: result.missingReason,
                sourceType: rate?.getString('sourceType') ?: result.sourceType,
                sourceRef: rate?.getString('sourceRef') ?: result.sourceRef
        ])
        itemRow.create()
        createdItems.add(itemRow)
    }
    writeAudit('COST', existing == null ? 'WATERFALL_COMPUTED' : 'WATERFALL_RECOMP', 'LANDED_COST',
            snapshotRow.getString('landedCostId'), actor,
            [orderId: orderId, orderItemSeqId: seq, statusId: statusId, revision: revision,
             gaps: gaps.collect { Map gap -> "${gap.componentTypeId}:${gap.reason}" }])
    return snapshotDocument(snapshotRow, createdItems)
}

/**
 * Task 8：无显式 COMPLIANCE 费率时，从合规知识库读取 品类×市场 规则估算成本。
 * - VERIFIED_ACTIVE 规则成本可承诺：汇总并按汇率折算为订单币种，按单件 × 数量计入 RESOLVED；
 * - 已复核规则缺估算成本或汇率缺失：返回 MISSING（COST_MISSING / FX_RATE_MISSING）并进入缺口；
 * - 仅未复核候选估算：返回 REFERENCE（不计入 totalCost/毛利，仅作参考提示）；
 * - 无适用规则或缺少品类/市场上下文：返回 null（沿用 COMPLIANCE 可选语义，不猜测）。
 */
private Map resolveComplianceFromRules(Map lineCtx, String productId, String categoryCode, String marketCode,
                                       Timestamp asOf, SellerProfitResolver resolver) {
    if (!categoryCode || !marketCode) {
        return [:]
    }
    SellerComplianceResolver complianceResolver = new SellerComplianceResolver(delegator)
    Map lookup = complianceResolver.lookup(categoryCode, marketCode, productId, asOf)
    Map costSummary = (Map) lookup.costSummary
    List<Map> verified = (List<Map>) costSummary.verified
    List<String> missingCost = (List<String>) costSummary.verifiedRulesMissingCost
    List<Map> reference = (List<Map>) costSummary.reference
    String orderCurrency = (String) lineCtx.currencyUomId
    BigDecimal quantity = (BigDecimal) lineCtx.quantity
    if (!missingCost.isEmpty()) {
        return [componentTypeId: 'COMPLIANCE', statusId: 'MISSING', amount: scale2(BigDecimal.ZERO),
                missingReason: 'COST_MISSING', rate: null, calcMethod: 'FIXED_PER_UNIT', percentBase: null,
                unitAmount: null, percentRate: null, basisAmount: null, fxRate: null,
                sourceType: 'COMPLIANCE_RULE', sourceRef: joinComplianceRuleRefs(lookup, ['VERIFIED_ACTIVE'], false)]
    }
    if (!verified.isEmpty()) {
        Map converted = convertComplianceCost(verified, orderCurrency, asOf, resolver)
        if (!converted.fxMissing) {
            BigDecimal perUnit = (BigDecimal) converted.perUnit
            return [componentTypeId: 'COMPLIANCE', statusId: 'RESOLVED', calcMethod: 'FIXED_PER_UNIT',
                    percentBase: null, unitAmount: perUnit, percentRate: null, basisAmount: null,
                    amount: scale2(perUnit * quantity), fxRate: null, missingReason: null, rate: null,
                    sourceType: 'COMPLIANCE_RULE', sourceRef: joinComplianceRuleRefs(lookup, ['VERIFIED_ACTIVE'], true)]
        }
        return [componentTypeId: 'COMPLIANCE', statusId: 'MISSING', amount: scale2(BigDecimal.ZERO),
                missingReason: 'FX_RATE_MISSING', rate: null, calcMethod: 'FIXED_PER_UNIT', percentBase: null,
                unitAmount: null, percentRate: null, basisAmount: null, fxRate: null,
                sourceType: 'COMPLIANCE_RULE', sourceRef: joinComplianceRuleRefs(lookup, ['VERIFIED_ACTIVE'], true)]
    }
    if (!reference.isEmpty()) {
        Map converted = convertComplianceCost(reference, orderCurrency, asOf, resolver)
        BigDecimal perUnit = converted.fxMissing ? null : (BigDecimal) converted.perUnit
        BigDecimal amount = perUnit == null ? BigDecimal.ZERO : scale2(perUnit * quantity)
        return [componentTypeId: 'COMPLIANCE', statusId: 'REFERENCE', calcMethod: 'FIXED_PER_UNIT',
                percentBase: null, unitAmount: perUnit, percentRate: null, basisAmount: null, amount: amount,
                fxRate: null, missingReason: 'UNVERIFIED', rate: null, sourceType: 'COMPLIANCE_RULE',
                sourceRef: joinComplianceRuleRefs(lookup, ['PENDING_REVIEW', 'DRAFT'], true)]
    }
    return [:]
}

private Map convertComplianceCost(List<Map> entries, String orderCurrency, Timestamp asOf,
                                  SellerProfitResolver resolver) {
    BigDecimal perUnit = BigDecimal.ZERO
    boolean fxMissing = false
    for (Map entry : entries) {
        BigDecimal fx = resolver.resolveFxRate((String) entry.currencyUomId, orderCurrency, asOf)
        if (fx == null) {
            fxMissing = true
            break
        }
        perUnit = perUnit.add(((BigDecimal) entry.amount) * fx)
    }
    return [perUnit: perUnit, fxMissing: fxMissing]
}

private String joinComplianceRuleRefs(Map lookup, List<String> states, boolean onlyWithCost) {
    List<String> refs = ((List<Map>) lookup.rules).findAll { Map rule ->
        rule.effectiveState in states && (!onlyWithCost || rule.estimatedCost != null)
    }.collect { Map rule -> "${rule.ruleCode}@${rule.version}" }
    String joined = refs.join(',')
    return joined.length() > 255 ? joined.take(255) : joined
}

private List<String> resolveOrderIdList() {
    Set<String> ids = new LinkedHashSet<>()
    Object raw = parameters.orderIds
    if (raw instanceof List) {
        raw.each { Object value ->
            if (text(value)) {
                ids.add(text(value))
            }
        }
    } else if (raw != null) {
        raw.toString().split(',').each { String value ->
            if (text(value)) {
                ids.add(text(value))
            }
        }
    }
    String single = text(parameters.orderId)
    if (single) {
        ids.add(single)
    }
    return ids.asList()
}

private String currentActor() {
    return parameters.userLogin?.getString('userLoginId') ?: 'system'
}

private void rollbackQuietly() {
    try {
        org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
    } catch (Exception ignored) {
        Debug.logWarning(ignored, 'CarpaiSellerProfitServices: rollback 失败')
    }
}

private void writeAudit(String domain, String eventType, String targetType, String targetId, String actor,
                        Map detail) {
    try {
        delegator.makeValue('CarpaiSellerDataAudit', [
                auditId: delegator.getNextSeqId('CarpaiSellerDataAudit'),
                domain: domain,
                eventType: eventType,
                targetType: targetType,
                targetId: targetId,
                actor: actor ?: 'system',
                detail: JsonOutput.toJson(detail ?: [:]),
                createdDate: UtilDateTime.nowTimestamp()
        ]).create()
    } catch (Exception e) {
        Debug.logWarning(e, 'CarpaiSellerProfitServices: 审计写入失败')
    }
}
