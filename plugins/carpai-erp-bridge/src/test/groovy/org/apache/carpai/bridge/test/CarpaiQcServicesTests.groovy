package org.apache.carpai.bridge.test

import groovy.json.JsonOutput
import org.apache.carpai.bridge.CarpaiMesSupport
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.util.concurrent.atomic.AtomicInteger

/**
 * 检验流程引擎切片回归（IQC/IPQC/OQC）：
 * 1) 方案库：CRUD/唯一版本冲突 40919/同类型同产品唯一 ACTIVE/停用后重启用；
 * 2) 建单抽样：GB2828_II Level II 简化表、无方案退化全检、sampleQty 覆盖校验、方案状态/类型校验；
 * 3) 检验单状态机：QC_CREATED→QC_IN_PROGRESS→QC_PASSED，分批提交自动定稿；
 * 4) FAIL 判定与复检覆盖（seqId 幂等）、处置闭环 PROPOSED→APPROVED→EXECUTED 回填 QC_DISPOSITIONED；
 * 5) 取消与终态守卫；
 * 6) 角色越权：无组 40312、检验员不可审批处置；
 * 7) MES quality-results 携带 inspectionNo 自动挂单（PASS 定稿/REWORK→FAIL/优雅降级不阻塞）；
 * 8) 看板聚合：statusCounts/typeStats 合格率/defectTop Pareto/pendingList。
 * 测试事务由 Jupiter 容器统一回滚，不做独立 JDBC 清理。
 */
@JunitJupiterTest
class CarpaiQcServicesTests implements JupiterTestHelper {

    private static final String MES_KEY = 'ut_mes_key_1234567890'
    private static final String MES_SECRET = 'ut_mes_secret_0987654321'
    private static final String FACILITY = 'CARPAI_FAC_STL_01'
    // 每次容器运行取时间戳后 6 位数作前缀，避免上一轮遗留数据撞唯一键（PK_PRODCUT 等）；productId 列宽 20
    private static final String RUN_TAG = System.currentTimeMillis().toString().substring(7)
    private static final AtomicInteger SEQ = new AtomicInteger()

    private static boolean configReady = false

    private void ensureConfig() {
        if (configReady) return
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.api.key', MES_KEY)
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.api.secret', MES_SECRET)
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.mes.endpoint', '')
        configReady = true
    }

    private Map callQc(GenericValue userLogin, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = userLogin
        return getDispatcher().runSync(serviceName, params)
    }

    private Map signedHeaders(String method, String path, String bodyJson, String nonce = UUID.randomUUID().toString()) {
        String ts = String.valueOf(System.currentTimeMillis().intdiv(1000L))
        String signingString = method + '\n' + path + '\n' + ts + '\n' + nonce + '\n' + CarpaiMesSupport.sha256Hex(bodyJson ?: '')
        return ['X-Api-Key': MES_KEY, 'X-Timestamp': ts, 'X-Nonce': nonce,
                'X-Signature': CarpaiMesSupport.hmacSha256Base64(MES_SECRET, signingString)]
    }

    /** Product/Lot 有外键引用（检验单 product_id），先保障主数据存在 */
    private void ensureProduct(String productId) {
        if (EntityQuery.use(getDelegator()).from('Product').where('productId', productId).queryOne() == null) {
            getDelegator().makeValue('Product', [
                    productId    : productId,
                    productTypeId: 'FINISHED_GOOD',
                    internalName : productId,
                    productName  : "UT QC 产品 ${productId}",
            ]).create()
        }
    }

    private GenericValue createWorkOrder(String workEffortId, String statusId = 'WEPR_IN_PROGRESS') {
        ensureProduct("QC${RUN_TAG}-FG-PROD")
        if (EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne() == null) {
            getDelegator().makeValue('WorkEffort', [
                    workEffortId            : workEffortId,
                    workEffortTypeId        : 'PROD_ORDER_HEADER',
                    currentStatusId         : statusId,
                    workEffortName          : "UT QC 工单 ${workEffortId}",
                    quantityToProduce       : new BigDecimal('100'),
                    quantityProduced        : BigDecimal.ZERO,
                    quantityRejected        : BigDecimal.ZERO,
                    facilityId              : FACILITY,
                    estimatedStartDate      : UtilDateTime.nowTimestamp(),
                    estimatedCompletionDate : UtilDateTime.nowTimestamp(),
            ]).create()
            getDelegator().makeValue('WorkEffortGoodStandard', [
                    workEffortId         : workEffortId,
                    productId            : "QC${RUN_TAG}-FG-PROD",
                    workEffortGoodStdTypeId: 'ROU_PROD_TEMPLATE',
                    fromDate             : UtilDateTime.nowTimestamp(),
                    estimatedQuantity    : new BigDecimal('1'),
            ]).create()
        }
        return EntityQuery.use(getDelegator()).from('WorkEffort').where('workEffortId', workEffortId).queryOne()
    }

    /** dispatcher auth=true 要求 UserLogin 存在（测试事务回滚，不落库） */
    private GenericValue ensureUser(String userLoginId) {
        if (EntityQuery.use(getDelegator()).from('UserLogin').where('userLoginId', userLoginId).queryOne() == null) {
            getDelegator().create('UserLogin', [
                    userLoginId: userLoginId, partyId: 'DemoCustCompany', enabled: 'Y', isSystem: 'N'])
        }
        return getUserLogin(userLoginId)
    }

    /** QC 安全组已随 seed 播种；此处幂等兜底（防 seed 未加载环境），先建 UserLogin 再授权 */
    private GenericValue grantGroup(String userLoginId, String groupId) {
        ensureUser(userLoginId)
        if (EntityQuery.use(getDelegator()).from('SecurityGroup').where('groupId', groupId).queryOne() == null) {
            getDelegator().makeValue('SecurityGroup', [groupId: groupId, groupName: "UT QC ${groupId}"]).create()
        }
        if (EntityQuery.use(getDelegator()).from('UserLoginSecurityGroup')
                .where('userLoginId', userLoginId, 'groupId', groupId).queryOne() == null) {
            getDelegator().makeValue('UserLoginSecurityGroup',
                    [userLoginId: userLoginId, groupId: groupId, fromDate: UtilDateTime.nowTimestamp()]).create()
        }
        return getUserLogin(userLoginId)
    }

    /** 建一个 ACTIVE 的 IQC FIXED 方案（固定抽样 sampleQty），返回 planId */
    private String activeFixedPlan(String productId, BigDecimal fixedQty) {
        GenericValue admin = getUserLogin('admin')
        Map saved = callQc(admin, 'carpaiQcSavePlan', [
                planName: "UT FIXED 方案 ${productId}", inspectionType: 'IQC', productId: productId,
                samplingType: 'FIXED', sampleQty: fixedQty.toString(), facilityId: FACILITY])
        assert saved.code == 0: "建方案失败: ${saved}"
        String planId = saved.data.plan.planId
        Map activated = callQc(admin, 'carpaiQcActivatePlan', [planId: planId])
        assert activated.code == 0: "启用方案失败: ${activated}"
        return planId
    }

    // ──────────────────────────────────────────────────────────────
    // 1. 方案库：CRUD / 唯一冲突 / 唯一 ACTIVE / 停用
    // ──────────────────────────────────────────────────────────────
    @Test
    void planLifecycleUniqueConflicts() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-PL-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        List items = [
                [itemName: '外观检查', itemType: 'APPEARANCE', criticalFlag: 'Y'],
                [itemName: '长度', itemType: 'DIMENSION', targetValue: 10, upperTolerance: 0.1,
                 lowerTolerance: -0.1, unit: 'mm', requiredFlag: 'Y'],
        ]
        Map saved = callQc(admin, 'carpaiQcSavePlan', [
                planName: 'UT IQC 通用方案', inspectionType: 'IQC', productId: productId,
                samplingType: 'GB2828_II', aqlCode: '2.5', items: items])
        assert saved.code == 0: "建方案应成功: ${saved}"
        assert saved.data.created == true && saved.httpResponseStatus == 201
        String planId = saved.data.plan.planId
        assert saved.data.plan.statusId == 'QC_PLAN_DRAFT'
        assert saved.data.plan.planVersion == 1

        // 唯一约束（inspectionType, productId, planVersion）友好校验
        Map dup = callQc(admin, 'carpaiQcSavePlan', [
                planName: '重复版本', inspectionType: 'IQC', productId: productId,
                samplingType: 'FULL', planVersion: '1'])
        assert dup.code == 40919: "重复版本应 40919: ${dup}"

        // 详情含检验项
        Map got = callQc(admin, 'carpaiQcGetPlan', [planId: planId])
        assert got.code == 0 && got.data.items.size() == 2
        assert got.data.items[0].itemName == '外观检查' && got.data.items[0].criticalFlag == 'Y'

        // 启用 v1 成功；v2 同类型同产品启用冲突
        Map act1 = callQc(admin, 'carpaiQcActivatePlan', [planId: planId])
        assert act1.code == 0 && act1.data.plan.statusId == 'QC_PLAN_ACTIVE'
        Map saved2 = callQc(admin, 'carpaiQcSavePlan', [
                planName: 'UT IQC 方案 v2', inspectionType: 'IQC', productId: productId,
                samplingType: 'FULL', planVersion: '2'])
        assert saved2.code == 0: "v2 建方案应成功: ${saved2}"
        String planId2 = saved2.data.plan.planId
        Map act2 = callQc(admin, 'carpaiQcActivatePlan', [planId: planId2])
        assert act2.code == 40919: "同类型同产品第二个 ACTIVE 应 40919: ${act2}"

        // 停用 v1 后 v2 可启用
        Map dis = callQc(admin, 'carpaiQcDisablePlan', [planId: planId])
        assert dis.code == 0 && dis.data.plan.statusId == 'QC_PLAN_DISABLED'
        Map act2b = callQc(admin, 'carpaiQcActivatePlan', [planId: planId2])
        assert act2b.code == 0: "停用 v1 后 v2 应可启用: ${act2b}"

        // 不存在/状态校验
        assert callQc(admin, 'carpaiQcGetPlan', [planId: 'NO-PLAN']).code == 40438
        assert callQc(admin, 'carpaiQcActivatePlan', [planId: 'NO-PLAN']).code == 40438
        Map reDis = callQc(admin, 'carpaiQcDisablePlan', [planId: planId2])
        assert reDis.code == 0: "DISABLED→ACTIVE→停用应可: ${reDis}"
        Map reAct = callQc(admin, 'carpaiQcActivatePlan', [planId: planId])
        assert reAct.code == 0: "停用后可重新启用: ${reAct}"
    }

    // ──────────────────────────────────────────────────────────────
    // 2. 建单抽样：GB2828_II / 无方案退化全检 / 参数校验
    // ──────────────────────────────────────────────────────────────
    @Test
    void createOrderSamplingAndValidation() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-GB-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        String planId = activeFixedPlan(productId, BigDecimal.TEN) // 仅用于自动匹配（FIXED 10）
        // 覆盖为 GB2828_II 抽样：直接改方案不可改 samplingType（ACTIVE），另建 GB2828 方案并停用 FIXED
        Map gbPlan = callQc(admin, 'carpaiQcSavePlan', [
                planName: 'UT GB2828 方案', inspectionType: 'IQC', productId: productId,
                samplingType: 'GB2828_II', planVersion: '2', aqlCode: '1.0'])
        assert gbPlan.code == 0: "GB2828 方案创建失败: ${gbPlan}"
        assert callQc(admin, 'carpaiQcDisablePlan', [planId: planId]).code == 0
        assert callQc(admin, 'carpaiQcActivatePlan', [planId: gbPlan.data.plan.planId]).code == 0

        // GB2828_II Level II：批量 10 → 样本 3
        Map order = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'PURCHASE_RECEIPT', sourceRefId: 'PO-UT-1',
                productId: productId, sourceQty: '10', facilityId: FACILITY])
        assert order.code == 0: "GB2828 建单失败: ${order}"
        assert order.httpResponseStatus == 201
        assert order.data.order.sampleQty == 3: "批量10 应抽 3: ${order.data.order.sampleQty}"
        assert order.data.order.planId == gbPlan.data.plan.planId
        assert order.data.order.planVersion == 2
        assert order.data.order.statusId == 'QC_CREATED'
        assert (order.data.order.inspectionNo as String).startsWith('IQC-')

        // 无方案产品 → 退化全检（FULL）
        String productId2 = "QC${RUN_TAG}-NOPL-${SEQ.incrementAndGet()}"
        ensureProduct(productId2)
        Map order2 = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'OQC', sourceType: 'SALES_SHIPMENT', productId: productId2, sourceQty: '50'])
        assert order2.code == 0: "无方案建单失败: ${order2}"
        assert order2.data.order.sampleQty == 50 && order2.data.order.planId == null

        // 42263 集合
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'XXX', productId: productId,
                sourceQty: '10']).code == 42263: '非法类型应 42263'
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: productId,
                sourceQty: '10', sampleQty: '11']).code == 42263: 'sampleQty>sourceQty 应 42263'
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: 'NO-PROD',
                sourceQty: '10']).code == 42263: '产品不存在应 42263'
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: productId,
                sourceQty: '0']).code == 42263: 'sourceQty<=0 应 42263'
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: productId,
                sourceQty: '10', workEffortId: 'NO-WE']).code == 42263: '工单不存在应 42263'
        // 方案非 ACTIVE / 不存在
        Map draftPlan = callQc(admin, 'carpaiQcSavePlan', [
                planName: 'DRAFT 方案', inspectionType: 'IPQC', productId: productId,
                samplingType: 'FULL', planVersion: '1'])
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IPQC', productId: productId,
                sourceQty: '10', planId: draftPlan.data.plan.planId]).code == 40919: 'DRAFT 方案建单应 40919'
        assert callQc(admin, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: productId,
                sourceQty: '10', planId: 'NO-PLAN']).code == 40438: '方案不存在应 40438'
    }

    // ──────────────────────────────────────────────────────────────
    // 3. 状态机：开始 → 分批提交 → 达到 sampleQty 自动定稿 QC_PASSED
    // ──────────────────────────────────────────────────────────────
    @Test
    void orderStateMachineBatchSubmitFinalize() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-PS-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        String planId = activeFixedPlan(productId, new BigDecimal('10'))
        Map created = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '100', facilityId: FACILITY, planId: planId])
        assert created.code == 0: "建单失败: ${created}"
        String inspectionId = created.data.order.inspectionId
        assert created.data.order.sampleQty == 10

        // 开始检验
        Map started = callQc(admin, 'carpaiQcStartOrder', [inspectionId: inspectionId])
        assert started.code == 0 && started.data.order.statusId == 'QC_IN_PROGRESS'
        assert started.data.order.actualStartTs

        // 分批提交：前 2 行（未达 sampleQty，不定稿）
        Map batch1 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: '外观', verdict: 'PASS'], [itemName: '尺寸', verdict: 'PASS']]])
        assert batch1.code == 0: "首批提交失败: ${batch1}"
        assert batch1.data.finalized == false && batch1.data.statusId == 'QC_IN_PROGRESS'
        assert batch1.data.inspectedQty == 2 && batch1.data.passQty == 2

        // 再提 8 行 → 达 sampleQty=10 自动定稿
        List more = (1..8).collect { [itemName: "尺寸${it}", verdict: 'PASS'] }
        Map batch2 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId, records: more])
        assert batch2.code == 0: "次批提交失败: ${batch2}"
        assert batch2.data.finalized == true && batch2.data.statusId == 'QC_PASSED'
        assert batch2.data.inspectedQty == 10 && batch2.data.passQty == 10 && batch2.data.failQty == 0

        // 终态后拒绝再提交 / 再开始
        Map again = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: '多余', verdict: 'PASS']]])
        assert again.code == 40919: "终态单再提交应 40919: ${again}"
        Map restart = callQc(admin, 'carpaiQcStartOrder', [inspectionId: inspectionId])
        assert restart.code == 40919: "非 QC_CREATED 再开始应 40919: ${restart}"

        // 明细与台账
        Map detail = callQc(admin, 'carpaiQcGetOrder', [inspectionId: inspectionId])
        assert detail.code == 0 && detail.data.records.size() == 10
        assert detail.data.records.every { it.verdict == 'PASS' && it.sourceFlag == 'MANUAL' && it.recordedBy == 'admin' }
    }

    // ──────────────────────────────────────────────────────────────
    // 4. FAIL + 复检覆盖 + 处置闭环（数量分配/审批/执行/回填）
    // ──────────────────────────────────────────────────────────────
    @Test
    void failVerdictDispositionClosedLoop() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-FL-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        String planId = activeFixedPlan(productId, new BigDecimal('10'))

        // ① 建单 + FAIL 判定
        Map created = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '100', planId: planId])
        String inspectionId = created.data.order.inspectionId
        Map failSubmit = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: '外观', verdict: 'PASS'],
                          [seqId: '002', itemName: '焊点', verdict: 'FAIL', defectCode: 'D001', defectQty: 3,
                           measuredValue: 2.5]]])
        assert failSubmit.code == 0 && failSubmit.data.statusId == 'QC_IN_PROGRESS'
        assert failSubmit.data.failQty == 3 && failSubmit.data.inspectedQty == 4

        // ② 复检覆盖 seqId=002 → PASS（failQty 回落，全量重聚合守恒）
        Map recheck = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[seqId: '002', itemName: '焊点', verdict: 'PASS', measuredValue: 9.9]]])
        assert recheck.code == 0: "复检覆盖失败: ${recheck}"
        assert recheck.data.passQty == 2 && recheck.data.failQty == 0

        // ③ 补齐至 sampleQty：3 PASS + 5 FAIL(defectQty 1) → failQty=5 → 定稿 QC_FAILED
        List finalRows = (1..3).collect { [itemName: "项${it}", verdict: 'PASS'] } +
                (1..5).collect { [itemName: "不良${it}", verdict: 'FAIL', defectCode: 'D002', defectQty: 1] }
        Map finalSubmit = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId, records: finalRows])
        assert finalSubmit.code == 0 && finalSubmit.data.statusId == 'QC_FAILED': "FAIL 定稿失败: ${finalSubmit}"
        assert finalSubmit.data.failQty == 5 && finalSubmit.data.inspectedQty == 10
        // 覆盖未追加：明细仍 10 行，002 为 PASS
        Map detail = callQc(admin, 'carpaiQcGetOrder', [inspectionId: inspectionId])
        assert detail.data.records.size() == 10
        assert detail.data.records.find { it.seqId == '002' }.verdict == 'PASS'

        // ④ 数量分配校验：合计≠failQty → 42263；非法类型 → 42263
        assert callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId,
                dispositionType: 'REWORK', qtyToRework: '4']).code == 42263: '分配合计≠failQty 应 42263'
        assert callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId,
                dispositionType: 'DESTROY', qtyToRework: '5']).code == 42263: '非法处置类型应 42263'

        // ⑤ REWORK 处置：让步 2 + 返工 3 = failQty 5 → PROPOSED
        Map disp = callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId,
                dispositionType: 'REWORK', qtyConceded: '2', qtyToRework: '3', reason: '焊点虚焊'])
        assert disp.code == 0 && disp.httpResponseStatus == 201: "建处置失败: ${disp}"
        assert disp.data.disposition.statusId == 'QC_DISP_PROPOSED'
        assert (disp.data.disposition.dispositionNo as String).startsWith('DSP-')
        String dispositionId = disp.data.disposition.dispositionId

        // ⑥ 在途互斥：PROPOSED 未决时再发起 → 40920
        assert callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId,
                dispositionType: 'SCRAP', qtyScrapped: '5']).code == 40920: '在途互斥应 40920'

        // ⑦ 审批 → 执行（挂返工工单）→ 检验单 QC_DISPOSITIONED 回填
        GenericValue reworkWe = createWorkOrder("QC${RUN_TAG}-RW-${SEQ.incrementAndGet()}")
        Map approved = callQc(admin, 'carpaiQcDecideDisposition', [dispositionId: dispositionId,
                decision: 'APPROVED', remarks: '同意返工'])
        assert approved.code == 0 && approved.data.disposition.statusId == 'QC_DISP_APPROVED'
        assert approved.data.disposition.decidedBy == 'admin'
        Map executed = callQc(admin, 'carpaiQcExecuteDisposition', [dispositionId: dispositionId,
                reworkWorkEffortId: reworkWe.workEffortId])
        assert executed.code == 0 && executed.data.disposition.statusId == 'QC_DISP_EXECUTED'
        assert executed.data.orderStatusId == 'QC_DISPOSITIONED'
        GenericValue orderGv = EntityQuery.use(getDelegator()).from('CarpaiQcOrder')
                .where('inspectionId', inspectionId).queryOne()
        assert orderGv.getString('statusId') == 'QC_DISPOSITIONED'
        assert orderGv.getString('dispositionId') == dispositionId

        // ⑧ EXECUTED 后再决策/再执行 → 40920
        assert callQc(admin, 'carpaiQcDecideDisposition', [dispositionId: dispositionId,
                decision: 'REJECTED']).code == 40920: 'EXECUTED 再决策应 40920'
        assert callQc(admin, 'carpaiQcExecuteDisposition', [dispositionId: dispositionId]).code == 40920

        // ⑨ REJECTED 分支：新建 FAIL 单 → CONCESSION → REJECTED → 可再发起
        Map created2 = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId, sourceQty: '100', planId: planId])
        String inspectionId2 = created2.data.order.inspectionId
        Map fail2 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId2, completed: 'true',
                records: [[itemName: '外观', verdict: 'FAIL', defectCode: 'D003']]])
        assert fail2.code == 0 && fail2.data.statusId == 'QC_FAILED': "completed 定稿失败: ${fail2}"
        Map disp2 = callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId2,
                dispositionType: 'CONCESSION', qtyConceded: '1'])
        assert disp2.code == 0
        Map rejected = callQc(admin, 'carpaiQcDecideDisposition', [dispositionId: disp2.data.disposition.dispositionId,
                decision: 'REJECTED'])
        assert rejected.code == 0 && rejected.data.disposition.statusId == 'QC_DISP_REJECTED'
        assert callQc(admin, 'carpaiQcExecuteDisposition', [dispositionId: disp2.data.disposition.dispositionId]).code == 40920
        Map disp3 = callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: inspectionId2,
                dispositionType: 'SCRAP', qtyScrapped: '1'])
        assert disp3.code == 0: "REJECTED 后可再发起: ${disp3}"

        // ⑩ PASSED 单不可发起处置 40919；不存在单 40439
        Map passedOrder = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'OQC', sourceType: 'MANUAL', productId: productId, sourceQty: '10'])
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: passedOrder.data.order.inspectionId, completed: 'true',
                records: [[itemName: '出货检', verdict: 'PASS']]]).data.statusId == 'QC_PASSED'
        assert callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: passedOrder.data.order.inspectionId,
                dispositionType: 'CONCESSION', qtyConceded: '1']).code == 40919
        assert callQc(admin, 'carpaiQcCreateDisposition', [inspectionId: 'NO-INS',
                dispositionType: 'SCRAP', qtyScrapped: '1']).code == 40439
    }

    // ──────────────────────────────────────────────────────────────
    // 5. 取消与终态守卫
    // ──────────────────────────────────────────────────────────────
    @Test
    void cancelOrderAndTerminalGuards() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-CC-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        Map created = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId, sourceQty: '10'])
        String inspectionId = created.data.order.inspectionId

        Map cancelled = callQc(admin, 'carpaiQcCancelOrder', [inspectionId: inspectionId, remarks: '来源单作废'])
        assert cancelled.code == 0 && cancelled.data.order.statusId == 'QC_CANCELLED'
        assert callQc(admin, 'carpaiQcCancelOrder', [inspectionId: inspectionId]).code == 40919: '重复取消应 40919'
        assert callQc(admin, 'carpaiQcStartOrder', [inspectionId: inspectionId]).code == 40919
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: 'x', verdict: 'PASS']]]).code == 40919
        assert callQc(admin, 'carpaiQcGetOrder', [inspectionId: 'NO-INS']).code == 40439
    }

    // ──────────────────────────────────────────────────────────────
    // 6. 角色越权：无组 40312 × 3；检验员不可审批处置
    // ──────────────────────────────────────────────────────────────
    @Test
    void roleGuards40312() {
        String productId = "QC${RUN_TAG}-RO-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        GenericValue nobody = ensureUser('ut_qc_nobody')
        GenericValue inspector = grantGroup('ut_qc_inspector', 'CARPAI_QC_INSPECTOR')

        assert callQc(nobody, 'carpaiQcSavePlan', [planName: '越权方案', inspectionType: 'IQC']).code == 40312
        assert callQc(nobody, 'carpaiQcCreateOrder', [inspectionType: 'IQC', productId: productId,
                sourceQty: '10']).code == 40312
        assert callQc(nobody, 'carpaiQcSubmitResult', [inspectionId: 'ANY',
                records: [[itemName: 'x', verdict: 'PASS']]]).code == 40312

        // 检验员可建方案，但不可审批/执行处置（决策员角色）
        Map saved = callQc(inspector, 'carpaiQcSavePlan', [
                planName: '检验员方案', inspectionType: 'IPQC', productId: productId, samplingType: 'FULL'])
        assert saved.code == 0: "检验员建方案应成功: ${saved}"
        assert callQc(inspector, 'carpaiQcDecideDisposition', [dispositionId: 'ANY',
                decision: 'APPROVED']).code == 40312
        assert callQc(inspector, 'carpaiQcExecuteDisposition', [dispositionId: 'ANY']).code == 40312
    }

    // ──────────────────────────────────────────────────────────────
    // 7. 提交参数 42263 集合
    // ──────────────────────────────────────────────────────────────
    @Test
    void submitRecordValidation42263() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-V4-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        Map created = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId, sourceQty: '10'])
        String inspectionId = created.data.order.inspectionId

        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId, records: []]).code == 40919: '空 records 应 409'
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: 'x', verdict: 'GOOD']]]).code == 42263: '非法 verdict 应 42263'
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: 'x', verdict: 'FAIL']]]).code == 42263: 'FAIL 缺 defectCode 应 42263'
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[verdict: 'PASS']]]).code == 42263: '缺 itemName 应 42263'
        assert callQc(admin, 'carpaiQcSubmitResult', [inspectionId: inspectionId,
                records: [[itemName: 'x', verdict: 'PASS', defectQty: -1]]]).code == 42263: '负 defectQty 应 42263'
        // 非法过滤参数
        assert callQc(admin, 'carpaiQcListPlans', [statusId: 'WRONG']).code == 42263
        assert callQc(admin, 'carpaiQcDashboard', [inspectionType: 'SQC']).code == 42263
    }

    // ──────────────────────────────────────────────────────────────
    // 8. MES quality-results 挂单联动（PASS 定稿 / REWORK→FAIL / 优雅降级）
    // ──────────────────────────────────────────────────────────────
    @Test
    void mesQualityResultAttachAndDegradation() {
        ensureConfig()
        GenericValue admin = getUserLogin('admin')
        String workEffortId = "QC${RUN_TAG}-MES-${SEQ.incrementAndGet()}"
        createWorkOrder(workEffortId)
        String productId = "QC${RUN_TAG}-MESP-${SEQ.incrementAndGet()}"
        ensureProduct(productId)

        Map created = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IPQC', sourceType: 'WORK_ORDER_OP', productId: productId,
                sourceQty: '100', workEffortId: workEffortId, opSeqId: '10'])
        assert created.code == 0: "IPQC 建单失败: ${created}"
        String inspectionNo = created.data.order.inspectionNo as String
        String inspectionId = created.data.order.inspectionId as String

        // MES 回传携带 inspectionNo → 自动挂单，单行综合判定 PASS 定稿
        Map body = [woId: "MES-QC${RUN_TAG}-1", workEffortId: workEffortId, opSeqId: 10,
                    inspectionType: 'IPQC', result: 'PASS', inspectorId: 'mes-insp-1',
                    inspectionNo: inspectionNo]
        String bodyJson = JsonOutput.toJson(body)
        Map resp = getDispatcher().runSync('carpaiMesReceiveQualityResult', new HashMap(
                [workEffortId: workEffortId, body: bodyJson] +
                        signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', bodyJson)))
        assert resp.code == 0: "MES 回传失败: ${resp}"
        assert resp.data.inspectionAttached == true: "应挂单成功: ${resp.data}"
        assert resp.data.inspectionNo == inspectionNo
        assert resp.data.inspectionStatusId == 'QC_PASSED'
        assert resp.data.inspectionFinalized == true
        GenericValue record = EntityQuery.use(getDelegator()).from('CarpaiQcOrderItem')
                .where('inspectionId', inspectionId).queryFirst()
        assert record.getString('sourceFlag') == 'MES' && record.getString('recordedBy') == 'MES:mes-insp-1'

        // REWORK → FAIL 判定（同工单档案 woId 映射唯一，回传 woId 必须一致）
        Map created2 = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IPQC', sourceType: 'WORK_ORDER_OP', productId: productId,
                sourceQty: '100', workEffortId: workEffortId, opSeqId: '20'])
        assert created2.code == 0: "IPQC 二单建单失败: ${created2}"
        Map body2 = [woId: "MES-QC${RUN_TAG}-1", workEffortId: workEffortId, opSeqId: 20,
                     inspectionType: 'IPQC', result: 'REWORK', inspectorId: 'mes-insp-2',
                     defectCode: 'D_MES', inspectionNo: created2.data.order.inspectionNo]
        String body2Json = JsonOutput.toJson(body2)
        Map resp2 = getDispatcher().runSync('carpaiMesReceiveQualityResult', new HashMap(
                [workEffortId: workEffortId, body: body2Json] +
                        signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', body2Json)))
        assert resp2.code == 0 && resp2.data.inspectionAttached == true
        assert resp2.data.inspectionStatusId == 'QC_FAILED': "REWORK 应判 FAIL: ${resp2.data}"

        // 优雅降级：不存在的检验单不阻塞回传主流程
        Map body3 = [woId: "MES-QC${RUN_TAG}-1", workEffortId: workEffortId, opSeqId: 30,
                     inspectionType: 'IPQC', result: 'PASS', inspectorId: 'mes-insp-3',
                     inspectionNo: 'IQC-20990101-9999']
        String body3Json = JsonOutput.toJson(body3)
        Map resp3 = getDispatcher().runSync('carpaiMesReceiveQualityResult', new HashMap(
                [workEffortId: workEffortId, body: body3Json] +
                        signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', body3Json)))
        assert resp3.code == 0: "挂单失败不应阻塞主流程: ${resp3}"
        assert resp3.data.inspectionAttached == false
        assert (resp3.data.inspectionAttachMessage as String).contains('不存在')

        // 工单不一致降级：回传工单存在但与检验单绑定工单不同
        GenericValue otherWe = createWorkOrder("QC${RUN_TAG}-WE2-${SEQ.incrementAndGet()}")
        Map created4 = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IPQC', sourceType: 'WORK_ORDER_OP', productId: productId,
                sourceQty: '100', workEffortId: workEffortId, opSeqId: '40'])
        Map body4 = [woId: "MES-QC${RUN_TAG}-4", workEffortId: otherWe.workEffortId, opSeqId: 40,
                     inspectionType: 'IPQC', result: 'PASS', inspectorId: 'mes-insp-4',
                     inspectionNo: created4.data.order.inspectionNo]
        String body4Json = JsonOutput.toJson(body4)
        Map resp4 = getDispatcher().runSync('carpaiMesReceiveQualityResult', new HashMap(
                [workEffortId: otherWe.workEffortId, body: body4Json] +
                        signedHeaders('POST', '/rest/carpai/mes/v1/quality-results', body4Json)))
        assert resp4.code == 0 && resp4.data.inspectionAttached == false
        assert (resp4.data.inspectionAttachMessage as String).contains('不一致')
    }

    // ──────────────────────────────────────────────────────────────
    // 9. 看板聚合：状态分布/类型合格率/不良 Pareto/待检清单/日期窗
    // ──────────────────────────────────────────────────────────────
    @Test
    void dashboardAggregation() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-DH-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        // 专用工厂隔离（测试方法间共享事务，CARPAI_FAC_STL_01 会被其他用例占用）
        String dashFacility = "QC${RUN_TAG}-DF-${SEQ.incrementAndGet()}"
        getDelegator().makeValue('Facility', [facilityId: dashFacility, facilityTypeId: 'WAREHOUSE',
                facilityName: "UT QC 看板工厂 ${dashFacility}"]).create()

        // FAIL 单（不良码 D_P）
        Map failOrder = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '10', facilityId: dashFacility])
        Map f1 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: failOrder.data.order.inspectionId, completed: 'true',
                records: [[itemName: '来料检', verdict: 'FAIL', defectCode: 'D_P', defectQty: 2]]])
        assert f1.code == 0 && f1.data.statusId == 'QC_FAILED'

        // PASSED 单（OQC）
        Map passOrder = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'OQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '10', facilityId: dashFacility])
        Map f2 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: passOrder.data.order.inspectionId, completed: 'true',
                records: [[itemName: '出货检', verdict: 'PASS']]])
        assert f2.code == 0 && f2.data.statusId == 'QC_PASSED'

        // 进行中单 + 取消单
        Map progressOrder = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '100', facilityId: dashFacility])
        Map f3 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: progressOrder.data.order.inspectionId,
                records: [[itemName: '部分', verdict: 'PASS']]])
        assert f3.code == 0 && f3.data.statusId == 'QC_IN_PROGRESS'
        Map cancelOrder = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IPQC', sourceType: 'MANUAL', productId: productId,
                sourceQty: '10', facilityId: dashFacility])
        assert callQc(admin, 'carpaiQcCancelOrder', [inspectionId: cancelOrder.data.order.inspectionId]).code == 0

        // 看板（工厂过滤）
        Map dash = callQc(admin, 'carpaiQcDashboard', [facilityId: dashFacility])
        assert dash.code == 0: "看板失败: ${dash}"
        assert dash.data.totals.orders == 4: "本测试仅 4 单: ${dash.data.totals}"
        assert dash.data.statusCounts.QC_FAILED == 1 && dash.data.statusCounts.QC_PASSED == 1
        assert dash.data.statusCounts.QC_IN_PROGRESS == 1 && dash.data.statusCounts.QC_CANCELLED == 1
        assert dash.data.typeStats.IQC.total == 2 && dash.data.typeStats.IQC.failed == 1
        assert dash.data.typeStats.OQC.passed == 1 && dash.data.typeStats.OQC.passRate == 100.00
        assert dash.data.typeStats.IQC.passRate == 0.00: "IQC 关闭 1 单全不合格，passRate 应 0: ${dash.data.typeStats.IQC}"
        assert dash.data.defectTop.size() == 1 && dash.data.defectTop[0].defectCode == 'D_P'
        assert dash.data.defectTop[0].count == 1
        assert dash.data.pendingList.size() == 1 && dash.data.pendingList[0].inspectionId == progressOrder.data.order.inspectionId

        // 日期窗过滤（含当日）与类型过滤
        Map dash2 = callQc(admin, 'carpaiQcDashboard', [facilityId: dashFacility,
                dateFrom: '2026-01-01', dateTo: '2099-12-31', inspectionType: 'IQC'])
        assert dash2.code == 0 && dash2.data.totals.orders == 2
        assert dash2.data.statusCounts.QC_PASSED == null: "类型过滤后不含 OQC"
    }

    // ──────────────────────────────────────────────────────────────
    // 8. 检验模板库版本化：发布快照 / 版本历史 / 详情 / 建单锁定版本
    // ──────────────────────────────────────────────────────────────
    @Test
    void planRevisionSnapshotAndHistory() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-REV-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        Map saved = callQc(admin, 'carpaiQcSavePlan', [
                planName: 'UT 版本化方案', inspectionType: 'IQC', productId: productId,
                samplingType: 'FIXED', sampleQty: '10'])
        assert saved.code == 0: "建方案失败: ${saved}"
        String planId = saved.data.plan.planId
        // 初始无检验项（DRAFT 可更新）
        assert callQc(admin, 'carpaiQcActivatePlan', [planId: planId]).code == 0

        // 发布第一版快照
        Map rev1 = callQc(admin, 'carpaiQcPublishPlanRevision',
                [planId: planId, changeRemarks: '首版'])
        assert rev1.code == 0: "发布版本失败: ${rev1}"
        assert rev1.data.revision.revisionNo == 1L
        assert rev1.data.revision.itemCount == 0: "无检验项时 itemCount=0: ${rev1.data.revision}"
        String rev1Id = rev1.data.revision.revisionId

        // 再发一版（含说明），revisionNo 递增且快照不可变
        Map rev2 = callQc(admin, 'carpaiQcPublishPlanRevision',
                [planId: planId, changeRemarks: '第二版'])
        assert rev2.code == 0 && rev2.data.revision.revisionNo == 2L

        // 历史列表倒序（2 → 1）
        Map history = callQc(admin, 'carpaiQcListPlanRevisions', [planId: planId])
        assert history.code == 0: "历史查询失败: ${history}"
        assert history.data.total == 2
        assert history.data.revisions.collect { it.revisionNo } == [2L, 1L]
        assert history.data.revisions.every { !it.containsKey('items') }: "历史列表不含 items 大字段"

        // 详情含 items（空数组）
        Map detail = callQc(admin, 'carpaiQcGetPlanRevision', [revisionId: rev1Id])
        assert detail.code == 0: "详情失败: ${detail}"
        assert detail.data.revision.items == []: "无检验项方案快照 items 应为空数组: ${detail.data.revision}"

        // 不存在 → 40438；缺参在 dispatcher 层即被拦截（ServiceValidationException），此处仅验证不存在场景
        assert callQc(admin, 'carpaiQcGetPlanRevision', [revisionId: 'NO-REV']).code == 40438
        assert callQc(admin, 'carpaiQcPublishPlanRevision', [planId: 'NO-PLAN']).code == 40438

        // 建单锁定版本：按快照头计算抽样（FIXED 10），不受方案后续修改影响
        Map locked = callQc(admin, 'carpaiQcCreateOrder', [
                inspectionType: 'IQC', sourceType: 'PURCHASE_RECEIPT', productId: productId,
                sourceQty: '100', facilityId: FACILITY, planRevisionId: rev1Id])
        assert locked.code == 0: "锁定版本建单失败: ${locked}"
        assert locked.data.order.planRevisionId == rev1Id
        assert locked.data.order.sampleQty == 10: "锁定快照应按 FIXED 10 抽样: ${locked.data.order.sampleQty}"

        // 非 ACTIVE 方案不可发布快照
        assert callQc(admin, 'carpaiQcDisablePlan', [planId: planId]).code == 0
        assert callQc(admin, 'carpaiQcPublishPlanRevision', [planId: planId]).code == 40919
    }

    // ──────────────────────────────────────────────────────────────
    // 9. AQL 查表：正常/加严/放宽转移
    // ──────────────────────────────────────────────────────────────
    @Test
    void aqlLookupSeverityTransitions() {
        GenericValue admin = getUserLogin('admin')

        // 正常检验（基准）：批量 1000 / AQL 1.0 → 字码 K（501~1200），样本 125，Ac=3 Re=4
        Map normal = callQc(admin, 'carpaiQcAqlLookup', [lotSize: 1000L, aql: '1.0'])
        assert normal.code == 0: "AQL 查表失败: ${normal}"
        assert normal.data.plan.sampleSizeCode == 'K'
        assert normal.data.plan.sampleQty == 125L
        assert normal.data.plan.ac == 3L && normal.data.plan.re == 4L
        assert normal.data.plan.severity == 'NORMAL'

        // 加严：字码前移（K→J），Ac 收紧（3→2）
        Map tightened = callQc(admin, 'carpaiQcAqlLookup',
                [lotSize: 1000L, aql: '1.0', severity: 'TIGHTENED'])
        assert tightened.code == 0: "加严查表失败: ${tightened}"
        assert tightened.data.plan.sampleSizeCode == 'J'
        assert tightened.data.plan.sampleQty == 80L
        assert tightened.data.plan.ac == 2L && tightened.data.plan.re == 3L
        assert tightened.data.plan.severity == 'TIGHTENED'

        // 放宽：样本量 ~40%（125→ceil(25)*2=50），Ac 放宽（3→4）
        Map reduced = callQc(admin, 'carpaiQcAqlLookup',
                [lotSize: 1000L, aql: '1.0', severity: 'REDUCED'])
        assert reduced.code == 0: "放宽查表失败: ${reduced}"
        assert reduced.data.plan.sampleQty == 50L
        assert reduced.data.plan.ac == 4L && reduced.data.plan.re == 5L
        assert reduced.data.plan.severity == 'REDUCED'

        // 加严到极限字码 A 仍保持 Ac≥0
        Map maxTight = callQc(admin, 'carpaiQcAqlLookup',
                [lotSize: 2L, aql: '0.25', severity: 'TIGHTENED'])
        assert maxTight.code == 0 && maxTight.data.plan.ac >= 0L

        // 非法 severity / lotSize / aql → 42263
        assert callQc(admin, 'carpaiQcAqlLookup',
                [lotSize: 1000L, aql: '1.0', severity: 'WRONG']).code == 42263
        assert callQc(admin, 'carpaiQcAqlLookup', [lotSize: 0L, aql: '1.0']).code == 42263
        assert callQc(admin, 'carpaiQcAqlLookup', [lotSize: 1000L, aql: '9.9']).code == 42263
    }

    // ──────────────────────────────────────────────────────────────
    // 9b. 业务事件自动建单 ECA：收货→IQC / 发货→OQC（幂等/无方案/全检跳过）
    // ──────────────────────────────────────────────────────────────
    @Test
    void ecaAutoCreateOrder() {
        GenericValue admin = getUserLogin('admin')
        String productId = "UT-QC-ECA-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        String receiptId = "UT-ECA-RCPT-${SEQ.incrementAndGet()}"
        // 造 ShipmentReceipt（quantityAccepted=100）
        getDelegator().create('ShipmentReceipt', [
                receiptId        : receiptId,
                productId        : productId,
                quantityAccepted : new BigDecimal('100'),
                datetimeReceived : UtilDateTime.nowTimestamp(),
        ])

        // 无 ACTIVE 方案 → 静默跳过（autoCreated=false）
        Map noPlan = callQc(admin, 'carpaiQcAutoCreateOnReceipt', [receiptId: receiptId])
        assert noPlan.data.autoCreated == false: "无方案应跳过: ${noPlan}"

        // 建 FIXED 抽样方案（sampleQty=10）并启用 → 自动建单成功
        String planId = activeFixedPlan(productId, new BigDecimal('10'))
        Map created = callQc(admin, 'carpaiQcAutoCreateOnReceipt', [receiptId: receiptId])
        assert created.data.autoCreated == true: "有方案应建单: ${created}"
        assert created.data.sampleQty == 10: "抽样按方案 FIXED 10: ${created.data}"
        String inspectionId = created.data.inspectionId

        // 幂等：同 receiptId 重复触发不重复建单
        Map replay = callQc(admin, 'carpaiQcAutoCreateOnReceipt', [receiptId: receiptId])
        assert replay.data.autoCreated == false: "重复触发应幂等跳过: ${replay}"
        assert replay.data.reason?.contains('幂等') || replay.data.reason?.contains('已存在'): "跳过原因: ${replay.data.reason}"

        // 全检方案跳过：换 FULL 方案（sampleQty=100=sourceQty）
        String productId2 = "UT-QC-ECA2-${SEQ.incrementAndGet()}"
        ensureProduct(productId2)
        String receiptId2 = "UT-ECA-RCPT2-${SEQ.incrementAndGet()}"
        getDelegator().create('ShipmentReceipt', [
                receiptId        : receiptId2,
                productId        : productId2,
                quantityAccepted : new BigDecimal('100'),
                datetimeReceived : UtilDateTime.nowTimestamp(),
        ])
        String fullPlanId = activeFixedPlan(productId2, new BigDecimal('100'))
        Map fullSkip = callQc(admin, 'carpaiQcAutoCreateOnReceipt', [receiptId: receiptId2])
        assert fullSkip.data.autoCreated == false: "全检方案应跳过: ${fullSkip}"
        assert fullSkip.data.reason?.contains('全检'): "跳过原因应为全检: ${fullSkip.data.reason}"

        // 发货 → OQC：造 Shipment + ShipmentItem（quantity=100），无 OQC 方案静默跳过
        // statusId 有外键 shpmnt_stts，用 Demo 种子已播种的 SHIPMENT_SHIPPED
        String shipmentId = "UT-ECA-SHP-${SEQ.incrementAndGet()}"
        getDelegator().create('Shipment', [
                shipmentId: shipmentId,
                statusId  : 'SHIPMENT_SHIPPED',
        ])
        getDelegator().create('ShipmentItem', [
                shipmentId       : shipmentId,
                shipmentItemSeqId: '00001',
                productId        : productId,
                quantity         : new BigDecimal('100'),
        ])
        Map oqcNoPlan = callQc(admin, 'carpaiQcAutoCreateOnShipment', [shipmentId: shipmentId])
        assert oqcNoPlan.data.autoCreated == false: "无 OQC 方案应跳过: ${oqcNoPlan}"

        // 建 OQC FIXED 方案（sampleQty=10）→ 自动建单成功且 sourceType=SALES_SHIPMENT
        Map oqcPlanSaved = callQc(admin, 'carpaiQcSavePlan', [
                planName: "UT OQC 自动方案 ${productId}", inspectionType: 'OQC', productId: productId,
                samplingType: 'FIXED', sampleQty: '10', facilityId: FACILITY])
        assert oqcPlanSaved.code == 0: "建 OQC 方案失败: ${oqcPlanSaved}"
        assert callQc(admin, 'carpaiQcActivatePlan', [planId: oqcPlanSaved.data.plan.planId]).code == 0
        Map oqcCreated = callQc(admin, 'carpaiQcAutoCreateOnShipment', [shipmentId: shipmentId])
        assert oqcCreated.data.autoCreated == true: "有 OQC 方案应建单: ${oqcCreated}"
        assert oqcCreated.data.inspectionType == 'OQC' && oqcCreated.data.sourceRefId == "SHIP-${shipmentId}"

        // 检验单确实落库且挂方案
        GenericValue order = EntityQuery.use(getDelegator()).from('CarpaiQcOrder')
                .where('inspectionId', inspectionId).queryOne()
        assert order != null && order.getString('planId') == planId
        assert order.getString('sourceType') == 'PURCHASE_RECEIPT'
        assert order.getBigDecimal('sampleQty') == 10
    }

    /** 浮点近似比较（BigDecimal，容忍 0.001 舍入）。 */
    private static boolean near(Object actual, Object expected) {
        if (actual == null || expected == null) {
            return false
        }
        double a = (actual as BigDecimal).doubleValue()
        double b = (expected as BigDecimal).doubleValue()
        double eps = 0.001
        return Math.abs(a - b) < eps
    }

    // ──────────────────────────────────────────────────────────────
    // 10. AQL 加严/放宽/暂停转移规则 + 批次判定（切片 2）
    // ──────────────────────────────────────────────────────────────
    @Test
    void aqlJudgeLotTronsferRules() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-TR-${SEQ.incrementAndGet()}"
        String facilityId = "QC${RUN_TAG}-TRF-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        Map base = [productId: productId, inspectionType: 'IQC', facilityId: facilityId, lotSize: 1000L, aql: '1.0']

        // ① 正常检验首批：Ac=3，defectQty 0 接收；按严一档（0.65）同字码 Ac=2 仍接收 → 加分资格 Y，转移得分 +3
        Map first = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
        assert first.code == 0: "首批判定失败: ${first}"
        assert first.data.accepted == true
        assert first.data.judgement.verdict == 'ACCEPT'
        assert first.data.judgement.ac == 3L
        assert first.data.judgement.sampleSizeCode == 'K'
        assert first.data.judgement.bonusFlag == 'Y'
        assert first.data.judgement.severity == 'NORMAL'
        assert first.data.state.severity == 'NORMAL'
        assert first.data.state.tronsferScore == 3L
        assert first.data.state.redusedReady == false

        // ② 累计 10 批接收 → 转移得分 30，具备转放宽资格（未批准前不自动放宽）
        Map tenth = first
        for (int i = 2; i <= 10; i++) {
            tenth = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
            assert tenth.code == 0: "第 ${i} 批判定失败: ${tenth}"
        }
        assert tenth.data.state.tronsferScore == 30L
        assert tenth.data.state.redusedReady == true
        assert tenth.data.state.severity == 'NORMAL'
        assert tenth.data.state.judgedLots == 10

        // ③ 第 11 批带负责部门批准 → 正常→放宽（REDUCED）
        Map redused = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L, aproveReduced: 'Y'])
        assert redused.code == 0: "批准转放宽失败: ${redused}"
        assert redused.data.state.severity == 'REDUCED'
        assert redused.data.reason.contains('正常→放宽')

        // ④ 放宽检验：样本 50、Ac4/Re5；接收批维持放宽
        Map red2 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
        assert red2.code == 0
        assert red2.data.plan.severity == 'REDUCED'
        assert red2.data.plan.sampleSizeCode == 'K'
        assert red2.data.plan.sampleQty == 50L
        assert red2.data.plan.ac == 4L
        assert red2.data.plan.re == 5L
        assert red2.data.accepted == true
        assert red2.data.state.severity == 'REDUCED'

        // ⑤ 放宽下 1 批不接收（5 缺陷 > Ac4）→ 立即切回正常，转移得分清零
        Map backNormal = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 5L])
        assert backNormal.code == 0
        assert backNormal.data.accepted == false
        assert backNormal.data.judgement.verdict == 'REJECT'
        assert backNormal.data.state.severity == 'NORMAL'
        assert backNormal.data.state.tronsferScore == 0L
        assert backNormal.data.reason.contains('放宽→正常')

        // ⑥ 正常下连续 2 批不接收（5 批窗口内）→ 正常→加严
        Map rej1 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 9L])
        assert rej1.data.state.severity == 'NORMAL'
        assert rej1.data.state.rejectsInWindow5 == 1
        Map rej2 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 9L])
        assert rej2.data.state.severity == 'TIGHTENED'
        assert rej2.data.judgement.nextSeverity == 'TIGHTENED'
        assert rej2.data.reason.contains('正常→加严')

        // ⑦ 加严检验：字码降一档（K→J），样本 80，Ac2/Re3
        Map tight1 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
        assert tight1.code == 0
        assert tight1.data.plan.severity == 'TIGHTENED'
        assert tight1.data.plan.sampleSizeCode == 'J'
        assert tight1.data.plan.sampleQty == 80L
        assert tight1.data.plan.ac == 2L
        assert tight1.data.state.tightAccepts == 1

        // ⑧ 加严下连续 5 批接收 → 回到正常
        Map tight5 = tight1
        for (int i = 2; i <= 5; i++) {
            tight5 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
            assert tight5.code == 0
        }
        assert tight5.data.state.severity == 'NORMAL'
        assert tight5.data.reason.contains('加严→正常')

        // ⑨ 正常下再连续 2 批不接收 → 回加严
        callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 9L])
        Map rej4 = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 9L])
        assert rej4.data.state.severity == 'TIGHTENED'

        // ⑨b 加严下累计 5 批不接收 → 暂停检验（STEOPED）
        Map stoped = rej4
        for (int i = 1; i <= 5; i++) {
            stoped = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 9L])
            assert stoped.code == 0
        }
        assert stoped.data.state.severity == 'STEOPED'
        assert stoped.data.state.tightRejects == 5
        assert stoped.data.reason.contains('暂停检验')

        // ⑨c 暂停检验后未带 restart 继续判定 → 40923
        Map blocked = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L])
        assert blocked.code == 40923: "暂停检验未 restart 继续判定应 40923: ${blocked}"

        // ⑩ 根因整改确认后 restart=Y → 从加严重启（按加严档位判定）
        Map restarted = callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L, restart: 'Y'])
        assert restarted.code == 0: "restart 重启失败: ${restarted}"
        assert restarted.data.plan.severity == 'TIGHTENED'
        assert restarted.data.judgement.restartedFlag == 'Y'
        assert restarted.data.state.severity == 'TIGHTENED'
        assert restarted.data.state.tightAccepts == 1
        assert restarted.data.state.tightRejects == 0
        assert restarted.data.reason.contains('从加严检验重新起步')

        // ⑪ 连续批判定列表：总数 28、正序截断、状态与回放一致（⑨c 被 40923 拦截不入库）
        Map listed = callQc(admin, 'carpaiQcListLotJudges', [productId: productId, inspectionType: 'IQC',
                facilityId: facilityId, aql: '1.0', limit: 3])
        assert listed.code == 0: "判定列表失败: ${listed}"
        assert listed.data.total == 28
        assert listed.data.judments.size() == 3
        assert listed.data.state.severity == 'TIGHTENED'
        assert listed.data.state.judgedLots == 28
        assert listed.data.judments[2].restartedFlag == 'Y'

        // ⑪b 参数非法（42263）：lotSize 非正 / aql 非法 / 缺陷数负 / 列表缺 aql
        // （缺 productId/defectQty 属 dispatcher 层必填校验，直接抛 ServiceValidationException，不在服务内 42263）
        assert callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L, lotSize: 0L]).code == 42263
        assert callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: 0L, aql: '9.9']).code == 42263
        assert callQc(admin, 'carpaiQcJudgeLot', base + [defectQty: -1L]).code == 42263
        // carpaiQcListLotJudges 缺 aql（必填）同样在 dispatcher 层直接抛 ServiceValidationException
    }

    // ──────────────────────────────────────────────────────────────
    // 11. SPC 控制图（XBAR_R / I_MR / P）+ 过程能力 Cp/Cpk/Pp/Ppk 正式化（切片 3）
    // ──────────────────────────────────────────────────────────────
    @Test
    void spcControlChartsAndCapabilityFormal() {
        GenericValue admin = getUserLogin('admin')
        String productId = "QC${RUN_TAG}-SPC-${SEQ.incrementAndGet()}"
        String facilityId = "QC${RUN_TAG}-SF-${SEQ.incrementAndGet()}"
        String itemName = "尺寸-${SEQ.incrementAndGet()}"
        ensureProduct(productId)
        getDelegator().makeValue('Facility', [facilityId: facilityId, facilityTypeId: 'WAREHOUSE',
                facilityName: "UT QC SPC 工厂 ${facilityId}"]).create()
        String planId = activeFixedPlan(productId, new BigDecimal('10'))

        List vals1 = ['10.0', '10.2', '9.8', '10.1', '10.3', '9.9', '10.0', '10.2', '9.7', '10.1']
        List vals2 = ['10.1', '9.9', '10.2', '10.0', '10.4', '9.8', '10.1', '10.3', '10.0', '9.9']

        // 两张 PASS 单，各 10 个计量值（共 20 值）
        Map o1 = callQc(admin, 'carpaiQcCreateOrder', [planId: planId, inspectionType: 'IQC',
                productId: productId, sourceQty: '100', facilityId: facilityId])
        assert o1.code == 0: "SPC 建单 1 失败: ${o1}"
        Map s1 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: o1.data.order.inspectionId,
                records: vals1.collect { [itemName: itemName, verdict: 'PASS', measuredValue: it] }])
        assert s1.code == 0 && s1.data.statusId == 'QC_PASSED': "SPC 提交 1 失败: ${s1}"

        Map o2 = callQc(admin, 'carpaiQcCreateOrder', [planId: planId, inspectionType: 'IQC',
                productId: productId, sourceQty: '100', facilityId: facilityId])
        assert o2.code == 0: "SPC 建单 2 失败: ${o2}"
        Map s2 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: o2.data.order.inspectionId,
                records: vals2.collect { [itemName: itemName, verdict: 'PASS', measuredValue: it] }])
        assert s2.code == 0 && s2.data.statusId == 'QC_PASSED': "SPC 提交 2 失败: ${s2}"

        // 第 3 单（不同检验项）：1 条 FAIL（缺陷 1）+ 2 条 PASS → failQty 1 / inpsectedQty 3
        Map o3 = callQc(admin, 'carpaiQcCreateOrder', [planId: planId, inspectionType: 'IQC',
                productId: productId, sourceQty: '100', facilityId: facilityId])
        assert o3.code == 0: "SPC 建单 3 失败: ${o3}"
        Map s3 = callQc(admin, 'carpaiQcSubmitResult', [inspectionId: o3.data.order.inspectionId, completed: 'true',
                records: [[itemName: "不良-${itemName}", verdict: 'FAIL', defectCode: 'D-UT-01', defectQty: 1L],
                          [itemName: "外观-${itemName}", verdict: 'PASS'],
                          [itemName: "外观-${itemName}", verdict: 'PASS']]])
        assert s3.code == 0: "SPC 提交 3 失败: ${s3}"

        // ① XBAR_R（子组 n=4）：5 子组；X̿=10.05，R̄=0.44；UCL=10.3708/LCL=9.7292；RUCL=1.0041；σ=R̄/d2=0.2137
        Map xb = callQc(admin, 'carpaiQcControlChart', [chartType: 'XBAR_R', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName, subgroupSize: 4])
        assert xb.code == 0: "XBAR_R 控制图失败: ${xb}"
        assert xb.data.chartType == 'XBAR_R'
        assert xb.data.subgroupSize == 4
        assert xb.data.sampleCount == 20
        assert xb.data.groupCount == 5
        assert near(xb.data.points[0], 10.025)
        assert near(xb.data.points[1], 10.1)
        assert near(xb.data.points[4], 10.075)
        assert near(xb.data.ranges[3], 0.6)
        assert near(xb.data.center, 10.05)
        assert near(xb.data.ucl, 10.3708)
        assert near(xb.data.lcl, 9.7292)
        assert near(xb.data.rCenter, 0.44)
        assert near(xb.data.rUcl, 1.0041)
        assert near(xb.data.rLcl, 0.0)
        assert near(xb.data.sigmaEstimate, 0.2137)
        assert xb.data.sigmaEstimateSource.contains('d2')
        assert xb.data.violations.size() == 0
        assert xb.data.rViolations.size() == 0
        assert xb.data.violationRules.size() == 4

        // ② I_MR：20 点 / 19 移动极差；中心=均值 10.05；MR̄=0.2789；σ=MR̄/1.128=0.2473；
        //    UCL=10.792 / LCL=9.308；MR UCL=0.9113
        Map im = callQc(admin, 'carpaiQcControlChart', [chartType: 'I_MR', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName])
        assert im.code == 0: "I_MR 控制图失败: ${im}"
        assert im.data.chartType == 'I_MR'
        assert im.data.sampleCount == 20
        assert im.data.points.size() == 20
        assert im.data.ranges.size() == 19
        assert near(im.data.center, 10.05)
        assert near(im.data.rCenter, 0.2789)
        assert near(im.data.sigmaEstimate, 0.2473)
        assert near(im.data.ucl, 10.792)
        assert near(im.data.lcl, 9.308)
        assert near(im.data.rUcl, 0.9113)
        assert near(im.data.rLcl, 0.0)

        // ③ P 控制图（按工厂+类型，不按检验项）：3 批；不合格品率 1/3、0、0；p̿=1/23=0.04348
        Map pc = callQc(admin, 'carpaiQcControlChart', [chartType: 'P', facilityId: facilityId,
                inspectionType: 'IQC'])
        assert pc.code == 0: "P 控制图失败: ${pc}"
        assert pc.data.chartType == 'P'
        assert pc.data.groupCount == 3
        assert pc.data.points.size() == 3
        assert pc.data.totalFailQty == 1
        assert pc.data.totalInspectedQty == 23
        assert near(pc.data.center, 0.04348)
        assert near(pc.data.ucl, 0.2644)
        assert near(pc.data.lcl, 0.0)
        assert pc.data.violations.size() == 1
        assert pc.data.violations[0].rules.size() == 1
        assert pc.data.violations[0].rules[0] == '1'

        // ③b XBAR_S（子组 n=4）：S̄=0.1948；X̿=10.05；UCL=10.3671/LCL=9.7329；S UCL=0.4413；σ=S̄/c4=0.2114
        Map xs = callQc(admin, 'carpaiQcControlChart', [chartType: 'XBAR_S', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName, subgroupSize: 4])
        assert xs.code == 0: "XBAR_S 控制图失败: ${xs}"
        assert xs.data.chartType == 'XBAR_S'
        assert xs.data.subgroupSize == 4
        assert xs.data.sampleCount == 20
        assert xs.data.groupCount == 5
        assert near(xs.data.center, 10.05)
        assert near(xs.data.rCenter, 0.1948)
        assert near(xs.data.ucl, 10.3671)
        assert near(xs.data.lcl, 9.7329)
        assert near(xs.data.rUcl, 0.4413)
        assert near(xs.data.rLcl, 0.0)
        assert near(xs.data.sigmaEstimate, 0.2114)
        assert xs.data.sigmaEstimateSource.contains('c4')
        assert xs.data.points.size() == 5
        assert xs.data.ranges.size() == 5

        // ③c C 控制图（不合格品数）：3 批，c̄=1/3=0.3333；UCL=0.3333+3√0.3333=2.0654；LCL=0
        Map cc = callQc(admin, 'carpaiQcControlChart', [chartType: 'C', facilityId: facilityId,
                inspectionType: 'IQC'])
        assert cc.code == 0: "C 控制图失败: ${cc}"
        assert cc.data.chartType == 'C'
        assert cc.data.groupCount == 3
        assert cc.data.points.size() == 3
        assert near(cc.data.center, 0.3333)
        assert near(cc.data.ucl, 2.0654)
        assert near(cc.data.lcl, 0.0)
        assert cc.data.totalFailQty == 1

        // ③d U 控制图（单位不合格数）：3 批；ŷ=1/23=0.04348；n̄=7.67；
        //     σ=√(ŷ/n̄)=0.0753；UCL=0.04348+3×0.0753=0.2694；LCL=0
        Map uc = callQc(admin, 'carpaiQcControlChart', [chartType: 'U', facilityId: facilityId,
                inspectionType: 'IQC'])
        assert uc.code == 0: "U 控制图失败: ${uc}"
        assert uc.data.chartType == 'U'
        assert uc.data.groupCount == 3
        assert uc.data.points.size() == 3
        assert near(uc.data.center, 0.04348)
        assert near(uc.data.ucl, 0.2694)
        assert near(uc.data.lcl, 0.0)
        assert uc.data.totalFailQty == 1
        assert uc.data.totalInspectedQty == 23

        // ④ 过程能力（组内 σ̂ 用 R̄/d2，n=4）：σw=0.2137，σO=0.1850；
        //    Cp=1.2479 / Cpk=1.1699；Pp=1.4417 / Ppk=1.3516；无超规格
        Map cap = callQc(admin, 'carpaiQcCapability', [usl: '10.8', lsl: '9.2', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName, subgroupSize: 4])
        assert cap.code == 0: "过程能力失败: ${cap}"
        assert cap.data.sigmaUsedForCap == 'WITHIN'
        assert cap.data.subgroupSize == 4
        assert cap.data.groupCount == 5
        assert cap.data.n == 20
        assert near(cap.data.rBar, 0.44)
        assert near(cap.data.sigmaWithin, 0.2137)
        assert near(cap.data.sigmaOverall, 0.185)
        assert near(cap.data.Cp, 1.2479)
        assert near(cap.data.Cpk, 1.1699)
        assert near(cap.data.Pp, 1.4417)
        assert near(cap.data.Ppk, 1.3516)
        assert cap.data.outOfSpecCount == 0

        // ⑤ 参数非法（42263）：缺 usl/lsl、usl≤lsl、chartType 非法、子组大小非法、样本不足
        assert callQc(admin, 'carpaiQcCapability', [facilityId: facilityId, inspectionType: 'IQC']).code == 42263
        assert callQc(admin, 'carpaiQcCapability', [usl: '9.2', lsl: '10.8', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName]).code == 42263
        assert callQc(admin, 'carpaiQcControlChart', [chartType: 'WRONG', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName]).code == 42263
        assert callQc(admin, 'carpaiQcControlChart', [chartType: 'XBAR_R', facilityId: facilityId,
                inspectionType: 'IQC', itemName: itemName, subgroupSize: 1]).code == 42263
        assert callQc(admin, 'carpaiQcControlChart', [chartType: 'XBAR_R', facilityId: facilityId,
                inspectionType: 'IQC', itemName: "NO-ITME-${SEQ.incrementAndGet()}", subgroupSize: 4]).code == 42263
    }
}
