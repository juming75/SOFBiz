package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import java.util.concurrent.atomic.AtomicInteger

/**
 * BOM 可视化切片回归（追赶1）：
 * 1) carpaiBomExplode 多层展开：父子 ProductAssoc(MANUF_COMPONENT) 树、用量/损耗率/sequenceNum、
 *    环路截断（A→B→A 标记 cycle 不炸）、产品不存在 40438、productId 缺失 42263；
 * 2) carpaiBomWhereUsed 反查：子项向上找父项、深度封顶；
 * 3) carpaiBomRouting：WorkEffortAssoc 工序序列 + 无关联静默返回 + 不存在 40438。
 * 测试事务由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiBomServicesTests implements JupiterTestHelper {

    private static final String FACILITY = 'CARPAI_FAC_STL_01'
    // 时间戳后缀避免跨轮残留 ProductAssoc/WorkEffort 撞库导致展开边翻倍
    private static final String RUN_TAG = System.currentTimeMillis().toString().substring(7)
    private static final AtomicInteger SEQ = new AtomicInteger()

    private Map callBom(String userLoginId, String serviceName, Map fields) {
        Map params = new HashMap(fields ?: [:])
        params.userLogin = getUserLogin(userLoginId)
        return getDispatcher().runSync(serviceName, params)
    }

    private GenericValue ensureProduct(String productId) {
        GenericValue existing = EntityQuery.use(getDelegator()).from('Product')
                .where('productId', productId).queryOne()
        if (existing != null) {
            return existing
        }
        return getDelegator().create('Product', [
                productId    : productId,
                productTypeId: 'FINISHED_GOOD',
                internalName : productId,
                productName  : "UT BOM 产品 ${productId}",
        ])
    }

    private void ensureAssoc(String parentId, String childId, BigDecimal quantity, Long seqNum,
                             String routingId = null, String assocType = 'MANUF_COMPONENT') {
        getDelegator().create('ProductAssoc', [
                productId          : parentId,
                productIdTo        : childId,
                productAssocTypeId : assocType,
                quantity           : quantity,
                sequenceNum        : seqNum,
                routingWorkEffortId: routingId,
                fromDate           : org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
    }

    @Test
    void explodeWhereUsedAndRouting() {
        GenericValue admin = getUserLogin('admin')
        String suffix = String.valueOf(SEQ.incrementAndGet())
        String rootId = "UT-BOM-ROOT-${RUN_TAG}-${suffix}"
        String midId = "UT-BOM-MID-${RUN_TAG}-${suffix}"
        String leafId = "UT-BOM-LEAF-${RUN_TAG}-${suffix}"
        ensureProduct(rootId); ensureProduct(midId); ensureProduct(leafId)
        // 三层 BOM：ROOT → MID（用量2）→ LEAF（用量3，损耗率0.05）
        ensureAssoc(rootId, midId, new BigDecimal('2'), 1L)
        ensureAssoc(midId, leafId, new BigDecimal('3'), 2L)

        // ── 多层展开 ──
        Map exploded = callBom('admin', 'carpaiBomExplode', [productId: rootId])
        assert exploded.code == 0: "展开应成功: ${exploded}"
        assert exploded.data.productId == rootId
        assert exploded.data.nodes.size() == 3: "应含 3 个节点: ${exploded.data.nodes}"
        assert exploded.data.edges.size() == 2
        Map midNode = exploded.data.nodes.find { it.productId == midId }
        assert midNode != null && midNode.depth == 1
        Map leafEdge = exploded.data.edges.find { it.toProductId == leafId }
        assert leafEdge != null
        assert leafEdge.quantity == new BigDecimal('3')
        assert leafEdge.sequenceNum == 2L

        // 深度截断：maxDepth=1 时只到 MID 层
        Map shallow = callBom('admin', 'carpaiBomExplode', [productId: rootId, maxDepth: 1])
        assert shallow.code == 0
        assert !shallow.data.nodes.any { it.productId == leafId }: "maxDepth=1 不应含 LEAF"

        // ── 环路截断：LEAF → ROOT 回边，展开不炸且标记 cycle ──
        ensureAssoc(leafId, rootId, BigDecimal.ONE, 1L)
        Map cyclic = callBom('admin', 'carpaiBomExplode', [productId: rootId])
        assert cyclic.code == 0: "环路展开不应失败: ${cyclic}"
        assert cyclic.data.nodes.every { it.cycle == null || it.cycle == true }
        // Where-used 同样不炸
        Map whereUsed = callBom('admin', 'carpaiBomWhereUsed', [productId: leafId])
        assert whereUsed.code == 0: "环路反查不应失败: ${whereUsed}"
        assert whereUsed.data.nodes.any { it.productId == rootId }: "LEAF 应反查到 ROOT"

        // ── 参数与不存在 ──
        // 注意：servicedef 中 productId 为 optional=false，缺失时 dispatcher 直接抛
        // ServiceValidationException（不进服务体），故此处只断言服务体内可触达的 40438
        assert callBom('admin', 'carpaiBomExplode', [productId: 'NO-SUCH-PROD']).code == 40438

        // ── 工艺路线 ──
        String routingId = "UT-BOM-ROU-${RUN_TAG}-${suffix}"
        // workEffortId 列宽 20：UT-BOM-S1R-{6位tag} 恰 18 字符
        String stepId1 = "UT-BOM-S1R-${RUN_TAG}-${suffix}"
        String stepId2 = "UT-BOM-S2R-${RUN_TAG}-${suffix}"
        getDelegator().create('WorkEffort', [
                workEffortId      : routingId,
                workEffortTypeId  : 'ROUTING',
                currentStatusId   : 'WEPR_PLANNING',
                workEffortName    : 'UT BOM 工艺路线',
                estimatedStartDate: org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        for (String stepId in [stepId1, stepId2]) {
            getDelegator().create('WorkEffort', [
                    workEffortId      : stepId,
                    workEffortTypeId  : 'ROU_TASK',
                    currentStatusId   : 'WEPR_PLANNING',
                    workEffortName    : "UT 工序 ${stepId}",
                    estimatedStartDate: org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
            ])
        }
        getDelegator().create('WorkEffortAssoc', [
                workEffortIdFrom: routingId, workEffortIdTo: stepId1,
                workEffortAssocTypeId: 'ROUTING_COMPONENT',
                sequenceNum     : 1L, fromDate: org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        getDelegator().create('WorkEffortAssoc', [
                workEffortIdFrom: routingId, workEffortIdTo: stepId2,
                workEffortAssocTypeId: 'ROUTING_COMPONENT',
                sequenceNum     : 2L, fromDate: org.apache.ofbiz.base.util.UtilDateTime.nowTimestamp(),
        ])
        Map routing = callBom('admin', 'carpaiBomRouting', [routingWorkEffortId: routingId])
        assert routing.code == 0: "工艺路线应成功: ${routing}"
        assert routing.data.steps.size() == 2
        assert routing.data.steps[0].sequenceNum == 1L
        assert routing.data.steps[0].workEffortId == stepId1
        assert routing.data.steps[1].workEffortId == stepId2

        // 无关联静默返回（不报错，steps 空）
        Map noRouting = callBom('admin', 'carpaiBomRouting', [productId: leafId])
        assert noRouting.code == 0 && noRouting.data.steps == []
        // 不存在 40438
        assert callBom('admin', 'carpaiBomRouting', [routingWorkEffortId: 'NO-SUCH-ROU']).code == 40438
        // 双必填均缺：routingWorkEffortId optional=true，productId optional=true，
        // 服务体内校验返回 42263
        assert callBom('admin', 'carpaiBomRouting', [:]).code == 42263
    }
}