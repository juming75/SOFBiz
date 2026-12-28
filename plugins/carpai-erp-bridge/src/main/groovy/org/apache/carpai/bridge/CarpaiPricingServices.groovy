package org.apache.carpai.bridge

import groovy.json.JsonOutput
import java.math.RoundingMode
import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * 进货价成本模型与低价守卫（仓储/价格审计 F3）。
 *
 * 业务规则：
 * - 进货价 = OFBiz 产品价（含制造毛利） + 物流成本 + 资金成本 + 人工成本 + 其他成本；
 * - 成交价（含直播价）必须高于进货价才合理，低于/等于进货价时阻断并写审计；
 * - 促销/清仓等正当例外必须走人工申请 + 审批（CARPAI_PRC_APPROVER），
 *   审批单带最低成交价与有效期，守卫只认 APPROVED 且在有效期内的例外。
 */
Map carpaiGetProductCost() {
    try {
        String productId = text(parameters.productId)
        if (!productId) {
            return fail(422, 42201, '缺少 productId')
        }
        if (EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        Map cost
        try {
            cost = resolveProductCost(productId, text(parameters.currencyUomId))
        } catch (IllegalStateException missingPrice) {
            return fail(404, 40413, missingPrice.message)
        }
        return ok(cost)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPricingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** 维护进货成本构成；成本组件不允许为负，landedCost 由服务端计算，避免客户端篡改。 */
Map carpaiUpdateProductCost() {
    try {
        String productId = text(parameters.productId)
        if (!productId) {
            return fail(422, 42201, '缺少 productId')
        }
        if (EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        Map components = [:]
        for (String field : ['basePrice', 'logisticsCost', 'capitalCost', 'laborCost', 'otherCost']) {
            BigDecimal value = decimalOrNull(parameters.get(field))
            if (value != null && value.signum() < 0) {
                return fail(422, 42235, "成本项 ${field} 不能为负数")
            }
            components[field] = value
        }
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiProductCost')
                .where('productId', productId).queryOne()
        String currencyUomId = text(parameters.currencyUomId) ?: existing?.getString('currencyUomId') ?: 'CNY'
        BigDecimal basePrice = resolveBasePrice(components.basePrice, existing, productId, currencyUomId)
        if (basePrice == null) {
            return fail(404, 40413, "商品 ${productId} 缺少产品价，无法建立成本模型")
        }
        BigDecimal logistics = components.logisticsCost ?: (existing?.getBigDecimal('logisticsCost') ?: BigDecimal.ZERO)
        BigDecimal capital = components.capitalCost ?: (existing?.getBigDecimal('capitalCost') ?: BigDecimal.ZERO)
        BigDecimal labor = components.laborCost ?: (existing?.getBigDecimal('laborCost') ?: BigDecimal.ZERO)
        BigDecimal other = components.otherCost ?: (existing?.getBigDecimal('otherCost') ?: BigDecimal.ZERO)
        BigDecimal landedCost = scale2(basePrice.add(logistics).add(capital).add(labor).add(other))

        Timestamp now = UtilDateTime.nowTimestamp()
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        GenericValue cost = existing ?: delegator.makeValue('CarpaiProductCost', [productId: productId])
        Map<String, Object> costFields = [
                currencyUomId: currencyUomId,
                basePrice: scale2(basePrice),
                logisticsCost: scale2(logistics),
                capitalCost: scale2(capital),
                laborCost: scale2(labor),
                otherCost: scale2(other),
                landedCost: landedCost,
                effectiveDate: parseDate(parameters.effectiveDate) ?: now,
                updatedByUserLogin: userLoginId,
                lastUpdated: now,
                note: text(parameters.note)
        ]
        costFields.each { String key, Object value -> cost.set(key, value) }
        if (existing == null) {
            cost.create()
        } else {
            cost.store()
        }
        writePriceAudit('COST_UPDATED', productId, null, null, landedCost, null, userLoginId,
                [basePrice: scale2(basePrice), logisticsCost: scale2(logistics), capitalCost: scale2(capital),
                 laborCost: scale2(labor), otherCost: scale2(other)])
        return ok(resolveProductCost(productId, currencyUomId), existing == null ? 201 : 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPricingServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiPricingServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/**
 * 价格守卫：unitPrice <= landedCost 时阻断（42236），除非携带有效的 APPROVED 例外审批单。
 * 审批单需满足：商品一致、渠道一致（或 ALL）、当前时间在有效期内、unitPrice >= floorPrice。
 */
Map carpaiEvaluatePrice() {
    try {
        String productId = text(parameters.productId)
        BigDecimal unitPrice = decimalOrNull(parameters.unitPrice)
        if (!productId || unitPrice == null) {
            return fail(422, 42201, '缺少 productId/unitPrice')
        }
        if (unitPrice.signum() <= 0) {
            return fail(422, 42201, 'unitPrice 必须大于 0')
        }
        if (EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        Map cost
        try {
            cost = resolveProductCost(productId, text(parameters.currencyUomId))
        } catch (IllegalStateException missingPrice) {
            return fail(404, 40413, missingPrice.message)
        }
        BigDecimal landedCost = cost.landedCost as BigDecimal
        String channelType = (text(parameters.channelType) ?: 'ALL').toUpperCase()
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        String exceptionId = text(parameters.exceptionId)

        if (unitPrice > landedCost) {
            return ok([decision: 'PASS', productId: productId, unitPrice: unitPrice, landedCost: landedCost,
                       margin: scale2(unitPrice.subtract(landedCost)), channelType: channelType])
        }

        if (exceptionId) {
            GenericValue exception = EntityQuery.use(delegator).from('CarpaiPriceException')
                    .where('exceptionId', exceptionId).queryOne()
            if (exception == null) {
                return fail(404, 40414, "价格例外审批单不存在: ${exceptionId}")
            }
            String invalidReason = validatePriceException(exception, productId, channelType, unitPrice)
            if (invalidReason) {
                writePriceAudit('PRICE_GUARD_BLOCKED', productId, channelType, unitPrice, landedCost, exceptionId,
                        userLoginId, [reason: invalidReason])
                return fail(422, 42236, "成交价低于进货价且例外审批不可用：${invalidReason}")
            }
            writePriceAudit('EXCEPTION_APPLIED', productId, channelType, unitPrice, landedCost,
                    exceptionId, userLoginId, [floorPrice: exception.getBigDecimal('floorPrice')])
            return ok([decision: 'ALLOWED_BY_EXCEPTION', productId: productId, unitPrice: unitPrice,
                       landedCost: landedCost, margin: scale2(unitPrice.subtract(landedCost)),
                       channelType: channelType, exceptionId: exceptionId])
        }

        writePriceAudit('PRICE_GUARD_BLOCKED', productId, channelType, unitPrice, landedCost, null, userLoginId,
                [reason: 'below_landed_cost'])
        return fail(422, 42236,
                "成交价 ${unitPrice.stripTrailingZeros().toPlainString()} 不高于进货价 ${landedCost.stripTrailingZeros().toPlainString()}，需促销/清仓例外审批")
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPricingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** 申请低于进货价的例外（促销/清仓）；提交后需 CARPAI_PRC_APPROVER 审批才生效。 */
Map carpaiRequestPriceException() {
    try {
        String productId = text(parameters.productId)
        BigDecimal floorPrice = decimalOrNull(parameters.floorPrice)
        String reasonTypeId = (text(parameters.reasonTypeId) ?: '').toUpperCase()
        if (!productId || floorPrice == null) {
            return fail(422, 42201, '缺少 productId/floorPrice')
        }
        if (floorPrice.signum() <= 0) {
            return fail(422, 42237, 'floorPrice 必须大于 0')
        }
        if (!(reasonTypeId in ['PROMOTION', 'CLEARANCE', 'OTHER'])) {
            return fail(422, 42237, "非法例外原因: ${reasonTypeId}")
        }
        if (EntityQuery.use(delegator).from('Product').where('productId', productId).queryOne() == null) {
            return fail(404, 40401, "商品不存在: ${productId}")
        }
        Map cost
        try {
            cost = resolveProductCost(productId, text(parameters.currencyUomId))
        } catch (IllegalStateException missingPrice) {
            return fail(404, 40413, missingPrice.message)
        }
        BigDecimal landedCost = cost.landedCost as BigDecimal
        if (floorPrice > landedCost) {
            return fail(422, 42237, 'floorPrice 高于进货价，无需例外审批')
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp validFrom = parseDate(parameters.validFrom) ?: now
        Timestamp validTo = parseDate(parameters.validTo)
        if (validTo == null) {
            return fail(422, 42237, '缺少 validTo（例外有效期上限）')
        }
        if (!validTo.after(validFrom)) {
            return fail(422, 42237, 'validTo 必须晚于 validFrom')
        }
        String exceptionId = delegator.getNextSeqId('CarpaiPriceException')
        String userLoginId = parameters.userLogin?.getString('userLoginId') ?: 'system'
        delegator.makeValue('CarpaiPriceException', [
                exceptionId: exceptionId,
                productId: productId,
                channelType: (text(parameters.channelType) ?: 'ALL').toUpperCase(),
                floorPrice: scale2(floorPrice),
                landedCost: landedCost,
                reasonTypeId: reasonTypeId,
                statusId: 'REQUESTED',
                requestedByUserLogin: userLoginId,
                requestedDate: now,
                validFrom: validFrom,
                validTo: validTo,
                note: text(parameters.note)
        ]).create()
        writePriceAudit('EXCEPTION_REQUESTED', productId, text(parameters.channelType), floorPrice, landedCost,
                exceptionId, userLoginId, [reasonTypeId: reasonTypeId])
        GenericValue created = EntityQuery.use(delegator).from('CarpaiPriceException')
                .where('exceptionId', exceptionId).queryOne()
        return ok(priceExceptionDocument(created), 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPricingServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiPricingServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

/** 例外审批：仅 CARPAI_PRC_APPROVER（或 FULLADMIN）可执行；状态机只允许 REQUESTED -> APPROVED/REJECTED。 */
Map carpaiApprovePriceException() {
    try {
        String exceptionId = text(parameters.exceptionId)
        String decision = (text(parameters.decision) ?: '').toUpperCase()
        if (!exceptionId || !(decision in ['APPROVED', 'REJECTED'])) {
            return fail(422, 42201, '缺少 exceptionId/decision（APPROVED|REJECTED）')
        }
        GenericValue exception = EntityQuery.use(delegator).from('CarpaiPriceException')
                .where('exceptionId', exceptionId).queryOne()
        if (exception == null) {
            return fail(404, 40414, "价格例外审批单不存在: ${exceptionId}")
        }
        if (exception.getString('statusId') != 'REQUESTED') {
            return fail(409, 40906, "例外审批单状态不允许审批: ${exception.getString('statusId')}")
        }
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isPriceApprover(userLoginId)) {
            return fail(403, 40304, '当前账号无价格例外审批权限（需 CARPAI_PRC_APPROVER）')
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        Timestamp validFrom = parseDate(parameters.validFrom) ?: exception.getTimestamp('validFrom')
        Timestamp validTo = parseDate(parameters.validTo) ?: exception.getTimestamp('validTo')
        if (decision == 'APPROVED' && !validTo.after(validFrom)) {
            return fail(422, 42237, 'validTo 必须晚于 validFrom')
        }
        exception.set('statusId', decision)
        exception.set('approvedByUserLogin', userLoginId)
        exception.set('approvedDate', now)
        exception.set('validFrom', validFrom)
        exception.set('validTo', validTo)
        String note = text(parameters.note)
        if (note) {
            exception.set('note', note)
        }
        exception.store()
        writePriceAudit(decision == 'APPROVED' ? 'EXCEPTION_APPROVED' : 'EXCEPTION_REJECTED',
                exception.getString('productId'), exception.getString('channelType'),
                exception.getBigDecimal('floorPrice'), exception.getBigDecimal('landedCost'),
                exceptionId, userLoginId, [note: note])
        return ok(priceExceptionDocument(exception))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiPricingServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiPricingServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

private static BigDecimal scale2(BigDecimal value) {
    return value == null ? null : value.setScale(2, RoundingMode.HALF_UP)
}

private static BigDecimal decimalOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    BigDecimal parsed = null
    try {
        parsed = new BigDecimal(value.toString().trim())
    } catch (NumberFormatException ignored) {
        parsed = null
    }
    return parsed
}

private static String text(Object value) {
    String text = value?.toString()?.trim()
    return text ?: null
}

private static Timestamp parseDate(Object value) {
    String text = value?.toString()?.trim()
    if (!text) {
        return null
    }
    Timestamp parsed = null
    try {
        parsed = Timestamp.valueOf(text.replace('T', ' ').replace('Z', '').take(19))
    } catch (Exception ignored) {
        parsed = null
    }
    return parsed
}

private static Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private static Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}

/** 基础价优先级：本次提交值 > 已建档成本 > 最近生效产品价；仅在为 null 时回落（0 价不回落）。 */
private BigDecimal resolveBasePrice(BigDecimal provided, GenericValue existing, String productId,
                                    String currencyUomId) {
    if (provided != null) {
        return provided
    }
    BigDecimal stored = existing?.getBigDecimal('basePrice')
    if (stored != null) {
        return stored
    }
    return latestProductPrice(productId, currencyUomId)
}

/** 返回成本构成；未建档时回落到 ProductPrice 并且 landedCost = 产品价（成本组件为 0）。 */
private Map resolveProductCost(String productId, String currencyUomId) {
    GenericValue row = EntityQuery.use(delegator).from('CarpaiProductCost')
            .where('productId', productId).queryOne()
    String currency = currencyUomId ?: row?.getString('currencyUomId') ?: 'CNY'
    BigDecimal basePrice = row?.getBigDecimal('basePrice')
    if (basePrice == null) {
        basePrice = latestProductPrice(productId, currency)
    }
    if (basePrice == null) {
        throw new IllegalStateException("商品 ${productId} 缺少产品价，无法计算进货价")
    }
    BigDecimal logistics = row?.getBigDecimal('logisticsCost') ?: BigDecimal.ZERO
    BigDecimal capital = row?.getBigDecimal('capitalCost') ?: BigDecimal.ZERO
    BigDecimal labor = row?.getBigDecimal('laborCost') ?: BigDecimal.ZERO
    BigDecimal other = row?.getBigDecimal('otherCost') ?: BigDecimal.ZERO
    BigDecimal landed = scale2(basePrice.add(logistics).add(capital).add(labor).add(other))
    return [
            productId: productId,
            currencyUomId: currency,
            basePrice: scale2(basePrice),
            logisticsCost: scale2(logistics),
            capitalCost: scale2(capital),
            laborCost: scale2(labor),
            otherCost: scale2(other),
            landedCost: landed,
            costModelConfigured: row != null,
            effectiveDate: row?.getTimestamp('effectiveDate')?.toString(),
            updatedByUserLogin: row?.getString('updatedByUserLogin'),
            lastUpdated: row?.getTimestamp('lastUpdated')?.toString()
    ]
}

private BigDecimal latestProductPrice(String productId, String currencyUomId) {
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> prices = EntityQuery.use(delegator).from('ProductPrice')
            .where('productId', productId, 'currencyUomId', currencyUomId ?: 'CNY')
            .orderBy('-fromDate').queryList()
    GenericValue applicable = prices.find { GenericValue price ->
        Timestamp fromDate = price.getTimestamp('fromDate')
        Timestamp thruDate = price.getTimestamp('thruDate')
        (fromDate == null || !fromDate.after(now)) && (thruDate == null || thruDate.after(now))
    }
    return applicable?.getBigDecimal('price')
}

/** 返回阻断原因；空字符串表示例外可用。 */
private String validatePriceException(GenericValue exception, String productId, String channelType,
                                      BigDecimal unitPrice) {
    if (exception.getString('productId') != productId) {
        return '例外审批单与商品不一致'
    }
    if (exception.getString('statusId') != 'APPROVED') {
        return "例外审批单状态为 ${exception.getString('statusId')}"
    }
    String exceptionChannel = exception.getString('channelType') ?: 'ALL'
    if (exceptionChannel != 'ALL' && exceptionChannel != channelType) {
        return "例外审批单渠道 ${exceptionChannel} 与请求渠道 ${channelType} 不一致"
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    Timestamp validFrom = exception.getTimestamp('validFrom')
    Timestamp validTo = exception.getTimestamp('validTo')
    if (validFrom?.after(now)) {
        return '例外审批单尚未生效'
    }
    if (validTo != null && !validTo.after(now)) {
        return '例外审批单已过期'
    }
    BigDecimal floorPrice = exception.getBigDecimal('floorPrice')
    return (floorPrice != null && unitPrice < floorPrice) ?
            "成交价低于例外最低价 ${floorPrice.stripTrailingZeros().toPlainString()}" : ''
}

private boolean isPriceApprover(String userLoginId) {
    if (!userLoginId) {
        return false
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
            .findAll { GenericValue membership ->
                Timestamp fromDate = membership.getTimestamp('fromDate')
                Timestamp thruDate = membership.getTimestamp('thruDate')
                (fromDate == null || !fromDate.after(now)) && (thruDate == null || thruDate.after(now))
            }
    return memberships.any { GenericValue membership ->
        membership.getString('groupId') in ['CARPAI_PRC_APPROVER', 'FULLADMIN', 'SUPER']
    }
}

private Map priceExceptionDocument(GenericValue exception) {
    return [
            exceptionId: exception.getString('exceptionId'),
            productId: exception.getString('productId'),
            channelType: exception.getString('channelType'),
            floorPrice: exception.getBigDecimal('floorPrice'),
            landedCost: exception.getBigDecimal('landedCost'),
            reasonTypeId: exception.getString('reasonTypeId'),
            statusId: exception.getString('statusId'),
            requestedByUserLogin: exception.getString('requestedByUserLogin'),
            requestedDate: exception.getTimestamp('requestedDate')?.toString(),
            approvedByUserLogin: exception.getString('approvedByUserLogin'),
            approvedDate: exception.getTimestamp('approvedDate')?.toString(),
            validFrom: exception.getTimestamp('validFrom')?.toString(),
            validTo: exception.getTimestamp('validTo')?.toString(),
            note: exception.getString('note')
    ]
}

private void writePriceAudit(String eventType, String productId, String channelType, BigDecimal unitPrice,
                             BigDecimal landedCost, String exceptionId, String actor, Map detail) {
    try {
        delegator.makeValue('CarpaiPriceAudit', [
                auditId: delegator.getNextSeqId('CarpaiPriceAudit'),
                eventType: eventType,
                productId: productId,
                channelType: channelType,
                unitPrice: unitPrice == null ? null : scale2(unitPrice),
                landedCost: landedCost == null ? null : scale2(landedCost),
                exceptionId: exceptionId,
                actor: actor,
                detail: JsonOutput.toJson(detail ?: [:]),
                createdDate: UtilDateTime.nowTimestamp()
        ]).create()
    } catch (Exception e) {
        Debug.logWarning(e, 'CarpaiPricingServices: 价格审计写入失败')
    }
}
