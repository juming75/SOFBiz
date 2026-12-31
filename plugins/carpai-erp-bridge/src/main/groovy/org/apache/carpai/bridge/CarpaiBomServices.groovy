package org.apache.carpai.bridge

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * BOM 可视化切片（追赶1）：多层展开 / Where-used 反查 / 工艺路线步骤。
 * 数据模型：OFBiz ProductAssoc 自关联（productAssocTypeId=MANUF_COMPONENT，
 * 父项 productId → 子项 productIdTo），不依赖 manufacturing 组件 getBOMTree
 * （BOMTree/BOMNode 重对象），返回扁平 JSON 由前端渲染树图。
 * 纪律：只读、auth=true 走 OFBiz JWT、use-transaction=false、
 * 环路保护（visited 集合截断）、深度上限 maxDepth 默认 10 封顶 20。
 */

/**
 * BOM 可视化切片（追赶1）：多层展开 / Where-used 反查 / 工艺路线步骤。
 * 数据模型：OFBiz ProductAssoc 自关联（productAssocTypeId=MANUF_COMPONENT，
 * 父项 productId → 子项 productIdTo），不依赖 manufacturing 组件 getBOMTree
 * （BOMTree/BOMNode 重对象），返回扁平 JSON 由前端渲染树图。
 * 纪律：只读、auth=true 走 OFBiz JWT、use-transaction=false、
 * 环路保护（visited 集合截断）、深度上限 maxDepth 默认 10 封顶 20。
 * 注：Groovy 脚本顶层 private static final 常量在 static 方法中不可见，
 * 魔法值已内联为字面量（10/20/'MANUF_COMPONENT'），与 QC 套件既有风格一致。
 */

Map carpaiBomExplode() {
    try {
        String productId = text(parameters.productId)
        if (!productId) {
            return fail(422, 42263, 'productId 必填')
        }
        GenericValue root = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).cache(true).queryOne()
        if (root == null) {
            return fail(404, 40438, "产品不存在：${productId}")
        }
        int maxDepth = clampDepth(parameters.maxDepth)
        String assocTypeId = text(parameters.productAssocTypeId) ?: 'MANUF_COMPONENT'

        List<Map> nodes = []
        List<Map> edges = []
        Set<String> visited = [] as Set
        // BFS 展开：队列元素 [父 productId, 子关联 GenericValue, 深度]
        List<List> queue = []
        collectChildren(productId, assocTypeId, queue)
        int seq = 0
        visited.add(productId)
        nodes.add(bomNodeMap(root, productId, 0, null))
        while (!queue.isEmpty()) {
            List entry = queue.remove(0)
            String parentId = entry[0] as String
            GenericValue assoc = entry[1] as GenericValue
            int depth = entry[2] as int
            String childId = assoc.getString('productIdTo')
            edges.add([
                    fromProductId: parentId, toProductId: childId,
                    quantity     : assoc.getBigDecimal('quantity'),
                    scrapFactor  : assoc.getBigDecimal('scrapFactor'),
                    sequenceNum  : assoc.getLong('sequenceNum'),
                    routingWorkEffortId: assoc.getString('routingWorkEffortId'),
            ])
            if (depth >= maxDepth) {
                continue
            }
            if (visited.contains(childId)) {
                // 环路截断：补节点并标记 cycle，不再下钻
                GenericValue child = EntityQuery.use(delegator).from('Product')
                        .where('productId', childId).cache(true).queryOne()
                if (child != null) {
                    boolean seen = nodes.any { it.productId == childId }
                    if (!seen) {
                        Map node = bomNodeMap(child, childId, depth, null)
                        node.cycle = true
                        nodes.add(node)
                    } else {
                        nodes.find { it.productId == childId }.cycle = true
                    }
                }
                continue
            }
            visited.add(childId)
            GenericValue child = EntityQuery.use(delegator).from('Product')
                    .where('productId', childId).cache(true).queryOne()
            if (child == null) {
                continue
            }
            if (!nodes.any { it.productId == childId }) {
                nodes.add(bomNodeMap(child, childId, depth, null))
            }
            collectChildren(childId, assocTypeId, queue, depth + 1)
        }
        return ok([
                productId     : productId,
                productName    : root.getString('productName'),
                productAssocTypeId: assocTypeId,
                maxDepth      : maxDepth,
                truncated     : nodes.size() >= 500,
                nodes         : nodes.take(500),
                edges         : edges.take(1000),
        ])
    } catch (Exception e) {
        return fail(500, 50001, "BOM 展开失败：${e.message}")
    }
}

Map carpaiBomWhereUsed() {
    try {
        String productId = text(parameters.productId)
        if (!productId) {
            return fail(422, 42263, 'productId 必填')
        }
        GenericValue root = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).cache(true).queryOne()
        if (root == null) {
            return fail(404, 40438, "产品不存在：${productId}")
        }
        int maxDepth = clampDepth(parameters.maxDepth)
        String assocTypeId = text(parameters.productAssocTypeId) ?: 'MANUF_COMPONENT'

        List<Map> nodes = []
        List<Map> edges = []
        Set<String> visited = [productId] as Set
        List<List> queue = []
        collectParents(productId, assocTypeId, queue)
        while (!queue.isEmpty()) {
            List entry = queue.remove(0)
            String childId = entry[0] as String
            GenericValue assoc = entry[1] as GenericValue
            int depth = entry[2] as int
            String parentId = assoc.getString('productId')
            edges.add([
                    fromProductId: parentId, toProductId: childId,
                    quantity     : assoc.getBigDecimal('quantity'),
                    scrapFactor  : assoc.getBigDecimal('scrapFactor'),
                    sequenceNum  : assoc.getLong('sequenceNum'),
            ])
            if (depth >= maxDepth || visited.contains(parentId)) {
                continue
            }
            visited.add(parentId)
            GenericValue parent = EntityQuery.use(delegator).from('Product')
                    .where('productId', parentId).cache(true).queryOne()
            if (parent == null) {
                continue
            }
            if (!nodes.any { it.productId == parentId }) {
                nodes.add(bomNodeMap(parent, parentId, -depth, null))
            }
            collectParents(parentId, assocTypeId, queue, depth + 1)
        }
        return ok([
                productId     : productId,
                productName    : root.getString('productName'),
                productAssocTypeId: assocTypeId,
                maxDepth      : maxDepth,
                nodes         : nodes.take(500),
                edges         : edges.take(1000),
        ])
    } catch (Exception e) {
        return fail(500, 50001, "Where-used 反查失败：${e.message}")
    }
}

Map carpaiBomRouting() {
    try {
        String routingId = text(parameters.routingWorkEffortId)
        if (!routingId) {
            // 未显式给工艺路线时，按产品 MANUF_COMPONENT 关联上的 routingWorkEffortId 反查
            String productId = text(parameters.productId)
            if (!productId) {
                return fail(422, 42263, 'routingWorkEffortId 或 productId 必填其一')
            }
            GenericValue assoc = EntityQuery.use(delegator).from('ProductAssoc')
                    .where('productId', productId, 'productAssocTypeId', 'MANUF_COMPONENT')
                    .filterByDate().queryFirst()
            routingId = assoc?.getString('routingWorkEffortId')
            if (!routingId) {
                return ok([routingWorkEffortId: null, productId: productId,
                           routingName: null, steps: [],
                           reason: '产品无工艺路线关联'])
            }
        }
        GenericValue routing = EntityQuery.use(delegator).from('WorkEffort')
                .where('workEffortId', routingId).cache(true).queryOne()
        if (routing == null) {
            return fail(404, 40438, "工艺路线不存在：${routingId}")
        }
        // 工序序列：WorkEffortAssoc（workEffortIdFrom=工艺路线）按 sequenceNum 排序；
        // 本仓库版本无 WorkEffortItem/SourcingEffort，工序步骤即 WorkEffort 子项
        List<GenericValue> assocs = EntityQuery.use(delegator).from('WorkEffortAssoc')
                .where('workEffortIdFrom', routingId).orderBy('sequenceNum').queryList()
        List<Map> steps = []
        int seq = 0
        for (GenericValue assoc : assocs) {
            GenericValue step = EntityQuery.use(delegator).from('WorkEffort')
                    .where('workEffortId', assoc.getString('workEffortIdTo')).cache(true).queryOne()
            if (step == null) {
                continue
            }
            steps.add([
                    sequenceNum   : assoc.getLong('sequenceNum') ?: seq,
                    workEffortId  : step.getString('workEffortId'),
                    workEffortName: step.getString('workEffortName'),
                    statusId      : step.getString('currentStatusId'),
                    workEffortTypeId: step.getString('workEffortTypeId'),
            ])
            seq += 1
        }
        return ok([
                routingWorkEffortId: routingId,
                routingName       : routing.getString('workEffortName'),
                workEffortTypeId  : routing.getString('workEffortTypeId'),
                steps             : steps,
        ])
    } catch (Exception e) {
        return fail(500, 50001, "工艺路线查询失败：${e.message}")
    }
}

// ── 私有实现 ──

private void collectChildren(String parentId, String assocTypeId, List<List> queue, int depth = 1) {
    List<GenericValue> assocs = EntityQuery.use(delegator).from('ProductAssoc')
            .where('productId', parentId, 'productAssocTypeId', assocTypeId)
            .filterByDate().orderBy('sequenceNum').queryList()
    for (GenericValue assoc : assocs) {
        queue.add([parentId, assoc, depth])
    }
}

private void collectParents(String childId, String assocTypeId, List<List> queue, int depth = 1) {
    List<GenericValue> assocs = EntityQuery.use(delegator).from('ProductAssoc')
            .where('productIdTo', childId, 'productAssocTypeId', assocTypeId)
            .filterByDate().orderBy('sequenceNum').queryList()
    for (GenericValue assoc : assocs) {
        queue.add([childId, assoc, depth])
    }
}

private Map bomNodeMap(GenericValue product, String productId, int depth, Boolean ignored) {
    return [
            productId   : productId,
            productName : product.getString('productName'),
            internalName: product.getString('internalName') ?: product.getString('internalId'),
            productTypeId: product.getString('productTypeId'),
            depth       : depth,
            isProduction: 'PROD_ITEM' == product.getString('productTypeId'),
    ]
}

private static int clampDepth(Object raw) {
    int value
    if (raw instanceof Number) {
        value = ((Number) raw).intValue()
    } else if (raw?.toString()?.isInteger()) {
        value = raw.toString().toInteger()
    } else {
        value = 10
    }
    if (value < 1) {
        return 1
    }
    return value > 20 ? 20 : value
}

private static String text(Object raw) {
    String value = raw?.toString()?.trim()
    return value ?: null
}

private Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}