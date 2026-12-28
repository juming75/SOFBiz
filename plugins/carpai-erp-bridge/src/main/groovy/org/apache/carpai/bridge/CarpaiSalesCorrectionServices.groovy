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

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.sql.Timestamp
import java.util.Locale

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.jdbc.SQLProcessor
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceUtil

/**
 * D5 销售扣减人工冲销/更正隔离切片。
 *
 * 边界：
 * - 只新增 CarpaiSalesDeductionReversal/Item 与正向 InventoryItemDetail，
 *   不修改/删除 CarpaiSalesDeduction/Item 原记录；
 * - 仅 FULLADMIN 或 CARPAI_INV_ADJUSTER（按 UserLoginSecurityGroup 实时判定，
 *   种子未登记该组时不影响代码判定，由主代理决定是否补种子）可写/查；
 * - 客户退货不属于本服务：reasonCode=CUSTOMER_RETURN 直接 422/42257，
 *   引导调用 carpaiReceiveReturn；
 * - 预留错误码（主代理稍后登记 error-codes.md）：
 *   403/40309 无冲销权限；404/40432 原扣减单/明细不存在；
 *   409/40915 冲销 requestId 内容冲突或冲销单状态冲突；
 *   422/42257 冲销数量/原因/目标仓非法或混用客户退货流程。
 */

/**
 * 创建销售扣减人工冲销单并立即把库存正向调回 targetFacilityId（状态 REVERSAL_COMPLETED）。
 * requestId 全局幂等：同键同体返回同一冲销单（HTTP 200 + idempotentReplay=true），
 * 同键不同体返回 409/40915。
 */
Map carpaiCreateSalesDeductionReversal() {
    try {
        Map denied = authorizeReversalAdmin()
        if (denied != null) {
            return denied
        }
        String callerUserLoginId = currentUserLoginId()

        String requestId = text(parameters.requestId) ?: text(parameters.get('Idempotency-Key'))
        if (!requestId) {
            return fail(422, 42257, 'requestId 不能为空（冲销幂等键）')
        }
        if (requestId.length() > 60) {
            return fail(422, 42257, 'requestId 长度不能超过 60 个字符')
        }

        String reasonCode = normalizeReasonCode(parameters.reasonCode)
        if (!reasonCode) {
            return fail(422, 42257, 'reasonCode 不能为空（人工冲销必须填写原因码）')
        }
        if (reasonCode == 'CUSTOMER_RETURN') {
            return fail(422, 42257,
                    '客户退货不属于销售扣减人工冲销：请改走 carpaiReceiveReturn（/rest/carpai/after-sales/{channelAfterSaleId}/receive）')
        }
        if (reasonCode.length() > 20 || !reasonCode.matches('[A-Z][A-Z0-9_]{1,19}')) {
            return fail(422, 42257,
                    "reasonCode 非法：需为 2-20 位大写字母/数字/下划线（CUSTOMER_RETURN 请走退货收货流程）: ${reasonCode}")
        }

        String targetFacilityId = text(parameters.targetFacilityId)
        if (!targetFacilityId) {
            return fail(422, 42257, 'targetFacilityId 不能为空（冲销库存调回的目标仓）')
        }
        GenericValue targetFacility = EntityQuery.use(delegator).from('Facility')
                .where('facilityId', targetFacilityId).queryOne()
        if (targetFacility == null) {
            return fail(422, 42257, "targetFacilityId 非法，仓库不存在: ${targetFacilityId}")
        }

        String deductionId = text(parameters.deductionId)
        String orderId = text(parameters.orderId)
        if (!deductionId && !orderId) {
            return fail(422, 42257, 'deductionId 与 orderId 至少提供一个以定位原销售扣减单')
        }

        List rawItems = resolveReversalItems(parameters)
        if (rawItems.isEmpty()) {
            return fail(422, 42257, 'items 不能为空（至少包含一条冲销明细）')
        }

        GenericValue deduction = null
        if (deductionId) {
            deduction = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
                    .where('deductionId', deductionId).queryOne()
            if (deduction == null) {
                return fail(404, 40432, "原销售扣减单不存在: deductionId=${deductionId}")
            }
            if (orderId && deduction.getString('orderId') != orderId) {
                return fail(422, 42257,
                        "orderId=${orderId} 与 deductionId=${deductionId} 所属订单 ${deduction.getString('orderId')} 不一致")
            }
        } else {
            deduction = EntityQuery.use(delegator).from('CarpaiSalesDeduction')
                    .where('orderId', orderId).queryOne()
            if (deduction == null) {
                return fail(404, 40432, "原销售扣减单不存在: orderId=${orderId}")
            }
        }
        deductionId = deduction.getString('deductionId')
        orderId = deduction.getString('orderId')

        String approvalUserLoginId = text(parameters.approvalUserLoginId)
        if (approvalUserLoginId) {
            GenericValue approver = EntityQuery.use(delegator).from('UserLogin')
                    .where('userLoginId', approvalUserLoginId).queryOne()
            if (approver == null) {
                return fail(422, 42257, "approvalUserLoginId 不存在: ${approvalUserLoginId}")
            }
        }
        String approvedByUserLogin = approvalUserLoginId ?: callerUserLoginId
        String note = text(parameters.note)

        List<GenericValue> originalItems = EntityQuery.use(delegator).from('CarpaiSalesDeductionItem')
                .where('deductionId', deductionId)
                .orderBy('orderItemSeqId', 'deductionItemId')
                .queryList()
        if (originalItems.isEmpty()) {
            return fail(404, 40432, "原销售扣减单没有明细: deductionId=${deductionId}")
        }

        // 先把请求行解析到唯一原扣减明细并校验数量格式；累计已冲销量在拿到明细锁后再次复核。
        List<Map> plannedLines = []
        for (Object rawItem : rawItems) {
            if (!(rawItem instanceof Map)) {
                return fail(422, 42257, 'items 每行必须是对象：{deductionItemId/orderItemSeqId/productId, quantity}')
            }
            Map rawLine = (Map) rawItem
            BigDecimal quantity = parseDecimal(rawLine.get('quantity'))
            if (quantity == null || quantity.signum() <= 0) {
                return fail(422, 42257, "冲销数量必须为大于 0 的数字: ${rawLine.get('quantity')}")
            }
            if (quantity.stripTrailingZeros().scale() > 6) {
                return fail(422, 42257, "冲销数量小数位不能超过 6 位: ${quantity.toPlainString()}")
            }
            if (quantity.precision() - quantity.scale() > 12) {
                return fail(422, 42257, "冲销数量整数位超过 fixed-point(18,6) 上限: ${quantity.toPlainString()}")
            }

            String reqDeductionItemId = text(rawLine.get('deductionItemId'))
            String orderItemSeqId = text(rawLine.get('orderItemSeqId'))
            String productId = text(rawLine.get('productId'))

            GenericValue originalItem = null
            if (reqDeductionItemId) {
                originalItem = originalItems.find { GenericValue row ->
                    row.getString('deductionItemId') == reqDeductionItemId
                }
                if (originalItem == null) {
                    return fail(404, 40432,
                            "原扣减明细不存在或不属于 deductionId=${deductionId}: deductionItemId=${reqDeductionItemId}")
                }
            } else {
                if (!orderItemSeqId && !productId) {
                    return fail(422, 42257,
                            '冲销明细必须提供 deductionItemId，或 orderItemSeqId/productId 组合以定位原扣减明细')
                }
                List<GenericValue> matches = originalItems.findAll { GenericValue row ->
                    (!orderItemSeqId || row.getString('orderItemSeqId') == orderItemSeqId) &&
                            (!productId || row.getString('productId') == productId)
                }
                if (matches.isEmpty()) {
                    return fail(404, 40432,
                            "原扣减明细不存在: orderItemSeqId=${orderItemSeqId}, productId=${productId}")
                }
                if (matches.size() > 1) {
                    return fail(422, 42257,
                            "冲销明细定位到多条原扣减行，请改用 deductionItemId: orderItemSeqId=${orderItemSeqId}, productId=${productId}")
                }
                originalItem = matches.get(0)
            }

            plannedLines.add([
                    originalItem: originalItem,
                    quantity    : quantity
            ])
        }

        String requestHash = sha256(canonical(buildReversalIntentPayload(
                requestId, deduction, reasonCode, targetFacilityId, note, plannedLines)))

        // requestId 串行化：同键重试在锁内读到已建冲销单，避免并发双建。
        acquireCorrectionAdvisoryLock('carpai-sdr-req:' + requestId)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
                .where('requestId', requestId).queryOne()
        if (existing != null) {
            if (existing.getString('statusId') != 'REVERSAL_COMPLETED') {
                return fail(409, 40915,
                        "冲销单状态冲突：requestId=${requestId} 已存在状态 ${existing.getString('statusId')} 的冲销单 ${existing.getString('reversalId')}")
            }
            if (existing.getString('requestHash') != requestHash) {
                return fail(409, 40915,
                        "冲销幂等键冲突：requestId=${requestId} 的业务内容（原单/明细/数量/原因/目标仓）与首次请求不一致")
            }
            return ok(buildReversalDocument(existing, true), 200)
        }

        // 同一原扣减明细的累计冲销串行化：锁内重算累计量，防止并发部分冲销超额。
        TreeSet<String> itemLockKeys = new TreeSet<String>()
        for (Map line : plannedLines) {
            GenericValue originalItem = (GenericValue) line.originalItem
            itemLockKeys.add('carpai-sdr-item:' + originalItem.getString('deductionItemId'))
        }
        for (String lockKey : itemLockKeys) {
            acquireCorrectionAdvisoryLock(lockKey)
        }

        List<Map> resolvedLines = []
        BigDecimal totalQuantity = BigDecimal.ZERO
        for (Map line : plannedLines) {
            GenericValue originalItem = (GenericValue) line.originalItem
            BigDecimal quantity = (BigDecimal) line.quantity
            String deductionItemId = originalItem.getString('deductionItemId')
            BigDecimal alreadyReversed = sumReversedQuantity(deductionItemId)
            BigDecimal deductedQuantity = originalItem.getBigDecimal('deductedQuantity') ?: BigDecimal.ZERO
            BigDecimal reversibleQuantity = deductedQuantity.subtract(alreadyReversed)
            if (reversibleQuantity.signum() <= 0 || quantity.compareTo(reversibleQuantity) > 0) {
                return fail(422, 42257,
                        "冲销数量超过可冲销余量: deductionItemId=${deductionItemId} 已扣=${deductedQuantity.toPlainString()}" +
                                "，累计已冲销=${alreadyReversed.toPlainString()}，本次申请=${quantity.toPlainString()}" +
                                "，可冲销=${reversibleQuantity.max(BigDecimal.ZERO).toPlainString()}")
            }
            resolvedLines.add([
                    originalItem    : originalItem,
                    quantity        : quantity,
                    alreadyReversed : alreadyReversed,
                    afterReversed   : alreadyReversed.add(quantity)
            ])
            totalQuantity = totalQuantity.add(quantity)
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        String reversalId = delegator.getNextSeqId('CarpaiSalesDeductionReversal')
        delegator.makeValue('CarpaiSalesDeductionReversal', [
                reversalId          : reversalId,
                requestId           : requestId,
                requestHash         : requestHash,
                deductionId         : deductionId,
                orderId             : orderId,
                channelOrderId      : deduction.getString('channelOrderId'),
                targetFacilityId    : targetFacilityId,
                reasonCode          : reasonCode,
                note                : note,
                statusId            : 'REVERSAL_COMPLETED',
                totalQuantity       : totalQuantity,
                approvedByUserLogin : approvedByUserLogin,
                approvedDate        : now,
                createdByUserLogin  : callerUserLoginId,
                createdDate         : now,
                updatedByUserLogin  : callerUserLoginId,
                updatedDate         : now
        ]).create()

        for (Map line : resolvedLines) {
            GenericValue originalItem = (GenericValue) line.originalItem
            BigDecimal quantity = (BigDecimal) line.quantity
            Map movement = postPositiveReversalDetail(originalItem, targetFacilityId, quantity,
                    reversalId, orderId, reasonCode)
            String reversalItemId = delegator.getNextSeqId('CarpaiSalesDeductionReversalItem')
            delegator.makeValue('CarpaiSalesDeductionReversalItem', [
                    reversalItemId              : reversalItemId,
                    reversalId                  : reversalId,
                    deductionItemId             : originalItem.getString('deductionItemId'),
                    deductionId                 : deductionId,
                    orderId                     : orderId,
                    orderItemSeqId              : originalItem.getString('orderItemSeqId'),
                    productId                   : originalItem.getString('productId'),
                    facilityId                  : originalItem.getString('facilityId'),
                    targetFacilityId            : targetFacilityId,
                    inventoryItemId             : movement.inventoryItemId,
                    inventoryItemDetailSeqId   : movement.inventoryItemDetailSeqId,
                    quantity                    : quantity,
                    originalDeductedQuantity    : originalItem.getBigDecimal('deductedQuantity') ?: BigDecimal.ZERO,
                    cumulativeReversedQuantity  : (BigDecimal) line.afterReversed,
                    reasonCode                  : reasonCode,
                    createdDate                 : now
            ]).create()
        }

        GenericValue created = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
                .where('reversalId', reversalId).queryOne()
        return ok(buildReversalDocument(created, false), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSalesCorrectionServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiSalesCorrectionServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 查询单个冲销单：reversalId / requestId 精确定位；仅给 orderId 时返回最近一张冲销单
 * （同一订单允许部分冲销产生多张单，集合查询请用 carpaiListSalesDeductionReversals）。
 */
Map carpaiGetSalesDeductionReversal() {
    try {
        Map denied = authorizeReversalAdmin()
        if (denied != null) {
            return denied
        }
        String reversalId = text(parameters.reversalId)
        String requestId = text(parameters.requestId)
        String orderId = text(parameters.orderId)
        if (!reversalId && !requestId && !orderId) {
            return fail(422, 42257, '至少提供 reversalId、requestId 或 orderId 之一')
        }

        GenericValue reversal = null
        if (reversalId) {
            reversal = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
                    .where('reversalId', reversalId).queryOne()
        } else if (requestId) {
            reversal = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
                    .where('requestId', requestId).queryOne()
        } else {
            reversal = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
                    .where('orderId', orderId)
                    .orderBy('-createdDate', '-reversalId')
                    .queryFirst()
        }
        if (reversal == null) {
            return fail(404, 40432,
                    "销售扣减冲销单不存在: reversalId=${reversalId}, requestId=${requestId}, orderId=${orderId}")
        }
        return ok(buildReversalDocument(reversal, false), 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSalesCorrectionServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** 按 deductionId/orderId/statusId/requestId 过滤的冲销单列表（管理员），内存分页。 */
Map carpaiListSalesDeductionReversals() {
    try {
        Map denied = authorizeReversalAdmin()
        if (denied != null) {
            return denied
        }
        Map<String, Object> criteria = new LinkedHashMap<String, Object>()
        for (String field : ['reversalId', 'requestId', 'deductionId', 'orderId', 'statusId']) {
            String value = text(parameters.get(field))
            if (value) {
                criteria.put(field, value)
            }
        }
        int limit = asInteger(parameters.limit, 50)
        if (limit < 1) {
            limit = 50
        }
        if (limit > 200) {
            limit = 200
        }
        int offset = Math.max(asInteger(parameters.offset, 0), 0)

        EntityQuery listQuery = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversal')
        if (!criteria.isEmpty()) {
            listQuery = listQuery.where(criteria)
        }
        List<GenericValue> rows = listQuery
                .orderBy('-createdDate', '-reversalId')
                .queryList()
        int total = rows.size()
        List<Map> items = rows.drop(offset).take(limit).collect { GenericValue row ->
            buildReversalDocument(row, false)
        }
        return ok([
                items : items,
                count : items.size(),
                total : total,
                limit : limit,
                offset: offset
        ], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiSalesCorrectionServices')
        return fail(500, 50001, e.getMessage())
    }
}

// ───────────────────────────── 库存与累计量 ─────────────────────────────

/**
 * 以正向 InventoryItemDetail 把 qty 调回目标仓：QOH/ATP/会计数量同时 +qty。
 * 目标仓无对应批次时按退货回补同口径新建零余额 NON_SERIAL_INV_ITEM 后入账；
 * 库存余额由 InventoryItemDetail 实体 ECA 汇总更新，本方法不直接改 InventoryItem 余额。
 */
Map postPositiveReversalDetail(GenericValue originalItem, String targetFacilityId, BigDecimal quantity,
                               String reversalId, String orderId, String reasonCode) {
    String productId = originalItem.getString('productId')
    BigDecimal unitCost = null
    String lotId = null
    if (originalItem.getString('inventoryItemId')) {
        GenericValue sourceItem = EntityQuery.use(delegator).from('InventoryItem')
                .where('inventoryItemId', originalItem.getString('inventoryItemId')).queryOne()
        if (sourceItem != null) {
            unitCost = sourceItem.getBigDecimal('unitCost')
            lotId = sourceItem.getString('lotId')
        }
    }

    GenericValue destItem = EntityQuery.use(delegator).from('InventoryItem')
            .where('productId', productId, 'facilityId', targetFacilityId)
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
                inventoryItemId        : destItemId,
                inventoryItemTypeId    : 'NON_SERIAL_INV_ITEM',
                productId              : productId,
                facilityId             : targetFacilityId,
                quantityOnHandTotal    : BigDecimal.ZERO,
                availableToPromiseTotal: BigDecimal.ZERO,
                accountingQuantityTotal: BigDecimal.ZERO,
                unitCost               : unitCost ?: BigDecimal.ZERO,
                lotId                  : lotId,
                datetimeReceived       : UtilDateTime.nowTimestamp(),
                comments               : "CARPAI_SALES_REVERSAL_IN ${reversalId}".toString()
        ]).create()
    }

    Map detailResult = dispatcher.runSync('createInventoryItemDetail', [
            inventoryItemId        : destItemId,
            quantityOnHandDiff     : quantity,
            availableToPromiseDiff : quantity,
            accountingQuantityDiff : quantity,
            orderId                : orderId,
            orderItemSeqId         : originalItem.getString('orderItemSeqId'),
            unitCost               : unitCost,
            description            : "CARPAI_SALES_REVERSAL ${reversalId} ${reasonCode} +${quantity.toPlainString()}".toString(),
            comments               : "CARPAI_SALES_REVERSAL ${reversalId} ${originalItem.getString('deductionId')} ${originalItem.getString('deductionItemId')} ${targetFacilityId}".toString(),
            userLogin              : parameters.userLogin
    ])
    if (ServiceUtil.isError(detailResult)) {
        throw new IllegalStateException(ServiceUtil.getErrorMessage(detailResult))
    }
    return [
            inventoryItemId          : destItemId,
            inventoryItemDetailSeqId : detailResult.get('inventoryItemDetailSeqId')?.toString()
    ]
}

/** 汇总某原扣减明细上全部已落账冲销数量（冲销明细 append-only，与 COMPLETED 冲销单同事务创建）。 */
BigDecimal sumReversedQuantity(String deductionItemId) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversalItem')
            .where('deductionItemId', deductionItemId)
            .queryList()
    BigDecimal total = BigDecimal.ZERO
    for (GenericValue row : rows) {
        BigDecimal qty = row.getBigDecimal('quantity')
        if (qty != null) {
            total = total.add(qty)
        }
    }
    return total
}

// ───────────────────────────── 鉴权与锁 ─────────────────────────────

/**
 * REST 网关在不同 Content-Type/服务上下文下可能把 JSON 数组保留为 List、
 * 单元素数组折叠成 Map，或把原始 body 放在 requestBody/body。统一在此兼容。
 */
List resolveReversalItems(Map context) {
    List direct = normalizeReversalItems(context.items)
    if (!direct.isEmpty()) {
        return direct
    }
    for (String key : ['requestBody', 'body', 'jsonBody']) {
        Object rawBody = context.get(key)
        if (rawBody instanceof String && rawBody.toString().trim()) {
            try {
                Object parsed = new groovy.json.JsonSlurper().parseText(rawBody.toString())
                if (parsed instanceof Map) {
                    List fromBody = normalizeReversalItems(((Map) parsed).get('items'))
                    if (!fromBody.isEmpty()) {
                        return fromBody
                    }
                }
            } catch (Exception ignored) {
                // 原始 body 不是本服务 JSON 时继续返回空列表，由主校验给出 422。
            }
        }
    }
    return []
}

List normalizeReversalItems(Object raw) {
    if (raw == null) {
        return []
    }
    if (raw instanceof List) {
        return ((List) raw).findAll { it instanceof Map }
    }
    if (raw instanceof Collection) {
        return ((Collection) raw).findAll { it instanceof Map }.toList()
    }
    if (raw instanceof Map) {
        return [raw]
    }
    if (raw instanceof String && raw.toString().trim()) {
        try {
            Object parsed = new groovy.json.JsonSlurper().parseText(raw.toString())
            return normalizeReversalItems(parsed)
        } catch (Exception ignored) {
            return []
        }
    }
    return []
}

String currentUserLoginId() {
    return parameters.userLogin?.getString('userLoginId') ?: parameters.userLoginId?.toString()?.trim()
}

/** 冲销查询/创建统一要求 FULLADMIN 或 CARPAI_INV_ADJUSTER（按当前有效 UserLoginSecurityGroup 判定）。 */
Map authorizeReversalAdmin() {
    String userLoginId = currentUserLoginId()
    if (!userLoginId) {
        return fail(403, 40309, '未识别登录态：销售扣减冲销仅对管理员/库存调整岗开放')
    }
    if (!isInventoryAdjuster(userLoginId)) {
        return fail(403, 40309,
                "当前账号 ${userLoginId} 无销售扣减冲销权限（需 FULLADMIN 或 CARPAI_INV_ADJUSTER）")
    }
    return null
}

boolean isInventoryAdjuster(String userLoginId) {
    if (!userLoginId) {
        return false
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
            .findAll { GenericValue membership ->
                Timestamp fromDate = membership.getTimestamp('fromDate')
                Timestamp thruDate = membership.getTimestamp('thruDate')
                (fromDate == null || !fromDate.after(now)) && (thruDate == null || !thruDate.before(now))
            }
    return memberships.any { GenericValue membership ->
        membership.getString('groupId') in ['FULLADMIN', 'SUPER', 'CARPAI_INV_ADJUSTER']
    }
}

/** PostgreSQL 事务级咨询锁；非 PostgreSQL 运行时退化为纯幂等预查（与 Bridge/AfterSale 同口径）。 */
void acquireCorrectionAdvisoryLock(String lockKey) {
    SQLProcessor sqlProcessor = new SQLProcessor(
            delegator,
            delegator.getGroupHelperInfo(delegator.getEntityGroupName('OrderHeader'))
    )
    try {
        def connection = sqlProcessor.getConnection()
        String productName = connection.getMetaData().getDatabaseProductName()?.toLowerCase(Locale.ROOT)
        if (productName != null && productName.contains('postgresql')) {
            def statement = connection.prepareStatement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))')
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

// ───────────────────────────── 文档/指纹/基础工具 ─────────────────────────────

Map buildReversalDocument(GenericValue reversal, boolean replay) {
    List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiSalesDeductionReversalItem')
            .where('reversalId', reversal.getString('reversalId'))
            .orderBy('reversalItemId')
            .queryList()
    List<Map> items = []
    for (GenericValue row : rows) {
        items.add([
                reversalItemId            : row.getString('reversalItemId'),
                deductionItemId           : row.getString('deductionItemId'),
                deductionId               : row.getString('deductionId'),
                orderId                   : row.getString('orderId'),
                orderItemSeqId            : row.getString('orderItemSeqId'),
                productId                 : row.getString('productId'),
                facilityId                : row.getString('facilityId'),
                targetFacilityId          : row.getString('targetFacilityId'),
                inventoryItemId           : row.getString('inventoryItemId'),
                inventoryItemDetailSeqId  : row.getString('inventoryItemDetailSeqId'),
                quantity                  : row.getBigDecimal('quantity'),
                originalDeductedQuantity  : row.getBigDecimal('originalDeductedQuantity'),
                cumulativeReversedQuantity: row.getBigDecimal('cumulativeReversedQuantity'),
                reasonCode                : row.getString('reasonCode')
        ])
    }
    return [
            reversalId         : reversal.getString('reversalId'),
            requestId          : reversal.getString('requestId'),
            deductionId        : reversal.getString('deductionId'),
            orderId            : reversal.getString('orderId'),
            channelOrderId     : reversal.getString('channelOrderId'),
            targetFacilityId   : reversal.getString('targetFacilityId'),
            reasonCode         : reversal.getString('reasonCode'),
            note               : reversal.getString('note'),
            statusId           : reversal.getString('statusId'),
            totalQuantity      : reversal.getBigDecimal('totalQuantity'),
            approvedByUserLogin: reversal.getString('approvedByUserLogin'),
            approvedDate       : rfc3339(reversal.getTimestamp('approvedDate')),
            createdByUserLogin : reversal.getString('createdByUserLogin'),
            createdDate        : rfc3339(reversal.getTimestamp('createdDate')),
            updatedByUserLogin : reversal.getString('updatedByUserLogin'),
            updatedDate        : rfc3339(reversal.getTimestamp('updatedDate')),
            idempotentReplay   : replay,
            items              : items
    ]
}

/**
 * 稳定业务指纹：只包含决定冲销意图的字段；数量归一化为去尾零字符串，
 * 明细按原扣减行定位键排序，避免 JSON 顺序/数值标度导致同请求 hash 漂移。
 */
Map buildReversalIntentPayload(String requestId, GenericValue deduction, String reasonCode,
                              String targetFacilityId, String note, List<Map> plannedLines) {
    List<Map> itemFingerprints = plannedLines.collect { Map line ->
        GenericValue originalItem = (GenericValue) line.originalItem
        BigDecimal quantity = (BigDecimal) line.quantity
        return [
                deductionItemId: originalItem.getString('deductionItemId'),
                orderItemSeqId : originalItem.getString('orderItemSeqId'),
                productId      : originalItem.getString('productId'),
                quantity       : quantity.stripTrailingZeros().toPlainString()
        ]
    }.sort { Map a, Map b ->
        String ka = (a.deductionItemId ?: '') + '|' + (a.orderItemSeqId ?: '') + '|' + (a.productId ?: '')
        String kb = (b.deductionItemId ?: '') + '|' + (b.orderItemSeqId ?: '') + '|' + (b.productId ?: '')
        return ka.compareTo(kb)
    }
    return [
            requestId       : requestId,
            deductionId     : deduction.getString('deductionId'),
            orderId         : deduction.getString('orderId'),
            reasonCode      : reasonCode,
            targetFacilityId: targetFacilityId,
            note            : note,
            items           : itemFingerprints
    ]
}

private static String normalizeReasonCode(Object value) {
    String text = text(value)
    return text == null ? null : text.toUpperCase(Locale.ROOT)
}

private static String text(Object value) {
    if (value == null) {
        return null
    }
    String s = value.toString().trim()
    return s ? s : null
}

private static BigDecimal parseDecimal(Object value) {
    if (value == null) {
        return null
    }
    String s = value.toString().trim()
    if (!s) {
        return null
    }
    try {
        return new BigDecimal(s)
    } catch (Exception ignored) {
        return null
    }
}

private static int asInteger(Object value, int fallback) {
    if (value == null) {
        return fallback
    }
    if (value instanceof Number) {
        return ((Number) value).intValue()
    }
    try {
        return Integer.parseInt(value.toString().trim())
    } catch (Exception ignored) {
        return fallback
    }
}

private static String rfc3339(Timestamp timestamp) {
    if (timestamp == null) {
        return null
    }
    return new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX").format(timestamp)
}

private static String sha256(String text) {
    MessageDigest digest = MessageDigest.getInstance('SHA-256')
    return digest.digest(text.getBytes(StandardCharsets.UTF_8)).collect { String.format('%02x', it) }.join()
}

private static String canonical(Object value) {
    if (value == null) {
        return 'null'
    }
    if (value instanceof Map) {
        Map<String, Object> sorted = new TreeMap<String, Object>()
        ((Map) value).each { Object key, Object entry -> sorted.put(key.toString(), entry) }
        return '{' + sorted.collect { String key, Object item -> quote(key) + ':' + canonical(item) }.join(',') + '}'
    }
    if (value instanceof List) {
        return '[' + ((List) value).collect { Object item -> canonical(item) }.join(',') + ']'
    }
    if (value instanceof Number || value instanceof Boolean) {
        return value.toString()
    }
    return quote(value.toString())
}

private static String quote(String text) {
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'
}

private static Map ok(Object data, int httpStatus = 200) {
    return [code: 0, message: 'OK', httpResponseStatus: httpStatus, data: compact(data)]
}

private static Map fail(int httpStatus, int code, String message) {
    return [code: code, message: message ?: 'error', httpResponseStatus: httpStatus, data: null]
}

private static Object compact(Object value) {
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
        return ((List) value).collect { Object item -> compact(item) }
    }
    return value
}
