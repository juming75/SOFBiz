package org.apache.carpai.bridge

import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * 主体-店铺-商品-仓库角色映射（D2）。
 *
 * OFBiz 是仓库映射权威；Medusa StoreProfile 只保存投影。写接口仅允许平台管理员
 * 或 CARPAI_FAC_ADMIN。解析顺序：精确商品 > 商品前缀 > 品类 > 店铺/主体 > 全局，
 * 同匹配度按 priority 降序。
 */
Map carpaiListFacilityMappings() {
    try {
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
                .orderBy('storeCode', 'productPrefix', 'facilityRole', '-priority').queryList()
        List<Map> items = rows.findAll { GenericValue row ->
            matchesFilter(row, parameters.partyId, 'partyId') &&
                    matchesFilter(row, parameters.storeId, 'storeId') &&
                    matchesFilter(row, parameters.storeCode, 'storeCode') &&
                    matchesFilter(row, parameters.productId, 'productId') &&
                    matchesFilter(row, parameters.productPrefix, 'productPrefix') &&
                    matchesFilter(row, parameters.categoryId, 'categoryId') &&
                    matchesFilter(row, parameters.facilityRole, 'facilityRole') &&
                    matchesFilter(row, parameters.facilityId, 'facilityId') &&
                    matchesFilter(row, parameters.statusId, 'statusId')
        }.collect { GenericValue row -> facilityMappingView(row) }
        return ok([items: items, count: items.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiFacilityMappingServices')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiUpsertFacilityMapping() {
    try {
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isFacilityAdmin(userLoginId)) {
            return fail(403, 40307, '当前账号无仓库映射管理权限（需 FULLADMIN 或 CARPAI_FAC_ADMIN）')
        }

        String mappingId = text(parameters.mappingId)
        String facilityRole = text(parameters.facilityRole)?.toUpperCase(Locale.ROOT)
        String facilityId = text(parameters.facilityId)
        String statusId = (text(parameters.statusId) ?: 'ACTIVE').toUpperCase(Locale.ROOT)
        String sourceType = (text(parameters.sourceType) ?: 'MANUAL').toUpperCase(Locale.ROOT)
        Integer priority = intOrNull(parameters.priority)
        Timestamp validFrom = parseDate(parameters.validFrom)
        Timestamp validTo = parseDate(parameters.validTo)

        if (!(facilityRole in allowedFacilityRoles())) {
            return fail(422, 42255, "facilityRole 非法，允许值：${allowedFacilityRoles().join('/')}")
        }
        if (!facilityId) {
            return fail(422, 42255, 'facilityId 不能为空')
        }
        if (EntityQuery.use(delegator).from('Facility').where('facilityId', facilityId).queryOne() == null) {
            return fail(404, 40412, "仓库不存在: ${facilityId}")
        }
        if (!(statusId in ['ACTIVE', 'DISABLED'])) {
            return fail(422, 42255, 'statusId 必须是 ACTIVE/DISABLED')
        }
        if (!(sourceType in ['SEED', 'MANUAL', 'IMPORT'])) {
            return fail(422, 42255, 'sourceType 必须是 SEED/MANUAL/IMPORT')
        }
        if (priority == null) {
            priority = 100
        }
        if (priority < 0 || priority > 1000000) {
            return fail(422, 42255, 'priority 必须在 0..1000000 之间')
        }
        if (validFrom && validTo && !validTo.after(validFrom)) {
            return fail(422, 42255, 'validTo 必须晚于 validFrom')
        }

        GenericValue mapping = null
        boolean isCreate = false
        if (mappingId) {
            mapping = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
                    .where('mappingId', mappingId).queryOne()
            if (mapping == null) {
                return fail(404, 40430, "仓库映射不存在: ${mappingId}")
            }
        } else {
            isCreate = true
            mappingId = delegator.getNextSeqId('CarpaiFacilityMapping')
            mapping = delegator.makeValue('CarpaiFacilityMapping', [mappingId: mappingId])
            mapping.set('createdByUserLogin', userLoginId)
            mapping.set('createdDate', UtilDateTime.nowTimestamp())
        }

        List<GenericValue> duplicates = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
                .where('facilityRole', facilityRole, 'facilityId', facilityId, 'statusId', 'ACTIVE')
                .queryList()
                .findAll { GenericValue row ->
                    row.getString('mappingId') != mappingId &&
                            sameNullable(row.getString('partyId'), text(parameters.partyId)) &&
                            sameNullable(row.getString('storeId'), text(parameters.storeId)) &&
                            sameNullable(row.getString('storeCode'), text(parameters.storeCode)) &&
                            sameNullable(row.getString('productId'), text(parameters.productId)) &&
                            sameNullable(row.getString('productPrefix'), text(parameters.productPrefix)) &&
                            sameNullable(row.getString('categoryId'), text(parameters.categoryId))
                }
        if (statusId == 'ACTIVE' && !duplicates.isEmpty()) {
            return fail(409, 40914, '同作用域、角色与仓库的 ACTIVE 映射已存在，请更新既有映射或先停用')
        }

        Timestamp now = UtilDateTime.nowTimestamp()
        Map<String, Object> fields = [
                partyId        : text(parameters.partyId),
                storeId        : text(parameters.storeId),
                storeCode      : text(parameters.storeCode),
                productId      : text(parameters.productId),
                productPrefix  : text(parameters.productPrefix)?.toUpperCase(Locale.ROOT),
                categoryId     : text(parameters.categoryId),
                facilityRole   : facilityRole,
                facilityId     : facilityId,
                priority       : priority,
                statusId       : statusId,
                validFrom      : validFrom,
                validTo        : validTo,
                sourceType     : sourceType,
                note           : text(parameters.note),
                updatedByUserLogin: userLoginId,
                updatedDate    : now
        ]
        fields.each { String key, Object value -> mapping.set(key, value) }
        if (isCreate) {
            mapping.create()
        } else {
            mapping.store()
        }
        writeMappingAudit('FM_UPSERT', userLoginId, 'success', "${statusId}:${facilityRole}:${facilityId}:${mappingId}")
        return ok(facilityMappingView(mapping), isCreate ? 201 : 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiFacilityMappingServices')
        try {
            org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
        } catch (Exception ignored) {
            Debug.logWarning(ignored, 'CarpaiFacilityMappingServices')
        }
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiResolveFacilityMapping() {
    try {
        String productId = text(parameters.productId)
        String storeId = text(parameters.storeId)
        String storeCode = text(parameters.storeCode)
        String partyId = text(parameters.partyId)
        String facilityRole = text(parameters.facilityRole)?.toUpperCase(Locale.ROOT)
        String explicitFacilityId = text(parameters.facilityId)
        Timestamp now = UtilDateTime.nowTimestamp()

        if (!(facilityRole in allowedFacilityRoles())) {
            return fail(422, 42255, "facilityRole 非法，允许值：${allowedFacilityRoles().join('/')}")
        }
        if (explicitFacilityId) {
            GenericValue facility = EntityQuery.use(delegator).from('Facility')
                    .where('facilityId', explicitFacilityId).queryOne()
            if (facility == null) {
                return fail(404, 40412, "仓库不存在: ${explicitFacilityId}")
            }
            return ok([facilityId: explicitFacilityId, facilityRole: facilityRole, source: 'EXPLICIT'])
        }

        String categoryId = null
        if (productId) {
            GenericValue product = EntityQuery.use(delegator).from('Product')
                    .where('productId', productId).queryOne()
            if (product == null) {
                return fail(404, 40401, "商品不存在: ${productId}")
            }
            categoryId = product.getString('primaryProductCategoryId')
        }

        List<GenericValue> candidates = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
                .where('facilityRole', facilityRole, 'statusId', 'ACTIVE').queryList()
                .findAll { GenericValue mapping ->
                    Timestamp validFrom = mapping.getTimestamp('validFrom')
                    Timestamp validTo = mapping.getTimestamp('validTo')
                    boolean productOk = !mapping.getString('productId') || mapping.getString('productId') == productId
                    boolean prefixOk = !mapping.getString('productPrefix') ||
                            matchesProductPrefix(productId, mapping.getString('productPrefix'))
                    boolean categoryOk = !mapping.getString('categoryId') || mapping.getString('categoryId') == categoryId
                    String mappingStoreId = mapping.getString('storeId')
                    String mappingStoreCode = mapping.getString('storeCode')
                    boolean storeIdMatch = mappingStoreId && mappingStoreId == storeId
                    boolean storeCodeMatch = mappingStoreCode && mappingStoreCode == storeCode
                    boolean storeScopeOk = (!mappingStoreId && !mappingStoreCode) || storeIdMatch || storeCodeMatch
                    boolean partyOk = !mapping.getString('partyId') || mapping.getString('partyId') == partyId
                    boolean dateOk = (!validFrom || !now.before(validFrom)) && (!validTo || !now.after(validTo))
                    productOk && prefixOk && categoryOk && storeScopeOk && partyOk && dateOk
                }

        GenericValue selected = candidates.max { GenericValue mapping ->
            int score = 0
            if (mapping.getString('productId')) score += 1000
            if (mapping.getString('productPrefix')) score += 500
            if (mapping.getString('categoryId')) score += 100
            if (mapping.getString('storeId') || mapping.getString('storeCode')) score += 50
            if (mapping.getString('partyId')) score += 20
            score += ((mapping.get('priority') as Number)?.intValue() ?: 0)
            score
        }
        if (selected == null) {
            return fail(404, 40430, "未解析到可用仓库映射: role=${facilityRole}, productId=${productId}, storeId=${storeId}, storeCode=${storeCode}")
        }
        Map view = facilityMappingView(selected)
        view.source = 'MAPPING'
        return ok(view)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiFacilityMappingServices')
        return fail(500, 50001, e.getMessage())
    }
}

Map carpaiSetFacilityMappingStatus() {
    try {
        String userLoginId = parameters.userLogin?.getString('userLoginId')
        if (!isFacilityAdmin(userLoginId)) {
            return fail(403, 40307, '当前账号无仓库映射管理权限（需 FULLADMIN 或 CARPAI_FAC_ADMIN）')
        }
        String mappingId = text(parameters.mappingId)
        String statusId = (text(parameters.statusId) ?: '').toUpperCase(Locale.ROOT)
        if (!mappingId || !(statusId in ['ACTIVE', 'DISABLED'])) {
            return fail(422, 42255, 'mappingId 与 statusId（ACTIVE/DISABLED）不能为空')
        }
        GenericValue mapping = EntityQuery.use(delegator).from('CarpaiFacilityMapping')
                .where('mappingId', mappingId).queryOne()
        if (mapping == null) {
            return fail(404, 40430, "仓库映射不存在: ${mappingId}")
        }
        mapping.set('statusId', statusId)
        mapping.set('updatedByUserLogin', userLoginId)
        mapping.set('updatedDate', UtilDateTime.nowTimestamp())
        mapping.store()
        writeMappingAudit('FM_STATUS', userLoginId, 'success', "${statusId}:${mappingId}")
        return ok(facilityMappingView(mapping))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiFacilityMappingServices')
        return fail(500, 50001, e.getMessage())
    }
}

private static List<String> allowedFacilityRoles() {
    return ['RAW', 'WIP', 'FG', 'GW', 'AS', 'BATCH', 'IN_TRANSIT', 'OVERSEAS'].asImmutable()
}

private static boolean matchesFilter(GenericValue row, Object expected, String field) {
    String value = text(expected)
    return value == null || row.getString(field) == value
}

private static boolean sameNullable(String left, String right) {
    return (left ?: null) == (right ?: null)
}

private static boolean matchesProductPrefix(String productId, String prefix) {
    if (!productId || !prefix) {
        return false
    }
    return productId == prefix || productId.startsWith(prefix + '-')
}

private boolean isFacilityAdmin(String userLoginId) {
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
        membership.getString('groupId') in ['FULLADMIN', 'SUPER', 'CARPAI_FAC_ADMIN']
    }
}

private void writeMappingAudit(String eventType, String userLoginId, String result, String reason) {
    delegator.makeValue('CarpaiAuthAudit', [
            auditId         : delegator.getNextSeqId('CarpaiAuthAudit'),
            eventType       : eventType,
            userLoginId     : userLoginId,
            roleTypeId      : 'FACTORY',
            identifierMasked: null,
            result          : result,
            reason          : reason,
            createdDate     : UtilDateTime.nowTimestamp()
    ]).create()
}

private static Map facilityMappingView(GenericValue row) {
    return [
            mappingId       : row.getString('mappingId'),
            partyId         : row.getString('partyId'),
            storeId         : row.getString('storeId'),
            storeCode       : row.getString('storeCode'),
            productId       : row.getString('productId'),
            productPrefix   : row.getString('productPrefix'),
            categoryId      : row.getString('categoryId'),
            facilityRole    : row.getString('facilityRole'),
            facilityId      : row.getString('facilityId'),
            priority        : (row.get('priority') as Number)?.intValue(),
            statusId        : row.getString('statusId'),
            validFrom       : row.getTimestamp('validFrom')?.toString(),
            validTo         : row.getTimestamp('validTo')?.toString(),
            sourceType      : row.getString('sourceType'),
            note            : row.getString('note'),
            createdByUserLogin: row.getString('createdByUserLogin'),
            createdDate     : row.getTimestamp('createdDate')?.toString(),
            updatedByUserLogin: row.getString('updatedByUserLogin'),
            updatedDate     : row.getTimestamp('updatedDate')?.toString()
    ]
}

private static Integer intOrNull(Object value) {
    if (value == null || value.toString().trim().isEmpty()) {
        return null
    }
    try {
        return Integer.valueOf(value.toString().trim())
    } catch (NumberFormatException ignored) {
        return null
    }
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
    try {
        return Timestamp.valueOf(text.replace('T', ' ').replace('Z', '').take(19))
    } catch (Exception ignored) {
        return null
    }
}

private static Map ok(Object data, int httpStatus = 200) {
    return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
}

private static Map fail(int httpStatus, int code, String message) {
    return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
}
