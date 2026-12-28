package org.apache.carpai.bridge.test

import java.sql.Timestamp
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.apache.carpai.bridge.SellerIdempotencySupport
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.service.LocalDispatcher
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * P1a 利润瀑布与落地成本服务回归（seller-data-decisions Task 5）。
 * 测试事务回滚，不污染演示数据；覆盖费率校验/幂等/冲突/停用、8 要素完整瀑布、缺数缺口、
 * 跨币种汇率缺失与补录、重算 revision、聚合汇总与明细零容差勾稽。
 */
@JunitJupiterTest
class CarpaiSellerProfitServicesTests implements JupiterTestHelper {

    private static final Timestamp ORDER_DATE = Timestamp.valueOf('2026-12-20 10:00:00')

    @Test
    void rateValidationIdempotencyAndConflict() {
        GenericValue userLogin = getUserLogin('admin')
        Map invalid = getDispatcher().runSync('carpaiCreateCostRate', [
                userLogin: userLogin, rateTypeId: 'PURCHASE', scopeType: 'PRODUCT', productId: 'CTN-001',
                calcMethod: 'PERCENT', percentRate: '0.1', percentBase: 'ITEM_AMOUNT',
                currencyUomId: 'CNY', effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        assert invalid.code == 42248: "PURCHASE 仅支持 FIXED_PER_UNIT，实际 ${invalid}"
        assert invalid.httpResponseStatus == 422

        Map body = [rateTypeId: 'WAREHOUSE', scopeType: 'PRODUCT', productId: 'CTN-001',
                    calcMethod: 'FIXED_PER_UNIT', unitAmount: '1.50', currencyUomId: 'CNY',
                    effectiveFrom: '2026-01-01 00:00:00', sourceType: 'MANUAL']
        Map first = seedRate(body)
        assert first.code == 0: "创建费率失败: ${first}"
        assert first.httpResponseStatus == 201
        String rateId = first.data.rate.rateId

        Map replay = seedRate(body)
        assert replay.code == 0
        assert replay.data.replayed == true
        assert replay.data.rate.rateId == rateId

        Map conflict = seedRate(body + [unitAmount: '2.00'])
        assert conflict.code == 40910: "同键不同体应 40910，实际 ${conflict}"
        assert conflict.httpResponseStatus == 409

        Map missing = getDispatcher().runSync('carpaiDisableCostRate', [
                userLogin: userLogin, rateId: 'NOT-EXIST-RATE'])
        assert missing.code == 40422: "不存在的费率应 40422，实际 ${missing}"

        Map disabled = getDispatcher().runSync('carpaiDisableCostRate', [userLogin: userLogin, rateId: rateId])
        assert disabled.code == 0
        assert disabled.data.statusId == 'INACTIVE'
        Map disabledAgain = getDispatcher().runSync('carpaiDisableCostRate', [userLogin: userLogin, rateId: rateId])
        assert disabledAgain.code == 0
        assert disabledAgain.data.replayed == true

        Map listed = getDispatcher().runSync('carpaiListCostRates', [
                userLogin: userLogin, productId: 'CTN-001', rateTypeId: 'WAREHOUSE'])
        assert listed.code == 0
        assert listed.data.rates.any { it.rateId == rateId }
    }

    @Test
    void uniqueViolationClassifierOnlyMatchesDuplicates() {
        // R2：唯一冲突识别必须排除 NOT NULL/外键等其他 23xxx，避免误回读
        Throwable duplicate = new RuntimeException(
                new java.sql.SQLException('ERROR: duplicate key value violates unique constraint "CARPAI_CR_KEY_UQ"', '23505'))
        assert SellerIdempotencySupport.isUniqueViolation(duplicate)

        Throwable wrappedMySql = new org.apache.ofbiz.entity.GenericEntityException(
                new java.sql.SQLException('Duplicate entry \'k-1\' for key \'CARPAI_CR_KEY_UQ\'', '23000', 1062))
        assert SellerIdempotencySupport.isUniqueViolation(wrappedMySql)

        Throwable notNull = new RuntimeException(
                new java.sql.SQLException('null value in column "rate_key" violates not-null constraint', '23502'))
        assert !SellerIdempotencySupport.isUniqueViolation(notNull)

        Throwable foreignKey = new RuntimeException(
                new java.sql.SQLException('insert or update violates foreign key constraint', '23503'))
        assert !SellerIdempotencySupport.isUniqueViolation(foreignKey)
    }

    @Test
    void concurrentSameRateKeyExactlyOneCreatedAndOtherReplayed() {
        // R2 真实双事务并发：两个线程在同一闸门后同时调用创建服务，唯一索引 + 冲突回读必须把
        // 失败方收敛为 200 replayed（或前置检查重放），任何一方都不得返回 500/50001。
        Map baseParams = [
                rateTypeId: 'WAREHOUSE', scopeType: 'PRODUCT', productId: 'CTN-001',
                calcMethod: 'FIXED_PER_UNIT', unitAmount: '3.33', currencyUomId: 'CNY',
                effectiveFrom: '2026-03-01 00:00:00', sourceType: 'MANUAL',
                sourceRef: 'r2-it-cost-rate'
        ]
        GenericValue adminLogin = getUserLogin('admin')
        // JupiterTestHelper 的 getDispatcher() 读测试线程 ThreadLocal，worker 线程为 null，必须在主线程捕获
        LocalDispatcher dispatcher = getDispatcher()
        int threads = 2
        CountDownLatch ready = new CountDownLatch(threads)
        CountDownLatch start = new CountDownLatch(1)
        List<Map> outcomes = Collections.synchronizedList([])
        List<Thread> workers = []
        threads.times { int idx ->
            Thread worker = new Thread({
                ready.countDown()
                try {
                    start.await()
                    Map params = new HashMap(baseParams)
                    params.userLogin = adminLogin
                    outcomes.add(dispatcher.runSync('carpaiCreateCostRate', params))
                } catch (Exception exception) {
                    outcomes.add([code: -1, httpResponseStatus: 500, error: exception.toString()])
                }
            }, "r2-cost-rate-${idx}")
            worker.setDaemon(true)
            workers.add(worker)
            worker.start()
        }
        assert ready.await(15, TimeUnit.SECONDS): '并发线程未在时限内就绪'
        start.countDown()
        for (Thread worker : workers) {
            worker.join(90_000L)
        }
        assert outcomes.size() == threads: "应收到 ${threads} 个并发结果，实际 ${outcomes.size()}: ${outcomes}"
        outcomes.each { Map result ->
            assert result.code == 0: "并发同键创建不得返回错误（含 500/50001）: ${result}"
        }
        List<Map> created = outcomes.findAll { Map it -> it.httpResponseStatus == 201 }
        List<Map> replayed = outcomes.findAll { Map it -> it.data?.replayed == true }
        assert created.size() == 1: "恰好一个请求 201 创建成功，实际状态=${outcomes*.httpResponseStatus}"
        assert replayed.size() == 1: "另一个请求必须幂等返回 replayed=true，实际=${outcomes}"
        assert created[0].data.rate.rateId == replayed[0].data.rate.rateId: '并发双方必须收敛到同一费率行'
        // 数据清理：OFBiz Jupiter 测试容器在测试结束统一回滚（2026-12-28 实跑后直连 PG 核查，
        // 含 worker 线程服务写入与 CarpaiSellerDataAudit 审计在内 0 残留），无需也不应再用独立连接删除。
        // 「真实已提交双事务 + 23505 阻塞/回读」的确定性证据由独立 pg 双连接探针补齐（见 review.md §8）。
    }

    @Test
    void computesCompleteWaterfallAndReconcilesExactly() {
        createTestProduct('UTPFP1', '481910')
        seedFullRatesForProduct('UTPFP1', '481910')
        seedOrder('UTPF9001', 'UTPFP1', 100.00, 2, 20.00)

        Map result = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9001'])
        assert result.code == 0: "计算瀑布失败: ${result}"
        assert result.data.completeCount == 1
        assert result.data.incompleteCount == 0
        Map snapshot = result.data.snapshots[0]
        assert snapshot.statusId == 'COMPLETE'
        assert snapshot.currencyUomId == 'CNY'
        assert snapshot.marketCode == 'US'
        assert snapshot.channelCode == 'STOREFRONT'
        assert dec(snapshot.itemAmount) == 200.00
        assert dec(snapshot.discountAmount) == 20.00
        assert dec(snapshot.netRevenue) == 180.00
        // 30*2 + 5*2 + (60+10)*10% + 180*3% + 180*5% + 4*2 + 180*2% + 1.5*2 = 106.00
        assert dec(snapshot.totalCost) == 106.00
        assert dec(snapshot.grossProfit) == 74.00
        assert dec(snapshot.grossMarginRate) == 0.411111

        BigDecimal itemSum = snapshot.items.inject(BigDecimal.ZERO) { BigDecimal sum, Map item ->
            sum.add(dec(item.amount))
        }
        assert itemSum == dec(snapshot.totalCost):
                "明细合计 ${itemSum} 应等于 totalCost ${snapshot.totalCost}"
        Map duty = snapshot.items.find { it.componentTypeId == 'DUTY' }
        assert duty.calcMethod == 'PERCENT'
        assert dec(duty.basisAmount) == 70.00
        assert dec(duty.amount) == 7.00

        Map replay = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9001'])
        assert replay.data.snapshots[0].landedCostId == snapshot.landedCostId
        assert dec(replay.data.snapshots[0].revision) == 1

        Map recomputed = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9001', recalculate: 'true'])
        assert recomputed.data.snapshots[0].landedCostId == snapshot.landedCostId
        assert dec(recomputed.data.snapshots[0].revision) == 2
    }

    @Test
    void reportsGapsWithoutFabricatingTotals() {
        createTestProduct('UTPFP2', '481910')
        seedRate([rateTypeId: 'PURCHASE', scopeType: 'PRODUCT', productId: 'UTPFP2', calcMethod: 'FIXED_PER_UNIT',
                  unitAmount: '20.00', currencyUomId: 'CNY', effectiveFrom: '2026-01-01 00:00:00',
                  sourceType: 'FIXTURE'])
        seedOrder('UTPF9002', 'UTPFP2', 80.00, 1)

        Map result = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9002'])
        assert result.code == 0
        Map snapshot = result.data.snapshots[0]
        assert snapshot.statusId == 'INCOMPLETE'
        assert snapshot.totalCost == null
        assert snapshot.grossProfit == null
        assert snapshot.grossMarginRate == null
        List<String> missing = snapshot.missingComponents*.componentTypeId
        assert missing.containsAll(['FIRST_LEG', 'DUTY', 'PAYMENT_FEE', 'COMMISSION', 'LAST_MILE',
                                    'RETURN_LOSS', 'WAREHOUSE'])
        assert !missing.contains('PURCHASE')

        Map gaps = getDispatcher().runSync('carpaiListMarginGaps', [
                userLogin: getUserLogin('admin'), productId: 'UTPFP2', marketCode: 'US', channelCode: 'STOREFRONT'])
        assert gaps.code == 0
        assert gaps.data.gaps.size() == 7
        assert gaps.data.resolved.size() == 1
    }

    @Test
    void requiresFxRateForCrossCurrencyFixedAmounts() {
        createTestProduct('UTPFP3', '481910')
        seedRate([rateTypeId: 'PURCHASE', scopeType: 'PRODUCT', productId: 'UTPFP3', calcMethod: 'FIXED_PER_UNIT',
                  unitAmount: '10.00', currencyUomId: 'USD', effectiveFrom: '2026-01-01 00:00:00',
                  sourceType: 'FIXTURE'])
        seedOrder('UTPF9003', 'UTPFP3', 100.00, 2)

        Map first = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9003'])
        Map snapshot = first.data.snapshots[0]
        assert snapshot.statusId == 'INCOMPLETE'
        Map purchaseGap = snapshot.missingComponents.find { it.componentTypeId == 'PURCHASE' }
        assert purchaseGap?.reason == 'FX_RATE_MISSING'

        Map fx = getDispatcher().runSync('carpaiCreateFxRate', [
                userLogin: getUserLogin('admin'), fromCurrencyUomId: 'USD', toCurrencyUomId: 'CNY',
                conversionRate: '7.00', effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE',
                sourceRef: 'fixture:test'])
        assert fx.code == 0: "创建汇率失败: ${fx}"
        Map replayFx = getDispatcher().runSync('carpaiCreateFxRate', [
                userLogin: getUserLogin('admin'), fromCurrencyUomId: 'USD', toCurrencyUomId: 'CNY',
                conversionRate: '7.00', effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE',
                sourceRef: 'fixture:test'])
        assert replayFx.data.replayed == true

        Map recomputed = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9003', recalculate: 'true'])
        Map updated = recomputed.data.snapshots[0]
        assert updated.statusId == 'INCOMPLETE'
        Map purchase = updated.items.find { it.componentTypeId == 'PURCHASE' }
        assert purchase.statusId == 'RESOLVED'
        assert dec(purchase.amount) == 140.00
        assert dec(purchase.fxRate) == 7.000000
    }

    @Test
    void complianceCostFallsBackToRulesAndDegradesSafely() {
        // 1) VERIFIED 规则成本按单件 × 数量计入 COMPLIANCE，并进入 totalCost/毛利
        createTestProduct('UTPFCP1', '481910', 'DRONE')
        seedFullRatesForProduct('UTPFCP1', '481910', 'JP')
        seedOrder('UTPF9101', 'UTPFCP1', 100.00, 2, 20.00, 'JP')
        assert createVerifiedComplianceRule('UT-COMP-COST-1', 'DRONE', 'JP', 12.50, 'CNY') != null

        Map verifiedRun = computeWaterfall('UTPF9101')
        Map snapshot = verifiedRun.data.snapshots[0]
        assert snapshot.statusId == 'COMPLETE': "已复核合规成本应计入完整瀑布: ${snapshot.missingComponents}"
        Map complianceItem = snapshot.items.find { it.componentTypeId == 'COMPLIANCE' }
        assert complianceItem != null && complianceItem.statusId == 'RESOLVED'
        assert dec(complianceItem.unitAmount) == 12.50
        assert dec(complianceItem.amount) == 25.00
        assert complianceItem.sourceType == 'COMPLIANCE_RULE'
        assert complianceItem.sourceRef.contains('UT-COMP-COST-1@v1')
        assert dec(snapshot.totalCost) == 131.00
        assert dec(snapshot.grossProfit) == 49.00
        assert dec(snapshot.grossMarginRate) == 0.272222

        // 2) 未复核候选规则估算仅 REFERENCE，不计入 totalCost/毛利，也不产生缺口
        createTestProduct('UTPFCP2', '481910', 'UGV')
        seedFullRatesForProduct('UTPFCP2', '481910', 'GB')
        seedOrder('UTPF9102', 'UTPFCP2', 100.00, 2, 20.00, 'GB')
        assert createComplianceRule('UT-COMP-COST-2', 'UGV', 'GB', 8.00, 'CNY', false) != null
        Map referenceRun = computeWaterfall('UTPF9102')
        Map referenceSnapshot = referenceRun.data.snapshots[0]
        assert referenceSnapshot.statusId == 'COMPLETE'
        Map referenceItem = referenceSnapshot.items.find { it.componentTypeId == 'COMPLIANCE' }
        assert referenceItem != null && referenceItem.statusId == 'REFERENCE'
        assert dec(referenceItem.amount) == 16.00
        assert referenceItem.missingReason == 'UNVERIFIED'
        assert dec(referenceSnapshot.totalCost) == 106.00
        assert !referenceSnapshot.missingComponents.any { it.componentTypeId == 'COMPLIANCE' }

        // 3) 已复核规则缺估算成本 → COST_MISSING 缺口，不猜测金额
        createTestProduct('UTPFCP3', '481910', 'TEXTILE')
        seedFullRatesForProduct('UTPFCP3', '481910', 'JP')
        seedOrder('UTPF9103', 'UTPFCP3', 100.00, 2, 20.00, 'JP')
        assert createVerifiedComplianceRule('UT-COMP-COST-3', 'TEXTILE', 'JP', null, null) != null
        Map missingCostRun = computeWaterfall('UTPF9103')
        Map missingCostSnapshot = missingCostRun.data.snapshots[0]
        assert missingCostSnapshot.statusId == 'INCOMPLETE'
        assert missingCostSnapshot.totalCost == null
        Map missingCostItem = missingCostSnapshot.items.find { it.componentTypeId == 'COMPLIANCE' }
        assert missingCostItem != null && missingCostItem.statusId == 'MISSING'
        assert missingCostItem.missingReason == 'COST_MISSING'
        assert missingCostSnapshot.missingComponents.any {
            it.componentTypeId == 'COMPLIANCE' && it.reason == 'COST_MISSING'
        }

        // 4) 已复核规则成本币种缺汇率 → FX_RATE_MISSING，不猜测折算
        createTestProduct('UTPFCP4', '481910', 'UGV')
        seedFullRatesForProduct('UTPFCP4', '481910', 'SEA')
        seedOrder('UTPF9104', 'UTPFCP4', 100.00, 2, 20.00, 'SEA')
        assert createVerifiedComplianceRule('UT-COMP-COST-4', 'UGV', 'SEA', 10.00, 'JPY') != null
        Map fxRun = computeWaterfall('UTPF9104')
        Map fxSnapshot = fxRun.data.snapshots[0]
        assert fxSnapshot.statusId == 'INCOMPLETE'
        Map fxItem = fxSnapshot.items.find { it.componentTypeId == 'COMPLIANCE' }
        assert fxItem != null && fxItem.statusId == 'MISSING'
        assert fxItem.missingReason == 'FX_RATE_MISSING'
    }

    @Test
    void aggregatesSummaryAndValidatesQueryParameters() {
        createTestProduct('UTPFP4', '481910')
        seedFullRatesForProduct('UTPFP4', '481910')
        seedOrder('UTPF9004', 'UTPFP4', 100.00, 1)

        Map compute = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'UTPF9004'])
        assert compute.code == 0

        Map summary = getDispatcher().runSync('carpaiGetMarginSummary', [
                userLogin: getUserLogin('admin'), from: '2026-12-01 00:00:00', to: '2026-12-31 23:59:59',
                groupBy: 'day'])
        assert summary.code == 0: "汇总失败: ${summary}"
        assert summary.data.rows.size() >= 1
        Map row = summary.data.rows.find { it.bucket == '2026-12-20' && it.currencyUomId == 'CNY' }
        assert row != null
        BigDecimal net = dec(row.netRevenue)
        BigDecimal cost = dec(row.totalCost)
        BigDecimal profit = dec(row.grossProfit)
        assert net.subtract(cost) == profit: '聚合恒等式 net-cost=profit 必须零容差'

        Map badRange = getDispatcher().runSync('carpaiGetMarginSummary', [
                userLogin: getUserLogin('admin'), from: '2026-12-31 00:00:00', to: '2026-12-01 00:00:00'])
        assert badRange.code == 42249
        Map badGroup = getDispatcher().runSync('carpaiGetMarginSummary', [
                userLogin: getUserLogin('admin'), from: '2026-12-01 00:00:00', to: '2026-12-31 00:00:00',
                groupBy: 'unknown'])
        assert badGroup.code == 42249
        Map missingOrder = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: 'NOT-EXIST-ORDER'])
        assert missingOrder.code == 42249
    }

    private static BigDecimal dec(Object value) {
        return value == null ? null : value as BigDecimal
    }

    private Map seedRate(Map fields) {
        Map params = new HashMap(fields)
        params.userLogin = getUserLogin('admin')
        if (params.sourceType && params.sourceType != 'MANUAL' && !params.sourceRef) {
            params.sourceRef = 'fixture:test'
        }
        return getDispatcher().runSync('carpaiCreateCostRate', params)
    }

    private GenericValue createTestProduct(String productId, String hsCode, String categoryCode = null) {
        getDelegator().create('Product', [
                productId: productId,
                productTypeId: 'FINISHED_GOOD',
                internalName: "UT Profit ${productId}"
        ])
        if (hsCode) {
            getDelegator().create('ProductAttribute', [
                    productId: productId,
                    attrName: 'HS_CODE',
                    attrValue: hsCode
            ])
        }
        if (categoryCode) {
            getDelegator().create('ProductAttribute', [
                    productId: productId,
                    attrName: 'SELLER_CATEGORY_CODE',
                    attrValue: categoryCode
            ])
        }
        return null
    }

    private Map computeWaterfall(String orderId) {
        Map result = getDispatcher().runSync('carpaiComputeMarginWaterfall', [
                userLogin: getUserLogin('admin'), orderId: orderId])
        assert result.code == 0: "计算瀑布失败: ${result}"
        return result
    }

    private String createComplianceRule(String ruleCode, String categoryCode, String marketCode,
                                        BigDecimal estimatedCost, String currency, boolean verify) {
        Map body = [
                userLogin: getUserLogin('admin'),
                ruleCode: ruleCode,
                version: 'v1',
                categoryCode: categoryCode,
                marketCode: marketCode,
                ruleTypeId: 'CERTIFICATION',
                title: "UT 合规规则 ${ruleCode}",
                requirement: '公开资料整理候选要求，需商家财务复核。',
                requiredEvidence: '[{"code":"CERT_DOC","name":"认证证书","mandatory":true}]',
                mandatoryFlag: 'Y',
                effectiveFrom: '2026-01-01 00:00:00',
                sourceUrl: 'https://example.gov/compliance-source',
                sourceExcerpt: 'Public guidance excerpt used for unit test.',
                sourceRetrievedDate: '2026-12-27 00:00:00',
                note: 'UT fixture'
        ]
        if (estimatedCost != null) {
            body.estimatedCost = estimatedCost
            body.costCurrencyUomId = currency
        }
        Map created = getDispatcher().runSync('carpaiCreateComplianceRule', body)
        assert created.code == 0: "创建合规规则失败: ${created}"
        String ruleId = created.data.rule.ruleId
        if (!verify) {
            return ruleId
        }
        Map submitted = getDispatcher().runSync('carpaiSubmitComplianceRule', [
                userLogin: getUserLogin('admin'), ruleId: ruleId])
        assert submitted.code == 0: "提交合规复核失败: ${submitted}"
        Map reviewed = getDispatcher().runSync('carpaiReviewComplianceRule', [
                userLogin: getUserLogin('admin'), ruleId: ruleId, decision: 'VERIFY',
                reviewer: 'admin', note: 'UT fixture verify'])
        assert reviewed.code == 0: "合规复核失败: ${reviewed}"
        return ruleId
    }

    private String createVerifiedComplianceRule(String ruleCode, String categoryCode, String marketCode,
                                                BigDecimal estimatedCost, String currency) {
        return createComplianceRule(ruleCode, categoryCode, marketCode, estimatedCost, currency, true)
    }

    private void seedOrder(String orderId, String productId, BigDecimal unitPrice, BigDecimal quantity,
                           BigDecimal discount = BigDecimal.ZERO, String marketCode = 'US') {
        getDelegator().create('OrderHeader', [
                orderId: orderId,
                orderTypeId: 'SALES_ORDER',
                orderName: "UT ${orderId}",
                salesChannelEnumId: 'WEB_SALES_CHANNEL',
                orderDate: ORDER_DATE,
                entryDate: ORDER_DATE,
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
        if (discount.signum() != 0) {
            getDelegator().create('OrderAdjustment', [
                    orderAdjustmentId: getDelegator().getNextSeqId('OrderAdjustment'),
                    orderId: orderId,
                    orderItemSeqId: '_NA_',
                    orderAdjustmentTypeId: 'DISCOUNT_ADJUSTMENT',
                    amount: discount.negate()
            ])
        }
        getDelegator().create('OrderAttribute', [
                orderId: orderId,
                attrName: 'CARPAI_MARKET_CODE',
                attrValue: marketCode
        ])
        getDelegator().create('OrderAttribute', [
                orderId: orderId,
                attrName: 'CARPAI_CHANNEL_CODE',
                attrValue: 'STOREFRONT'
        ])
    }

    private void seedFullRatesForProduct(String productId, String hsCode, String marketCode = 'US') {
        seedRate([rateTypeId: 'PURCHASE', scopeType: 'PRODUCT', productId: productId,
                  calcMethod: 'FIXED_PER_UNIT', unitAmount: '30.00', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'FIRST_LEG', scopeType: 'PRODUCT', productId: productId,
                  calcMethod: 'FIXED_PER_UNIT', unitAmount: '5.00', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'DUTY', scopeType: 'PRODUCT_MKT', productId: productId, marketCode: marketCode,
                  hsCode: hsCode, calcMethod: 'PERCENT', percentRate: '0.10', percentBase: 'DECLARED_VALUE',
                  currencyUomId: 'CNY', effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'PAYMENT_FEE', scopeType: 'PRODUCT', productId: productId, calcMethod: 'PERCENT',
                  percentRate: '0.03', percentBase: 'NET_REVENUE', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'COMMISSION', scopeType: 'PRODUCT', productId: productId, calcMethod: 'PERCENT',
                  percentRate: '0.05', percentBase: 'NET_REVENUE', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'LAST_MILE', scopeType: 'PRODUCT', productId: productId,
                  calcMethod: 'FIXED_PER_UNIT', unitAmount: '4.00', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'RETURN_LOSS', scopeType: 'PRODUCT', productId: productId, calcMethod: 'PERCENT',
                  percentRate: '0.02', percentBase: 'NET_REVENUE', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
        seedRate([rateTypeId: 'WAREHOUSE', scopeType: 'PRODUCT', productId: productId,
                  calcMethod: 'FIXED_PER_UNIT', unitAmount: '1.50', currencyUomId: 'CNY',
                  effectiveFrom: '2026-01-01 00:00:00', sourceType: 'FIXTURE'])
    }

}
