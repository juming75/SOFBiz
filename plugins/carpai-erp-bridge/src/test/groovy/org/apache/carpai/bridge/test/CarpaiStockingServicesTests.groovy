package org.apache.carpai.bridge.test

import java.sql.Timestamp
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * P1b 海外仓备货决策服务回归（seller-data-decisions Task 6）。
 * 测试事务回滚，不污染演示数据；覆盖档案/参数/在途/规则校验与幂等、四类建议、缺口与人工确认。
 */
@JunitJupiterTest
class CarpaiStockingServicesTests implements JupiterTestHelper {

    private static final Timestamp AS_OF = Timestamp.valueOf('2026-12-20 10:00:00')
    private static final String DEFAULT_CONFIG = '{"minHistoryDays":30,"minSampleOrders":10,' +
            '"trialMaxDailySales":2,"trialMaxQty":100,"trialDays":14,"rangePct":0.2,' +
            '"minMarginRate":0.15,"highTurnoverDays":120,"negativeGrowthThreshold":-0.3,' +
            '"weights":{"demand":0.4,"margin":0.3,"turnover":0.2,"return":0.1}}'

    @Test
    void warehouseParamInboundValidationAndIdempotency() {
        GenericValue userLogin = getUserLogin('admin')
        seedFacility('UTWHF01', 'UT 海外仓 01')
        Map created = seedWarehouse('UTWH-US-01', 'UTWHF01', 'US', 'THIRD_PARTY')
        assert created.code == 0: "创建海外仓失败: ${created}"
        assert created.httpResponseStatus == 201
        assert created.data.warehouse.warehouseCode == 'UTWH-US-01'
        String warehouseId = created.data.warehouse.warehouseId

        Map dupCode = getDispatcher().runSync('carpaiCreateOverseasWarehouse', [
                userLogin: userLogin, warehouseCode: 'UTWH-US-01', warehouseName: 'dup',
                warehouseType: 'THIRD_PARTY', platformCode: 'ALI', marketCode: 'US', countryCode: 'US',
                facilityId: 'UTWHF01', sourceType: 'MANUAL'])
        assert dupCode.code == 40910
        Map missingFacility = getDispatcher().runSync('carpaiCreateOverseasWarehouse', [
                userLogin: userLogin, warehouseCode: 'UTWH-US-99', warehouseName: 'no facility',
                warehouseType: 'THIRD_PARTY', platformCode: 'ALI', marketCode: 'US', countryCode: 'US',
                facilityId: 'NOT-EXIST-FACILITY', sourceType: 'MANUAL'])
        assert missingFacility.code == 42250

        Map paramBody = [paramType: 'LEAD_TIME_DAYS', scopeType: 'WAREHOUSE', warehouseId: warehouseId,
                         paramValue: 10, effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE']
        Map paramFirst = seedParam(paramBody)
        assert paramFirst.code == 0: "创建参数失败: ${paramFirst}"
        assert paramFirst.httpResponseStatus == 201
        Map paramReplay = seedParam(paramBody)
        assert paramReplay.code == 0 && paramReplay.data.replayed == true
        Map paramConflict = seedParam(paramBody + [paramValue: 12])
        assert paramConflict.code == 40910
        Map paramInvalid = seedParam([paramType: 'MOQ', scopeType: 'WAREHOUSE', warehouseId: warehouseId,
                                      paramValue: 0, effectiveFrom: '2026-01-01 00:00:00', sourceType: 'MANUAL'])
        assert paramInvalid.code == 42250
        Map paramMissingProduct = seedParam([paramType: 'LEAD_TIME_DAYS', scopeType: 'WAREHOUSE_PRODUCT',
                                             warehouseId: warehouseId, paramValue: 5,
                                             effectiveFrom: '2026-01-01 00:00:00', sourceType: 'MANUAL'])
        assert paramMissingProduct.code == 42250

        seedProduct('UTSTKP1', '481910', 100.00)
        Map inboundBody = [requestId: 'UTSI-REQ-01', warehouseId: warehouseId, productId: 'UTSTKP1',
                           quantity: 20, etaDate: '2026-12-25 00:00:00', sourceType: 'FIXTURE']
        Map inboundFirst = seedInbound(inboundBody)
        assert inboundFirst.code == 0: "创建在途失败: ${inboundFirst}"
        assert inboundFirst.httpResponseStatus == 201
        Map inboundReplay = seedInbound(inboundBody)
        assert inboundReplay.code == 0 && inboundReplay.data.replayed == true
        Map inboundConflict = seedInbound(inboundBody + [quantity: 25])
        assert inboundConflict.code == 40901
        Map inboundMissingWarehouse = seedInbound(inboundBody + [requestId: 'UTSI-REQ-02',
                                                                 warehouseId: 'NOT-EXIST-WH'])
        assert inboundMissingWarehouse.code == 42250

        Map params = getDispatcher().runSync('carpaiListStockingParams', [
                userLogin: userLogin, warehouseId: warehouseId, paramType: 'LEAD_TIME_DAYS'])
        assert params.code == 0 && params.data.params.any { it.paramId == paramFirst.data.param.paramId }
        Map inbounds = getDispatcher().runSync('carpaiListStockingInbounds', [
                userLogin: userLogin, warehouseId: warehouseId, productId: 'UTSTKP1'])
        assert inbounds.code == 0 && inbounds.data.inbounds.any { it.requestId == 'UTSI-REQ-01' }
        Map warehouses = getDispatcher().runSync('carpaiListOverseasWarehouses', [
                userLogin: userLogin, marketCode: 'US'])
        assert warehouses.code == 0 && warehouses.data.warehouses.any { it.warehouseId == warehouseId }
    }

    @Test
    void ruleCreateActivateRetireAndConfigValidation() {
        GenericValue userLogin = getUserLogin('admin')
        Map invalidConfig = seedRule('UTRULED-BAD', '{"minHistoryDays":30}')
        assert invalidConfig.code == 42251: "非法配置应 42251，实际 ${invalidConfig}"
        Map rule1 = seedRule('UTRULED-1', DEFAULT_CONFIG)
        assert rule1.code == 0: "创建规则失败: ${rule1}"
        assert rule1.data.rule.statusId == 'DRAFT'
        assert rule1.data.rule.configHash.size() == 32
        Map dupRule = seedRule('UTRULED-1', DEFAULT_CONFIG)
        assert dupRule.code == 40910
        Map rule2 = seedRule('UTRULED-2', DEFAULT_CONFIG)
        assert rule2.code == 0

        Map beforeRules = getDispatcher().runSync('carpaiListStockingRules', [userLogin: userLogin])
        String previousActive = (String) beforeRules.data.activeRuleVersionId
        Map activate1 = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'UTRULED-1'])
        assert activate1.code == 0 && activate1.data.statusId == 'ACTIVE'
        assert activate1.data.retiredRuleVersionId == previousActive
        Map activate2 = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'UTRULED-2'])
        assert activate2.code == 0 && activate2.data.retiredRuleVersionId == 'UTRULED-1'
        Map rules = getDispatcher().runSync('carpaiListStockingRules', [userLogin: userLogin])
        assert rules.data.activeRuleVersionId == 'UTRULED-2'
        assert rules.data.rules.find { it.ruleVersionId == 'UTRULED-1' }.statusId == 'RETIRED'
        Map activateAgain = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'UTRULED-2'])
        assert activateAgain.code == 40911
        Map activateMissing = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'NOT-EXIST-RULE'])
        assert activateMissing.code == 40427
    }

    @Test
    void computesFourAdviceTypesIdempotencyHistoryAndConfirm() {
        GenericValue userLogin = getUserLogin('admin')
        seedFacility('UTWHF03', 'UT 海外仓 03')
        String warehouseId = seedWarehouse('UTWH-US-03', 'UTWHF03', 'US', 'THIRD_PARTY').data.warehouse.warehouseId
        seedStandardParams(warehouseId)
        seedStandardRates()
        seedProduct('UTSTK01', '481910', 100.00)
        seedProduct('UTSTK02', '481910', 100.00)
        seedProduct('UTSTK03', '481910', 100.00)
        seedProduct('UTSTK04', '481910', 100.00)
        seedStockPattern('UTSTK01', 4, 7, 100.00)
        seedTrialPattern('UTSTK02', 100.00)
        seedStockPattern('UTSTK03', 4, 7, 50.00)
        Map rule = seedRule('UTRULED-C', DEFAULT_CONFIG)
        assert rule.code == 0
        Map activated = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'UTRULED-C'])
        assert activated.code == 0

        List<String> productIds = ['UTSTK01', 'UTSTK02', 'UTSTK03', 'UTSTK04']
        Map result = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productIds: productIds,
                asOfDate: '2026-12-20'])
        assert result.code == 0: "计算备货建议失败: ${result}"
        assert result.data.counts.STOCK >= 1 && result.data.counts.TRIAL >= 1
        assert result.data.counts.DO_NOT_STOCK >= 1 && result.data.counts.INSUFFICIENT_DATA >= 1
        Map stock = result.data.advice.find { it.productId == 'UTSTK01' }
        Map trial = result.data.advice.find { it.productId == 'UTSTK02' }
        Map noStock = result.data.advice.find { it.productId == 'UTSTK03' }
        Map insufficient = result.data.advice.find { it.productId == 'UTSTK04' }
        assert stock.adviceType == 'STOCK'
        assert dec(stock.qtyMin) == 30 && dec(stock.qtyMax) == 40
        assert dec(stock.reorderPoint) == 26
        assert stock.score != null && stock.gaps.isEmpty()
        assert stock.signalsSnapshot.historyDays == 67
        assert stock.assumptions.size() > 0
        assert stock.reasons.any { it.gate == 'DATA_SUFFICIENCY' && it.passed == true }
        assert trial.adviceType == 'TRIAL'
        assert dec(trial.qtyMin) == 10 && dec(trial.qtyMax) == 10
        assert trial.reorderPoint == null && trial.score != null
        assert trial.assumptions.any { ((String) it).contains('试销') }
        assert noStock.adviceType == 'DO_NOT_STOCK'
        assert noStock.qtyMin == null && noStock.qtyMax == null && noStock.reorderPoint == null
        assert noStock.score != null
        assert noStock.reasons.any { it.gate == 'UNIT_MARGIN' && it.passed == false }
        assert insufficient.adviceType == 'INSUFFICIENT_DATA'
        assert insufficient.qtyMin == null && insufficient.qtyMax == null && insufficient.score == null
        assert insufficient.gaps.isEmpty()
        assert insufficient.reasons.any { it.gate == 'DATA_SUFFICIENCY' && it.passed == false }

        Map replay = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productIds: productIds,
                asOfDate: '2026-12-20'])
        assert replay.data.replayedCount == 4
        assert replay.data.advice.find { it.productId == 'UTSTK01' }.adviceId == stock.adviceId

        Map confirm = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: stock.adviceId, decision: 'ADOPTED'])
        assert confirm.code == 0: "确认失败: ${confirm}"
        assert confirm.httpResponseStatus == 201
        assert dec(confirm.data.confirmation.confirmedQtyMin) == 30
        assert dec(confirm.data.confirmation.confirmedQtyMax) == 40
        Map confirmReplay = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: stock.adviceId, decision: 'ADOPTED'])
        assert confirmReplay.code == 0 && confirmReplay.data.replayed == true
        Map confirmConflict = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: stock.adviceId, decision: 'REJECTED'])
        assert confirmConflict.code == 40911
        Map adjusted = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: trial.adviceId, decision: 'ADJUSTED',
                confirmedQtyMin: 5, confirmedQtyMax: 15])
        assert adjusted.code == 0
        assert dec(adjusted.data.confirmation.confirmedQtyMin) == 5
        Map badRange = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: noStock.adviceId, decision: 'ADJUSTED',
                confirmedQtyMin: 20, confirmedQtyMax: 10])
        assert badRange.code == 42252
        Map confirmations = getDispatcher().runSync('carpaiListStockingConfirmations', [
                userLogin: userLogin, adviceId: stock.adviceId])
        assert confirmations.code == 0 && confirmations.data.count == 1

        Map inbound = seedInbound([requestId: 'UTSI-STK01', warehouseId: warehouseId, productId: 'UTSTK01',
                                   quantity: 100, sourceType: 'MANUAL'])
        assert inbound.code == 0
        Map afterInbound = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productIds: productIds,
                asOfDate: '2026-12-20'])
        assert afterInbound.data.replayedCount == 3
        Map newStock = afterInbound.data.advice.find { it.productId == 'UTSTK01' }
        assert newStock.adviceId != stock.adviceId
        assert newStock.signalsSnapshot.inTransitQty == 100
        assert dec(newStock.qtyMin) == 0 && dec(newStock.qtyMax) == 0
        Map latest = getDispatcher().runSync('carpaiQueryStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productId: 'UTSTK01'])
        assert latest.code == 0 && latest.data.count == 1
        assert latest.data.advice[0].adviceId == newStock.adviceId
        assert latest.data.advice[0].confirmation == null
        Map history = getDispatcher().runSync('carpaiQueryStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productId: 'UTSTK01', latestOnly: 'false'])
        assert history.data.count == 2
        // 本用例不得创建采购单/写库存：按 UT 前缀限定（全表计数会误伤其他测试/演示数据产生的
        // PURCHASE_ORDER，与断言语义不符）
        List<GenericValue> purchaseOrders = EntityQuery.use(getDelegator()).from('OrderHeader')
                .where('orderTypeId', 'PURCHASE_ORDER').queryList()
                .findAll { it.getString('orderId')?.startsWith('UT') }
        assert purchaseOrders.isEmpty(): '备货确认不得创建采购单'
        List<GenericValue> inventory = EntityQuery.use(getDelegator()).from('InventoryItem')
                .where('facilityId', 'UTWHF03', 'productId', 'UTSTK01').queryList()
        assert inventory.isEmpty(): '备货确认不得写库存'
    }

    @Test
    void reportsGapsAndValidatesErrors() {
        GenericValue userLogin = getUserLogin('admin')
        seedFacility('UTWHF04', 'UT 海外仓 04')
        String warehouseId = seedWarehouse('UTWH-US-04', 'UTWHF04', 'US', 'THIRD_PARTY').data.warehouse.warehouseId
        seedProduct('UTSTK05', '481910', 100.00)
        Map rule = seedRule('UTRULED-D', DEFAULT_CONFIG)
        assert rule.code == 0
        Map activated = getDispatcher().runSync('carpaiActivateStockingRule', [
                userLogin: userLogin, ruleVersionId: 'UTRULED-D'])
        assert activated.code == 0
        Map result = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productId: 'UTSTK05', asOfDate: '2026-12-20'])
        assert result.code == 0: "缺口场景计算失败: ${result}"
        Map advice = result.data.advice[0]
        assert advice.adviceType == 'INSUFFICIENT_DATA'
        assert advice.gaps.any { it.paramType == 'PURCHASE' && it.reason == 'RATE_MISSING' }
        assert advice.gaps.any { it.paramType == 'LEAD_TIME_DAYS' && it.reason == 'PARAM_MISSING' }
        assert dec(advice.signalsSnapshot.unitSellingPrice) == 100.00
        assert advice.assumptions.size() > 0

        Map missingWarehouseParam = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, asOfDate: '2026-12-20'])
        assert missingWarehouseParam.code == 40003
        Map noWarehouse = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: 'NOT-EXIST-WH', productId: 'UTSTK05', asOfDate: '2026-12-20'])
        assert noWarehouse.code == 40424
        seedRule('UTRULED-DRAFT', DEFAULT_CONFIG)
        Map draftRule = getDispatcher().runSync('carpaiComputeStockingAdvice', [
                userLogin: userLogin, warehouseId: warehouseId, productId: 'UTSTK05',
                asOfDate: '2026-12-20', ruleVersionId: 'UTRULED-DRAFT'])
        assert draftRule.code == 42251
        Map badAdviceType = getDispatcher().runSync('carpaiQueryStockingAdvice', [
                userLogin: userLogin, adviceType: 'UNKNOWN'])
        assert badAdviceType.code == 42251
        Map missingAdvice = getDispatcher().runSync('carpaiConfirmStockingAdvice', [
                userLogin: userLogin, adviceId: 'NOT-EXIST-ADVICE', decision: 'ADOPTED'])
        assert missingAdvice.code == 40426
        Map missingConfirmations = getDispatcher().runSync('carpaiListStockingConfirmations', [
                userLogin: userLogin, adviceId: 'NOT-EXIST-ADVICE'])
        assert missingConfirmations.code == 40426
    }

    private static BigDecimal dec(Object value) {
        return value == null ? null : value as BigDecimal
    }

    private void seedFacility(String facilityId, String facilityName) {
        getDelegator().create('Facility', [
                facilityId: facilityId,
                facilityTypeId: 'CARPAI_WH_OVERSEAS',
                facilityName: facilityName
        ])
    }

    private Map seedWarehouse(String warehouseCode, String facilityId, String marketCode, String warehouseType) {
        return getDispatcher().runSync('carpaiCreateOverseasWarehouse', [
                userLogin: getUserLogin('admin'), warehouseCode: warehouseCode,
                warehouseName: "UT Warehouse ${warehouseCode}", warehouseType: warehouseType,
                platformCode: 'ALI', marketCode: marketCode, countryCode: marketCode,
                facilityId: facilityId, sourceType: 'FIXTURE', sourceRef: 'fixture:test'])
    }

    private Map seedParam(Map fields) {
        Map params = new HashMap(fields)
        params.userLogin = getUserLogin('admin')
        if (params.sourceType && params.sourceType != 'MANUAL' && !params.sourceRef) {
            params.sourceRef = 'fixture:test'
        }
        return getDispatcher().runSync('carpaiCreateStockingParam', params)
    }

    private Map seedInbound(Map fields) {
        Map params = new HashMap(fields)
        params.userLogin = getUserLogin('admin')
        if (params.sourceType && params.sourceType != 'MANUAL' && !params.sourceRef) {
            params.sourceRef = 'fixture:test'
        }
        return getDispatcher().runSync('carpaiCreateStockingInbound', params)
    }

    private Map seedRule(String ruleVersionId, String configJson) {
        return getDispatcher().runSync('carpaiCreateStockingRule', [
                userLogin: getUserLogin('admin'), ruleVersionId: ruleVersionId, name: "UT Rule ${ruleVersionId}",
                effectiveFrom: '2026-01-01 00:00:00', configJson: configJson])
    }

    private void seedProduct(String productId, String hsCode, BigDecimal price) {
        getDelegator().create('Product', [
                productId: productId,
                productTypeId: 'FINISHED_GOOD',
                internalName: "UT Stocking ${productId}"
        ])
        getDelegator().create('ProductAttribute', [
                productId: productId,
                attrName: 'HS_CODE',
                attrValue: hsCode
        ])
        getDelegator().create('ProductAttribute', [
                productId: productId,
                attrName: 'SELLER_CATEGORY_CODE',
                attrValue: 'CONNECTED_VEHICLE'
        ])
        getDelegator().create('ProductPrice', [
                productId: productId,
                productPriceTypeId: 'LIST_PRICE',
                productPricePurposeId: 'PURCHASE',
                currencyUomId: 'CNY',
                productStoreGroupId: '_NA_',
                fromDate: Timestamp.valueOf('2026-01-01 00:00:00'),
                price: price
        ])
    }

    private void seedStandardParams(String warehouseId) {
        Map<String, BigDecimal> params = [LEAD_TIME_DAYS: 10, TRANSIT_DAYS: 5, MOQ: 10,
                                           SAFETY_STOCK_DAYS: 15, REVIEW_CYCLE_DAYS: 7, CAPITAL_COST_RATE: 0.08]
        params.each { String paramType, BigDecimal value ->
            Map result = seedParam([paramType: paramType, scopeType: 'WAREHOUSE', warehouseId: warehouseId,
                                    paramValue: value, effectiveFrom: '2026-01-01 00:00:00',
                                    sourceType: 'FIXTURE'])
            assert result.code == 0: "创建参数 ${paramType} 失败: ${result}"
        }
    }

    private void seedStandardRates() {
        seedCategoryRate('PURCHASE', 'FIXED_PER_UNIT', 30, null, null)
        seedCategoryRate('FIRST_LEG', 'FIXED_PER_UNIT', 5, null, null)
        seedCategoryRate('PAYMENT_FEE', 'PERCENT', null, 0.03, 'NET_REVENUE')
        seedCategoryRate('COMMISSION', 'PERCENT', null, 0.05, 'NET_REVENUE')
        seedCategoryRate('LAST_MILE', 'FIXED_PER_UNIT', 4, null, null)
        seedCategoryRate('RETURN_LOSS', 'PERCENT', null, 0.02, 'NET_REVENUE')
        seedCategoryRate('WAREHOUSE', 'FIXED_PER_UNIT', 1.5, null, null)
        Map duty = getDispatcher().runSync('carpaiCreateCostRate', [
                userLogin: getUserLogin('admin'), rateTypeId: 'DUTY', scopeType: 'CATEGORY_MKT',
                categoryCode: 'CONNECTED_VEHICLE', marketCode: 'US', hsCode: '481910',
                calcMethod: 'PERCENT', percentRate: 0.10, percentBase: 'DECLARED_VALUE',
                currencyUomId: 'CNY', effectiveFrom: '2026-01-01 00:00:00',
                sourceType: 'FIXTURE', sourceRef: 'fixture:test'])
        assert duty.code == 0: "创建关税费率失败: ${duty}"
    }

    private void seedCategoryRate(String rateTypeId, String calcMethod, BigDecimal unitAmount,
                                  BigDecimal percentRate, String percentBase) {
        Map params = [userLogin: getUserLogin('admin'), rateTypeId: rateTypeId, scopeType: 'CATEGORY',
                      categoryCode: 'CONNECTED_VEHICLE', calcMethod: calcMethod, currencyUomId: 'CNY',
                      effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE', sourceRef: 'fixture:test']
        if (unitAmount != null) {
            params.unitAmount = unitAmount
        }
        if (percentRate != null) {
            params.percentRate = percentRate
            params.percentBase = percentBase
        }
        Map result = getDispatcher().runSync('carpaiCreateCostRate', params)
        assert result.code == 0: "创建费率 ${rateTypeId} 失败: ${result}"
    }

    private void seedStockPattern(String productId, BigDecimal recentQty, BigDecimal priorQty,
                                  BigDecimal unitPrice) {
        for (int day = 0; day < 10; day++) {
            seedOrder("UTSO-${productId}-R${day}", productId, recentQty, unitPrice, daysBefore(AS_OF, day))
        }
        seedOrder("UTSO-${productId}-P1", productId, priorQty, unitPrice, daysBefore(AS_OF, 15))
        seedOrder("UTSO-${productId}-P2", productId, priorQty, unitPrice, daysBefore(AS_OF, 20))
        seedOrder("UTSO-${productId}-OLD", productId, 1, unitPrice, daysBefore(AS_OF, 66))
    }

    private void seedTrialPattern(String productId, BigDecimal unitPrice) {
        for (int day = 0; day < 10; day++) {
            seedOrder("UTSO-${productId}-R${day}", productId, 1, unitPrice, daysBefore(AS_OF, day))
        }
        seedOrder("UTSO-${productId}-P1", productId, 5, unitPrice, daysBefore(AS_OF, 15))
        seedOrder("UTSO-${productId}-P2", productId, 5, unitPrice, daysBefore(AS_OF, 20))
        seedOrder("UTSO-${productId}-OLD", productId, 1, unitPrice, daysBefore(AS_OF, 66))
    }

    private void seedOrder(String orderId, String productId, BigDecimal quantity, BigDecimal unitPrice,
                           Timestamp orderDate) {
        getDelegator().create('OrderHeader', [
                orderId: orderId,
                orderTypeId: 'SALES_ORDER',
                orderName: "UT ${orderId}",
                salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderDate: orderDate,
                entryDate: orderDate,
                statusId: 'ORDER_CREATED',
                currencyUom: 'CNY',
                productStoreId: '9000'
        ])
        getDelegator().create('OrderItem', [
                orderId: orderId,
                orderItemSeqId: '00001',
                orderItemTypeId: 'PRODUCT_ORDER_ITEM',
                productId: productId,
                quantity: quantity,
                unitPrice: unitPrice,
                statusId: 'ITEM_CREATED'
        ])
    }

    private Timestamp daysBefore(Timestamp base, int days) {
        return new Timestamp(base.time - days * 86400000L)
    }

}
