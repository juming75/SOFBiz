import static org.apache.carpai.bridge.SellerProfitSupport.CATEGORY_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.MARKET_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.SOURCE_TYPES
import static org.apache.carpai.bridge.SellerProfitSupport.canonicalDate
import static org.apache.carpai.bridge.SellerProfitSupport.decimalEquals
import static org.apache.carpai.bridge.SellerProfitSupport.decimalOrNull
import static org.apache.carpai.bridge.SellerProfitSupport.fail
import static org.apache.carpai.bridge.SellerProfitSupport.isEffective
import static org.apache.carpai.bridge.SellerProfitSupport.ok
import static org.apache.carpai.bridge.SellerProfitSupport.parseBool
import static org.apache.carpai.bridge.SellerProfitSupport.parseDate
import static org.apache.carpai.bridge.SellerProfitSupport.parseLimit
import static org.apache.carpai.bridge.SellerProfitSupport.sameTimestamp
import static org.apache.carpai.bridge.SellerProfitSupport.sha256Hex
import static org.apache.carpai.bridge.SellerProfitSupport.text
import static org.apache.carpai.bridge.SellerProfitSupport.upperOrNull
import static org.apache.carpai.bridge.SellerStockingSupport.ADVICE_TYPES
import static org.apache.carpai.bridge.SellerStockingSupport.DECISIONS
import static org.apache.carpai.bridge.SellerStockingSupport.INBOUND_STATUSES
import static org.apache.carpai.bridge.SellerStockingSupport.PARAM_SCOPE_TYPES
import static org.apache.carpai.bridge.SellerStockingSupport.PARAM_TYPES
import static org.apache.carpai.bridge.SellerStockingSupport.PLATFORM_CODES
import static org.apache.carpai.bridge.SellerStockingSupport.RULE_STATUSES
import static org.apache.carpai.bridge.SellerStockingSupport.WAREHOUSE_TYPES
import static org.apache.carpai.bridge.SellerStockingSupport.adviceDocument
import static org.apache.carpai.bridge.SellerStockingSupport.canonicalJson
import static org.apache.carpai.bridge.SellerStockingSupport.canonicalQty
import static org.apache.carpai.bridge.SellerStockingSupport.confirmationDocument
import static org.apache.carpai.bridge.SellerStockingSupport.formatDateOnly
import static org.apache.carpai.bridge.SellerStockingSupport.inboundDocument
import static org.apache.carpai.bridge.SellerStockingSupport.paramDocument
import static org.apache.carpai.bridge.SellerStockingSupport.paramKey
import static org.apache.carpai.bridge.SellerStockingSupport.parseDateOnly
import static org.apache.carpai.bridge.SellerStockingSupport.parseJsonMap
import static org.apache.carpai.bridge.SellerStockingSupport.ruleDocument
import static org.apache.carpai.bridge.SellerStockingSupport.scale6
import static org.apache.carpai.bridge.SellerStockingSupport.validateRuleConfig
import static org.apache.carpai.bridge.SellerStockingSupport.warehouseDocument
import static org.apache.carpai.bridge.SellerStockingSupport.writeAudit
import java.sql.Timestamp
import org.apache.carpai.bridge.SellerStockingResolver
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.transaction.TransactionUtil
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1b 海外仓备货决策服务（seller-data-decisions Task 6，S1–S13）。
 *
 * 边界：OFBiz 是成本/库存/订单权威；备货只输出可解释建议与人工确认记录，
 * 确认只写 CarpaiStockingConfirmation + CarpaiSellerDataAudit，不创建采购单/调拨单、不改库存。
 */

/** S1 GET /rest/carpai/warehouses/overseas — 查询海外仓档案。 */
Map carpaiListOverseasWarehouses() {
    try {
        String platformCode = upperOrNull(parameters.platformCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String statusId = upperOrNull(parameters.statusId)
        if (platformCode != null && !(platformCode in PLATFORM_CODES)) {
            return fail(400, 40003, "platformCode 非法: ${platformCode}")
        }
        if (marketCode != null && !(marketCode in MARKET_CODES)) {
            return fail(400, 40003, "marketCode 非法: ${marketCode}")
        }
        if (statusId != null && !(statusId in ['ACTIVE', 'INACTIVE'])) {
            return fail(400, 40003, "statusId 非法: ${statusId}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                .orderBy('warehouseCode').queryList()
        List<Map> warehouses = rows.findAll { GenericValue row ->
            (platformCode == null || row.getString('platformCode') == platformCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (statusId == null || row.getString('statusId') == statusId)
        }.take(limit).collect { GenericValue row -> warehouseDocument(row) }
        return ok([warehouses: warehouses, count: warehouses.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** S2 POST /rest/carpai/warehouses/overseas — 登记海外仓（映射 OFBiz Facility）。 */
Map carpaiCreateOverseasWarehouse() {
    try {
        String warehouseCode = upperOrNull(parameters.warehouseCode)
        String warehouseName = text(parameters.warehouseName)
        String warehouseType = upperOrNull(parameters.warehouseType)
        String platformCode = upperOrNull(parameters.platformCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String countryCode = upperOrNull(parameters.countryCode)
        String facilityId = text(parameters.facilityId)
        String sourceType = upperOrNull(parameters.sourceType)
        String sourceRef = text(parameters.sourceRef)
        if (!warehouseCode || !(warehouseCode ==~ /^[A-Z0-9][A-Z0-9_-]{1,59}$/)) {
            return fail(422, 42250, 'warehouseCode 非法（2-60 位大写字母/数字/下划线/连字符）')
        }
        if (!warehouseName) {
            return fail(422, 42250, '缺少 warehouseName')
        }
        if (!warehouseType || !(warehouseType in WAREHOUSE_TYPES)) {
            return fail(422, 42250, 'warehouseType 非法')
        }
        if (!platformCode || !(platformCode in PLATFORM_CODES)) {
            return fail(422, 42250, 'platformCode 非法')
        }
        if (!marketCode || !(marketCode in MARKET_CODES)) {
            return fail(422, 42250, 'marketCode 非法')
        }
        if (!countryCode || !(countryCode ==~ /^[A-Z]{2}$/)) {
            return fail(422, 42250, 'countryCode 必须为 2 位 ISO 大写国家码')
        }
        if (!facilityId) {
            return fail(422, 42250, '缺少 facilityId')
        }
        if (!sourceType || !(sourceType in SOURCE_TYPES)) {
            return fail(422, 42250, 'sourceType 非法')
        }
        if (sourceType != 'MANUAL' && !sourceRef) {
            return fail(422, 42250, '非 MANUAL 来源必须填写 sourceRef')
        }
        GenericValue facility = EntityQuery.use(delegator).from('Facility')
                .where('facilityId', facilityId).queryOne()
        if (facility == null) {
            return fail(422, 42250, "Facility 不存在: ${facilityId}")
        }
        GenericValue dupCode = EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                .where('warehouseCode', warehouseCode).queryOne()
        GenericValue dupFacility = EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                .where('facilityId', facilityId).queryOne()
        if (dupCode != null || dupFacility != null) {
            return fail(409, 40910, '海外仓编码或 Facility 已登记')
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiOverseasWarehouse', [
                warehouseId: delegator.getNextSeqId('CarpaiOverseasWarehouse'),
                warehouseCode: warehouseCode,
                warehouseName: warehouseName,
                warehouseType: warehouseType,
                platformCode: platformCode,
                marketCode: marketCode,
                countryCode: countryCode,
                facilityId: facilityId,
                statusId: 'ACTIVE',
                sourceType: sourceType,
                sourceRef: sourceRef,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now
        ])
        row.create()
        writeAudit(delegator, 'WAREHOUSE_CREATED', 'WAREHOUSE', row.getString('warehouseId'), actor,
                [warehouseCode: warehouseCode, facilityId: facilityId, marketCode: marketCode])
        return ok([warehouse: warehouseDocument(row)], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S3 GET /rest/carpai/stocking/params — 查询备货参数（支持 asOf 生效过滤）。 */
Map carpaiListStockingParams() {
    try {
        String paramType = upperOrNull(parameters.paramType)
        String warehouseId = text(parameters.warehouseId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String productId = text(parameters.productId)
        if (paramType != null && !(paramType in PARAM_TYPES)) {
            return fail(400, 40003, "paramType 非法: ${paramType}")
        }
        Timestamp asOf = parseDate(parameters.asOf)
        if (text(parameters.asOf) != null && asOf == null) {
            return fail(400, 40003, 'asOf 时间格式非法')
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingParam')
                .orderBy('-effectiveFrom').queryList()
        List<Map> params = rows.findAll { GenericValue row ->
            (paramType == null || row.getString('paramType') == paramType) &&
                    (warehouseId == null || row.getString('warehouseId') == warehouseId) &&
                    (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (asOf == null || isEffective(row, asOf))
        }.take(limit).collect { GenericValue row -> paramDocument(row) }
        return ok([params: params, count: params.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** S4 POST /rest/carpai/stocking/params — 新增备货参数（paramKey 幂等，同键不同体 40910）。 */
Map carpaiCreateStockingParam() {
    try {
        Map normalized = normalizeParamInput(parameters)
        if (normalized.error != null) {
            return fail(422, 42250, (String) normalized.error)
        }
        Map f = (Map) normalized.fields
        if (f.warehouseId) {
            GenericValue warehouse = EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                    .where('warehouseId', f.warehouseId).queryOne()
            if (warehouse == null) {
                return fail(422, 42250, "海外仓不存在: ${f.warehouseId}")
            }
        }
        if (f.productId) {
            GenericValue product = EntityQuery.use(delegator).from('Product')
                    .where('productId', f.productId).queryOne()
            if (product == null) {
                return fail(422, 42250, "商品不存在: ${f.productId}")
            }
        }
        String key = paramKey((String) f.paramType, (String) f.scopeType, (String) f.warehouseId,
                (String) f.categoryCode, (String) f.productId, canonicalDate((Timestamp) f.effectiveFrom))
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiStockingParam')
                .where('paramKey', key).queryOne()
        if (existing != null) {
            if (sameStockingParamPayload(existing, f)) {
                return ok([param: paramDocument(existing), replayed: true], 200)
            }
            return fail(409, 40910, "备货参数幂等键冲突: ${key}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiStockingParam', [
                paramId: delegator.getNextSeqId('CarpaiStockingParam'),
                paramKey: key,
                paramType: f.paramType,
                scopeType: f.scopeType,
                warehouseId: f.warehouseId,
                categoryCode: f.categoryCode,
                productId: f.productId,
                paramValue: f.paramValue,
                effectiveFrom: f.effectiveFrom,
                effectiveTo: f.effectiveTo,
                statusId: 'ACTIVE',
                sourceType: f.sourceType,
                sourceRef: f.sourceRef,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now,
                note: f.note
        ])
        try {
            row.create()
        } catch (Exception createEx) {
            // R2：并发同 paramKey 双创建被唯一索引拒绝时，回滚中止事务并回读获胜行，同体重放/异体 409
            GenericValue raced = SellerIdempotencySupport.rollbackAndFind(
                    delegator, 'CarpaiStockingParam', [paramKey: key], createEx)
            if (raced == null) {
                throw createEx
            }
            if (sameStockingParamPayload(raced, f)) {
                return ok([param: paramDocument(raced), replayed: true], 200)
            }
            return fail(409, 40910, "备货参数幂等键并发冲突: ${key}")
        }
        writeAudit(delegator, 'PARAM_CREATED', 'STOCKING_PARAM', row.getString('paramId'), actor,
                [paramKey: key, paramType: f.paramType, scopeType: f.scopeType, paramValue: f.paramValue])
        return ok([param: paramDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S5 GET /rest/carpai/stocking/inbounds — 查询在途登记。 */
Map carpaiListStockingInbounds() {
    try {
        String warehouseId = text(parameters.warehouseId)
        String productId = text(parameters.productId)
        String statusId = upperOrNull(parameters.statusId)
        if (statusId != null && !(statusId in INBOUND_STATUSES)) {
            return fail(400, 40003, "statusId 非法: ${statusId}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingInbound')
                .orderBy('-createdDate').queryList()
        List<Map> inbounds = rows.findAll { GenericValue row ->
            (warehouseId == null || row.getString('warehouseId') == warehouseId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (statusId == null || row.getString('statusId') == statusId)
        }.take(limit).collect { GenericValue row -> inboundDocument(row) }
        return ok([inbounds: inbounds, count: inbounds.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** S6 POST /rest/carpai/stocking/inbounds — 登记在途（requestId 幂等，同键不同体 40901）。 */
Map carpaiCreateStockingInbound() {
    try {
        String requestId = text(parameters.requestId)
        String warehouseId = text(parameters.warehouseId)
        String productId = text(parameters.productId)
        BigDecimal quantity = decimalOrNull(parameters.quantity)
        Timestamp etaDate = parseDate(parameters.etaDate)
        String sourceType = upperOrNull(parameters.sourceType)
        String sourceRef = text(parameters.sourceRef)
        if (!requestId || requestId.length() > 60) {
            return fail(422, 42250, 'requestId 必填且不超过 60 字符')
        }
        if (!warehouseId || !productId) {
            return fail(422, 42250, '缺少 warehouseId 或 productId')
        }
        if (quantity == null || quantity.signum() <= 0) {
            return fail(422, 42250, 'quantity 必须大于 0')
        }
        if (text(parameters.etaDate) != null && etaDate == null) {
            return fail(422, 42250, 'etaDate 时间格式非法')
        }
        if (!sourceType || !(sourceType in SOURCE_TYPES)) {
            return fail(422, 42250, 'sourceType 非法')
        }
        if (sourceType != 'MANUAL' && !sourceRef) {
            return fail(422, 42250, '非 MANUAL 来源必须填写 sourceRef')
        }
        GenericValue warehouse = EntityQuery.use(delegator).from('CarpaiOverseasWarehouse')
                .where('warehouseId', warehouseId).queryOne()
        if (warehouse == null) {
            return fail(422, 42250, "海外仓不存在: ${warehouseId}")
        }
        GenericValue product = EntityQuery.use(delegator).from('Product')
                .where('productId', productId).queryOne()
        if (product == null) {
            return fail(422, 42250, "商品不存在: ${productId}")
        }
        BigDecimal scaledQty = scale6(quantity)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiStockingInbound')
                .where('requestId', requestId).queryOne()
        if (existing != null) {
            boolean same = existing.getString('warehouseId') == warehouseId &&
                    existing.getString('productId') == productId &&
                    decimalEquals(existing.getBigDecimal('quantity'), scaledQty) &&
                    sameTimestamp(existing.getTimestamp('etaDate'), etaDate) &&
                    existing.getString('sourceType') == sourceType &&
                    existing.getString('sourceRef') == sourceRef
            if (same) {
                return ok([inbound: inboundDocument(existing), replayed: true], 200)
            }
            return fail(409, 40901, "在途登记幂等键冲突: ${requestId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiStockingInbound', [
                inboundId: delegator.getNextSeqId('CarpaiStockingInbound'),
                requestId: requestId,
                warehouseId: warehouseId,
                productId: productId,
                quantity: scaledQty,
                etaDate: etaDate,
                statusId: 'OPEN',
                sourceType: sourceType,
                sourceRef: sourceRef,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now
        ])
        row.create()
        writeAudit(delegator, 'INBOUND_CREATED', 'INBOUND', row.getString('inboundId'), actor,
                [requestId: requestId, warehouseId: warehouseId, productId: productId, quantity: scaledQty])
        return ok([inbound: inboundDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S7 GET /rest/carpai/stocking/rules — 查询规则版本与当前 ACTIVE 版本。 */
Map carpaiListStockingRules() {
    try {
        String statusId = upperOrNull(parameters.statusId)
        if (statusId != null && !(statusId in RULE_STATUSES)) {
            return fail(400, 40003, "statusId 非法: ${statusId}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingRule')
                .orderBy('-createdDate').queryList()
        List<GenericValue> filtered = rows.findAll { GenericValue row ->
            statusId == null || row.getString('statusId') == statusId
        }
        List<Map> rules = filtered.take(limit).collect { GenericValue row -> ruleDocument(row) }
        GenericValue active = rows.find { GenericValue row -> row.getString('statusId') == 'ACTIVE' }
        return ok([rules: rules, count: rules.size(),
                   activeRuleVersionId: active?.getString('ruleVersionId')])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** S8 POST /rest/carpai/stocking/rules — 创建规则版本（DRAFT，configHash 审计）。 */
Map carpaiCreateStockingRule() {
    try {
        String ruleVersionId = text(parameters.ruleVersionId)
        String name = text(parameters.name)
        Timestamp effectiveFrom = parseDate(parameters.effectiveFrom)
        Timestamp effectiveTo = parseDate(parameters.effectiveTo)
        if (!ruleVersionId || !(ruleVersionId ==~ /^[A-Za-z0-9._-]{1,20}$/)) {
            return fail(422, 42251, 'ruleVersionId 必填且为 1-20 位字母/数字/点/下划线/连字符')
        }
        if (!name) {
            return fail(422, 42251, '缺少 name')
        }
        if (effectiveFrom == null) {
            return fail(422, 42251, '缺少或非法 effectiveFrom')
        }
        if (text(parameters.effectiveTo) != null && effectiveTo == null) {
            return fail(422, 42251, 'effectiveTo 时间格式非法')
        }
        if (effectiveTo != null && !effectiveTo.after(effectiveFrom)) {
            return fail(422, 42251, 'effectiveTo 必须晚于 effectiveFrom')
        }
        Object rawConfig = parameters.configJson
        if (rawConfig == null || text(rawConfig) == null && !(rawConfig instanceof Map)) {
            return fail(422, 42251, '缺少 configJson')
        }
        Object parsedConfig = rawConfig instanceof Map ? rawConfig : parseJsonMap(text(rawConfig))
        String configError = validateRuleConfig(parsedConfig)
        if (configError != null) {
            return fail(422, 42251, configError)
        }
        String canonical = canonicalJson(parsedConfig)
        String configHash = sha256Hex(canonical).substring(0, 32)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiStockingRule')
                .where('ruleVersionId', ruleVersionId).queryOne()
        if (existing != null) {
            return fail(409, 40910, "规则版本已存在: ${ruleVersionId}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiStockingRule', [
                ruleVersionId: ruleVersionId,
                name: name,
                statusId: 'DRAFT',
                effectiveFrom: effectiveFrom,
                effectiveTo: effectiveTo,
                configJson: canonical,
                configHash: configHash,
                createdByUserLogin: actor,
                createdDate: now,
                note: text(parameters.note)
        ])
        row.create()
        writeAudit(delegator, 'RULE_CREATED', 'STOCKING_RULE', ruleVersionId, actor,
                [configHash: configHash, effectiveFrom: canonicalDate(effectiveFrom)])
        return ok([rule: ruleDocument(row)], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S9 POST /rest/carpai/stocking/rules/{ruleVersionId}/activate — 激活规则并自动 RETIRED 旧版本。 */
Map carpaiActivateStockingRule() {
    try {
        String ruleVersionId = text(parameters.ruleVersionId)
        if (!ruleVersionId) {
            return fail(400, 40003, '缺少 ruleVersionId')
        }
        GenericValue rule = EntityQuery.use(delegator).from('CarpaiStockingRule')
                .where('ruleVersionId', ruleVersionId).queryOne()
        if (rule == null) {
            return fail(404, 40427, "规则版本不存在: ${ruleVersionId}")
        }
        String status = rule.getString('statusId')
        if (status == 'ACTIVE' || !(status in ['DRAFT', 'RETIRED'])) {
            return fail(409, 40911, "规则版本状态不允许激活: ${status}")
        }
        String actor = currentActor()
        Timestamp now = UtilDateTime.nowTimestamp()
        List<GenericValue> activeRules = EntityQuery.use(delegator).from('CarpaiStockingRule')
                .where('statusId', 'ACTIVE').queryList()
        String retiredId = null
        for (GenericValue active : activeRules) {
            if (active.getString('ruleVersionId') == ruleVersionId) {
                continue
            }
            active.set('statusId', 'RETIRED')
            active.store()
            retiredId = active.getString('ruleVersionId')
            writeAudit(delegator, 'RULE_RETIRED', 'STOCKING_RULE', retiredId, actor,
                    [replacedBy: ruleVersionId])
        }
        rule.set('statusId', 'ACTIVE')
        rule.set('activatedBy', actor)
        rule.set('activatedDate', now)
        rule.store()
        writeAudit(delegator, 'RULE_ACTIVATED', 'STOCKING_RULE', ruleVersionId, actor,
                [retiredRuleVersionId: retiredId])
        return ok([ruleVersionId: ruleVersionId, statusId: 'ACTIVE', retiredRuleVersionId: retiredId])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S10 POST /rest/carpai/stocking/advice/compute — 计算备货建议（同日同信号幂等，保留历史）。 */
Map carpaiComputeStockingAdvice() {
    try {
        List<String> warehouseIds = resolveListParameter(parameters.warehouseIds, parameters.warehouseId)
        if (warehouseIds.isEmpty()) {
            return fail(400, 40003, '缺少 warehouseId 或 warehouseIds')
        }
        if (warehouseIds.size() > 20) {
            return fail(422, 42251, 'warehouseIds 最多 20 个')
        }
        List<String> productIds = resolveListParameter(parameters.productIds, parameters.productId)
        List<String> categoryCodes = resolveListParameter(parameters.categoryCodes, parameters.categoryCode)*.toUpperCase()
        if (productIds.size() > 200) {
            return fail(422, 42251, 'productIds 最多 200 个')
        }
        for (String categoryCode : categoryCodes) {
            if (!(categoryCode in CATEGORY_CODES)) {
                return fail(422, 42251, "categoryCode 非法: ${categoryCode}")
            }
        }
        Timestamp asOfDateStart = parseDateOnly(parameters.asOfDate)
        if (text(parameters.asOfDate) == null) {
            asOfDateStart = parseDateOnly(formatDateOnly(UtilDateTime.nowTimestamp()))
        }
        if (asOfDateStart == null) {
            return fail(422, 42251, 'asOfDate 格式非法（YYYY-MM-DD）')
        }
        String ruleVersionId = text(parameters.ruleVersionId)
        GenericValue rule
        if (ruleVersionId != null) {
            rule = EntityQuery.use(delegator).from('CarpaiStockingRule')
                    .where('ruleVersionId', ruleVersionId).queryOne()
            if (rule == null || rule.getString('statusId') != 'ACTIVE') {
                return fail(422, 42251, "规则版本不存在或未激活: ${ruleVersionId}")
            }
        } else {
            rule = EntityQuery.use(delegator).from('CarpaiStockingRule')
                    .where('statusId', 'ACTIVE').queryOne()
            if (rule == null) {
                return fail(422, 42251, '无已激活备货规则')
            }
        }
        SellerStockingResolver resolver = new SellerStockingResolver(delegator)
        List<GenericValue> warehouses = []
        for (String warehouseId : warehouseIds) {
            GenericValue warehouse = resolver.findWarehouse(warehouseId)
            if (warehouse == null) {
                return fail(404, 40424, "海外仓不存在: ${warehouseId}")
            }
            warehouses.add(warehouse)
        }
        Map scope = resolver.resolveProductScope(productIds, categoryCodes)
        if (scope.error != null) {
            return fail(422, 42251, (String) scope.error)
        }
        List<Map> products = (List<Map>) scope.products
        String actor = currentActor()
        String batchId = 'SB' + UtilDateTime.nowTimestamp().time
        List<Map> adviceList = []
        Map<String, Integer> counts = [STOCK: 0, DO_NOT_STOCK: 0, TRIAL: 0, INSUFFICIENT_DATA: 0]
        int replayedCount = 0
        warehouses.each { GenericValue warehouse ->
            products.each { Map productInfo ->
                Map computed = resolver.computeAndPersistAdvice(warehouse, productInfo, rule, asOfDateStart,
                        batchId, actor)
                Map advice = (Map) computed.advice
                adviceList.add(advice)
                String adviceType = (String) advice.adviceType
                counts[adviceType] = ((Integer) counts[adviceType]) + 1
                if ((boolean) computed.replayed) {
                    replayedCount++
                }
            }
        }
        return ok([batchId: batchId, ruleVersionId: rule.getString('ruleVersionId'),
                   asOfDate: formatDateOnly(asOfDateStart), advice: adviceList, counts: counts,
                   replayedCount: replayedCount])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S11 GET /rest/carpai/stocking/advice — 查询备货建议（默认每仓×商品最新，含确认记录）。 */
Map carpaiQueryStockingAdvice() {
    try {
        String warehouseId = text(parameters.warehouseId)
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String adviceType = upperOrNull(parameters.adviceType)
        String batchId = text(parameters.batchId)
        String asOfDate = text(parameters.asOfDate)
        if (adviceType != null && !(adviceType in ADVICE_TYPES)) {
            return fail(422, 42251, "adviceType 非法: ${adviceType}")
        }
        if (asOfDate != null && parseDateOnly(asOfDate) == null) {
            return fail(422, 42251, 'asOfDate 格式非法（YYYY-MM-DD）')
        }
        boolean latestOnly = text(parameters.latestOnly) == null ? true : parseBool(parameters.latestOnly)
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingAdvice')
                .orderBy('-createdDate').queryList()
        List<GenericValue> filtered = rows.findAll { GenericValue row ->
            (warehouseId == null || row.getString('warehouseId') == warehouseId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (adviceType == null || row.getString('adviceType') == adviceType) &&
                    (batchId == null || row.getString('batchId') == batchId) &&
                    (asOfDate == null || row.getString('asOfDate') == asOfDate)
        }
        List<GenericValue> selected = []
        if (latestOnly) {
            Set<String> seen = new LinkedHashSet<>()
            for (GenericValue row : filtered) {
                String key = row.getString('warehouseId') + '|' + row.getString('productId')
                if (seen.add(key)) {
                    selected.add(row)
                }
            }
        } else {
            selected.addAll(filtered)
        }
        List<Map> advice = selected.take(limit).collect { GenericValue row ->
            Map document = adviceDocument(row)
            GenericValue confirmation = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                    .where('adviceId', row.getString('adviceId')).queryOne()
            document.put('confirmation', confirmation == null ? null : confirmationDocument(confirmation))
            return document
        }
        return ok([advice: advice, count: advice.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** S12 POST /rest/carpai/stocking/advice/{adviceId}/confirm — 人工确认（只写决策表+审计）。 */
Map carpaiConfirmStockingAdvice() {
    try {
        String adviceId = text(parameters.adviceId)
        if (!adviceId) {
            return fail(400, 40003, '缺少 adviceId')
        }
        GenericValue advice = EntityQuery.use(delegator).from('CarpaiStockingAdvice')
                .where('adviceId', adviceId).queryOne()
        if (advice == null) {
            return fail(404, 40426, "备货建议不存在: ${adviceId}")
        }
        String decision = upperOrNull(parameters.decision)
        if (!decision || !(decision in DECISIONS)) {
            return fail(422, 42252, 'decision 非法')
        }
        BigDecimal providedMin = decimalOrNull(parameters.confirmedQtyMin)
        BigDecimal providedMax = decimalOrNull(parameters.confirmedQtyMax)
        if (text(parameters.confirmedQtyMin) != null && providedMin == null) {
            return fail(422, 42252, 'confirmedQtyMin 非法')
        }
        if (text(parameters.confirmedQtyMax) != null && providedMax == null) {
            return fail(422, 42252, 'confirmedQtyMax 非法')
        }
        BigDecimal finalMin = null
        BigDecimal finalMax = null
        if (decision == 'ADOPTED') {
            boolean anyProvided = providedMin != null || providedMax != null
            if (anyProvided) {
                if (providedMin == null || providedMax == null) {
                    return fail(422, 42252, 'ADOPTED 提供数量时必须同时提供上下限')
                }
                finalMin = providedMin
                finalMax = providedMax
            } else {
                finalMin = advice.getBigDecimal('qtyMin')
                finalMax = advice.getBigDecimal('qtyMax')
            }
        } else if (decision == 'ADJUSTED') {
            if (providedMin == null || providedMax == null) {
                return fail(422, 42252, 'ADJUSTED 必须提供 confirmedQtyMin 与 confirmedQtyMax')
            }
            finalMin = providedMin
            finalMax = providedMax
        }
        if (finalMin != null && finalMin.signum() < 0 || finalMax != null && finalMax.signum() < 0) {
            return fail(422, 42252, '确认数量不能为负')
        }
        if (finalMin != null && finalMax != null && finalMin > finalMax) {
            return fail(422, 42252, 'confirmedQtyMin 不能大于 confirmedQtyMax')
        }
        finalMin = scale6(finalMin)
        finalMax = scale6(finalMax)
        String actor = currentActor()
        String key = 'SC' + sha256Hex([adviceId, decision, canonicalQty(finalMin), canonicalQty(finalMax), actor]
                .join('|')).substring(0, 17)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                .where('adviceId', adviceId).queryOne()
        if (existing != null) {
            if (existing.getString('idempotencyKey') == key) {
                return ok([confirmation: confirmationDocument(existing), replayed: true], 200)
            }
            return fail(409, 40911, '备货建议已确认，决策或数量冲突')
        }
        GenericValue sameKey = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                .where('idempotencyKey', key).queryOne()
        if (sameKey != null) {
            return ok([confirmation: confirmationDocument(sameKey), replayed: true], 200)
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        GenericValue row = delegator.makeValue('CarpaiStockingConfirmation', [
                confirmationId: delegator.getNextSeqId('CarpaiStockingConfirmation'),
                adviceId: adviceId,
                decision: decision,
                confirmedQtyMin: finalMin,
                confirmedQtyMax: finalMax,
                confirmedBy: actor,
                confirmedAt: now,
                idempotencyKey: key,
                note: text(parameters.note)
        ])
        try {
            row.create()
        } catch (Exception createEx) {
            // R2：adviceId 唯一与 idempotencyKey 唯一两个索引都可能在并发确认时拒绝；回滚中止事务后分类回读
            if (!SellerIdempotencySupport.isUniqueViolation(createEx)) {
                throw createEx
            }
            try {
                TransactionUtil.rollback()
            } catch (Exception ignored) {
                // 外层 catch 会再次 rollbackQuietly，这里仅结束被 PG 中止的事务
            }
            GenericValue racedAdvice = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                    .where('adviceId', adviceId).queryOne()
            if (racedAdvice != null) {
                if (racedAdvice.getString('idempotencyKey') == key) {
                    return ok([confirmation: confirmationDocument(racedAdvice), replayed: true], 200)
                }
                return fail(409, 40911, '备货建议已确认，决策或数量并发冲突')
            }
            GenericValue racedKey = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                    .where('idempotencyKey', key).queryOne()
            if (racedKey != null) {
                return ok([confirmation: confirmationDocument(racedKey), replayed: true], 200)
            }
            throw createEx
        }
        writeAudit(delegator, 'ADVICE_CONFIRMED', 'ADVICE', adviceId, actor,
                [confirmationId: row.getString('confirmationId'), decision: decision,
                 confirmedQtyMin: finalMin, confirmedQtyMax: finalMax])
        return ok([confirmation: confirmationDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** S13 GET /rest/carpai/stocking/advice/{adviceId}/confirmations — 查询确认记录。 */
Map carpaiListStockingConfirmations() {
    try {
        String adviceId = text(parameters.adviceId)
        if (!adviceId) {
            return fail(400, 40003, '缺少 adviceId')
        }
        GenericValue advice = EntityQuery.use(delegator).from('CarpaiStockingAdvice')
                .where('adviceId', adviceId).queryOne()
        if (advice == null) {
            return fail(404, 40426, "备货建议不存在: ${adviceId}")
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiStockingConfirmation')
                .where('adviceId', adviceId).orderBy('confirmedAt').queryList()
        List<Map> confirmations = rows.collect { GenericValue row -> confirmationDocument(row) }
        return ok([confirmations: confirmations, count: confirmations.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiStockingServices')
        return fail(500, 50001, e.getMessage())
    }
}

// ==================== 私有辅助 ====================

private Map normalizeParamInput(Map params) {
    String paramType = upperOrNull(params.paramType)
    String scopeType = upperOrNull(params.scopeType)
    String warehouseId = text(params.warehouseId)
    String categoryCode = upperOrNull(params.categoryCode)
    String productId = text(params.productId)
    if (!paramType || !(paramType in PARAM_TYPES)) {
        return [error: "paramType 非法: ${paramType}", fields: null]
    }
    if (!scopeType || !(scopeType in PARAM_SCOPE_TYPES)) {
        return [error: "scopeType 非法: ${scopeType}", fields: null]
    }
    boolean needsWarehouse = scopeType.startsWith('WAREHOUSE')
    boolean needsCategory = scopeType == 'WAREHOUSE_CATEGORY' || scopeType == 'CATEGORY'
    boolean needsProduct = scopeType == 'WAREHOUSE_PRODUCT'
    if (needsWarehouse && !warehouseId) {
        return [error: "scopeType=${scopeType} 必须提供 warehouseId", fields: null]
    }
    if (!needsWarehouse && warehouseId) {
        return [error: "scopeType=${scopeType} 不允许提供 warehouseId", fields: null]
    }
    if (needsCategory && !categoryCode) {
        return [error: "scopeType=${scopeType} 必须提供 categoryCode", fields: null]
    }
    if (!needsCategory && categoryCode) {
        return [error: "scopeType=${scopeType} 不允许提供 categoryCode", fields: null]
    }
    if (needsProduct && !productId) {
        return [error: "scopeType=${scopeType} 必须提供 productId", fields: null]
    }
    if (!needsProduct && productId) {
        return [error: "scopeType=${scopeType} 不允许提供 productId", fields: null]
    }
    if (categoryCode && !(categoryCode in CATEGORY_CODES)) {
        return [error: "categoryCode 非法: ${categoryCode}", fields: null]
    }
    BigDecimal value = decimalOrNull(params.paramValue)
    if (value == null || value.signum() < 0) {
        return [error: 'paramValue 必须为非负数值', fields: null]
    }
    if (paramType == 'MOQ' && value.signum() <= 0) {
        return [error: 'MOQ 必须大于 0', fields: null]
    }
    if (paramType == 'CAPITAL_COST_RATE' && value > BigDecimal.ONE) {
        return [error: 'CAPITAL_COST_RATE 必须在 [0,1] 区间', fields: null]
    }
    Timestamp effectiveFrom = parseDate(params.effectiveFrom)
    Timestamp effectiveTo = parseDate(params.effectiveTo)
    if (effectiveFrom == null) {
        return [error: '缺少或非法 effectiveFrom', fields: null]
    }
    if (text(params.effectiveTo) != null && effectiveTo == null) {
        return [error: 'effectiveTo 时间格式非法', fields: null]
    }
    if (effectiveTo != null && !effectiveTo.after(effectiveFrom)) {
        return [error: 'effectiveTo 必须晚于 effectiveFrom', fields: null]
    }
    String sourceType = upperOrNull(params.sourceType)
    String sourceRef = text(params.sourceRef)
    if (!sourceType || !(sourceType in SOURCE_TYPES)) {
        return [error: 'sourceType 非法', fields: null]
    }
    return (sourceType != 'MANUAL' && !sourceRef) ?
            [error: '非 MANUAL 来源必须填写 sourceRef', fields: null] :
            [error: null, fields: [
                    paramType: paramType,
                    scopeType: scopeType,
                    warehouseId: warehouseId,
                    categoryCode: categoryCode,
                    productId: productId,
                    paramValue: scale6(value),
                    effectiveFrom: effectiveFrom,
                    effectiveTo: effectiveTo,
                    sourceType: sourceType,
                    sourceRef: sourceRef,
                    note: text(params.note)
            ]]
}

private List<String> resolveListParameter(Object raw, Object single) {
    Set<String> values = new LinkedHashSet<>()
    if (raw instanceof List) {
        raw.each { Object value ->
            if (text(value)) {
                values.add(text(value))
            }
        }
    } else if (raw != null) {
        raw.toString().split(',').each { String value ->
            if (text(value)) {
                values.add(text(value))
            }
        }
    }
    String one = text(single)
    if (one) {
        values.add(one)
    }
    return values.asList()
}

private String currentActor() {
    return parameters.userLogin?.getString('userLoginId') ?: 'system'
}

private void rollbackQuietly() {
    try {
        TransactionUtil.rollback()
    } catch (Exception ignored) {
        Debug.logWarning(ignored, 'CarpaiStockingServices: rollback 失败')
    }
}

/**
 * 备货参数创建的同体比较（R2）：预检查与唯一冲突回读共用同一口径，
 * 同体重放 200，异体 409/40910。f 为 validateStockingParamInput 归一化 Map。
 */
private boolean sameStockingParamPayload(GenericValue existing, Map f) {
    if (existing == null || f == null) {
        return false
    }
    return existing.getString('paramType') == f.paramType &&
            existing.getString('scopeType') == f.scopeType &&
            existing.getString('warehouseId') == f.warehouseId &&
            existing.getString('categoryCode') == f.categoryCode &&
            existing.getString('productId') == f.productId &&
            decimalEquals(existing.getBigDecimal('paramValue'), (BigDecimal) f.paramValue) &&
            sameTimestamp(existing.getTimestamp('effectiveTo'), (Timestamp) f.effectiveTo) &&
            existing.getString('sourceType') == f.sourceType &&
            existing.getString('sourceRef') == f.sourceRef
}
