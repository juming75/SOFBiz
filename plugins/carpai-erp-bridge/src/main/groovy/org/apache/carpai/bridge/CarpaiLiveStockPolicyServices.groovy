package org.apache.carpai.bridge

import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * 直播商品 ATP 软配额策略（D4）。策略是扩展表，不改变 CarpaiLiveProduct 主实体。
 * 软配额仅用于直播加车/结算前提示与预校验；强一致扣减仍在订单事务。
 */
Map carpaiLiveUpsertStockPolicy() {
    try {
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isLiveStockAdmin(userLoginId)) {
            return fail(403, 40310, '当前账号无直播库存策略管理权限')
        }
        String liveProductId = text(parameters.liveProductId)
        if (!liveProductId) {
            return fail(422, 42258, 'liveProductId 不能为空')
        }
        GenericValue liveProduct = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                .where('liveProductId', liveProductId).queryOne()
        if (liveProduct == null) {
            return fail(404, 40405, "小黄车商品不存在: ${liveProductId}")
        }
        String sourceType = (text(parameters.stockSourceTypeId) ?: 'INDEPENDENT').toUpperCase(Locale.ROOT)
        if (!(sourceType in ['INDEPENDENT', 'FACILITY_ATP'])) {
            return fail(422, 42258, 'stockSourceTypeId 必须是 INDEPENDENT/FACILITY_ATP')
        }
        String facilityId = text(parameters.facilityId)
        if (sourceType == 'FACILITY_ATP' && facilityId) {
            if (EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne() == null) {
                return fail(404, 40412, "仓库不存在: ${facilityId}")
            }
        }
        Long safetyStock = longOrNull(parameters.safetyStock) ?: 0L
        if (safetyStock < 0) {
            return fail(422, 42258, 'safetyStock 不能为负数')
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue policy = EntityQuery.use(delegator).from('CarpaiLiveStockPolicy')
                .where('liveProductId', liveProductId).queryOne()
        boolean created = policy == null
        if (created) {
            policy = delegator.makeValue('CarpaiLiveStockPolicy', [liveProductId: liveProductId, createdDate: now])
        }
        policy.set('liveSessionId', liveProduct.getString('liveSessionId'))
        policy.set('productId', liveProduct.getString('productId'))
        policy.set('stockSourceTypeId', sourceType)
        policy.set('facilityId', facilityId)
        policy.set('safetyStock', safetyStock)
        policy.set('activeFlag', parameters.activeFlag == null ? 'Y' : (parameters.activeFlag.toString().equalsIgnoreCase('N') ? 'N' : 'Y'))
        policy.set('note', text(parameters.note))
        policy.set('updatedByUserLogin', userLoginId)
        policy.set('updatedDate', now)
        if (created) {
            policy.create()
        } else {
            policy.store()
        }
        return ok(policyView(policy), created ? 201 : 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveStockPolicyServices')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiLiveGetStockPolicy() {
    try {
        String liveProductId = text(parameters.liveProductId)
        if (!liveProductId) {
            return fail(422, 42258, 'liveProductId 不能为空')
        }
        GenericValue policy = EntityQuery.use(delegator).from('CarpaiLiveStockPolicy')
                .where('liveProductId', liveProductId).queryOne()
        if (policy == null) {
            GenericValue liveProduct = EntityQuery.use(delegator).from('CarpaiLiveProduct')
                    .where('liveProductId', liveProductId).queryOne()
            if (liveProduct == null) {
                return fail(404, 40405, "小黄车商品不存在: ${liveProductId}")
            }
            return ok([
                    liveProductId    : liveProductId,
                    liveSessionId    : liveProduct.getString('liveSessionId'),
                    productId        : liveProduct.getString('productId'),
                    stockSourceTypeId: 'INDEPENDENT',
                    activeFlag       : 'Y',
                    defaulted        : true
            ])
        }
        return ok(policyView(policy))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiLiveStockPolicyServices')
        return fail(500, 50001, e.getMessage())
    }
}

private boolean isLiveStockAdmin(String userLoginId) {
    if (!userLoginId) {
        return false
    }
    Timestamp now = UtilDateTime.nowTimestamp()
    List<GenericValue> memberships = EntityQuery.use(delegator).from('UserLoginSecurityGroup')
            .where('userLoginId', userLoginId).queryList()
            .findAll { GenericValue membership ->
                Timestamp fromDate = membership.getTimestamp('fromDate')
                Timestamp thruDate = membership.getTimestamp('thruDate')
                (fromDate == null || !fromDate.after(now)) && (thruDate == null || !thruDate.after(now))
            }
    return memberships.any { GenericValue membership ->
        membership.getString('groupId') in ['FULLADMIN', 'SUPER', 'CARPAI_LIVE_ADMIN', 'CARPAI_FAC_ADMIN']
    }
}

private static Map policyView(GenericValue row) {
    return [
            liveProductId    : row.getString('liveProductId'),
            liveSessionId    : row.getString('liveSessionId'),
            productId        : row.getString('productId'),
            stockSourceTypeId: row.getString('stockSourceTypeId'),
            facilityId       : row.getString('facilityId'),
            safetyStock      : row.getLong('safetyStock'),
            activeFlag       : row.getString('activeFlag'),
            note             : row.getString('note'),
            updatedByUserLogin: row.getString('updatedByUserLogin'),
            createdDate      : row.getTimestamp('createdDate')?.toString(),
            updatedDate      : row.getTimestamp('updatedDate')?.toString(),
            hardDeductionAuthority: 'OFBIZ_ORDER_TRANSACTION'
    ]
}

private static Long longOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    try {
        return Long.valueOf(value.toString().trim())
    } catch (NumberFormatException ignored) {
        return null
    }
}

private static String text(Object value) {
    String text = value?.toString()?.trim()
    return text ?: null
}

private static Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private static Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}
