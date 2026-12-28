import static org.apache.carpai.bridge.SellerComplianceSupport.EVIDENCE_STATUSES
import static org.apache.carpai.bridge.SellerComplianceSupport.GATE_RESULTS
import static org.apache.carpai.bridge.SellerComplianceSupport.REVIEW_DECISIONS
import static org.apache.carpai.bridge.SellerComplianceSupport.RULE_STATUSES
import static org.apache.carpai.bridge.SellerComplianceSupport.RULE_TYPES
import static org.apache.carpai.bridge.SellerComplianceSupport.evidenceDocument
import static org.apache.carpai.bridge.SellerComplianceSupport.evidenceKey
import static org.apache.carpai.bridge.SellerComplianceSupport.gateCheckDocument
import static org.apache.carpai.bridge.SellerComplianceSupport.gateCheckKey
import static org.apache.carpai.bridge.SellerComplianceSupport.hasSourceTrace
import static org.apache.carpai.bridge.SellerComplianceSupport.parseJsonMap
import static org.apache.carpai.bridge.SellerComplianceSupport.parseRequiredEvidence
import static org.apache.carpai.bridge.SellerComplianceSupport.ruleDocument
import static org.apache.carpai.bridge.SellerComplianceSupport.ruleKey
import static org.apache.carpai.bridge.SellerComplianceSupport.sameRulePayload
import static org.apache.carpai.bridge.SellerComplianceSupport.validateRuleInput
import static org.apache.carpai.bridge.SellerComplianceSupport.writeAudit
import static org.apache.carpai.bridge.SellerProfitSupport.CATEGORY_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.MARKET_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.fail
import static org.apache.carpai.bridge.SellerProfitSupport.ok
import static org.apache.carpai.bridge.SellerProfitSupport.parseDate
import static org.apache.carpai.bridge.SellerProfitSupport.parseLimit
import static org.apache.carpai.bridge.SellerProfitSupport.text
import static org.apache.carpai.bridge.SellerProfitSupport.upperOrNull
import groovy.json.JsonOutput
import java.sql.Timestamp
import org.apache.carpai.bridge.SellerComplianceResolver
import org.apache.carpai.bridge.SellerProfitResolver
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1c 合规知识库服务（seller-data-decisions Task 7/8，C1–C11）。
 *
 * 边界：规则来自公开资料，平台只提供 DRAFT/PENDING_REVIEW 候选；仅商家财务复核 VERIFIED 后
 * 参与强制门禁与成本承诺；门禁检查只写检查记录与审计，不修改 Listing/订单/库存。
 */

/** C1 GET /rest/carpai/compliance/rules — 查询合规规则。 */
Map carpaiListComplianceRules() {
    try {
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String ruleTypeId = upperOrNull(parameters.ruleTypeId)
        String statusId = upperOrNull(parameters.statusId)
        String ruleCode = upperOrNull(parameters.ruleCode)
        if (categoryCode != null && !(categoryCode in CATEGORY_CODES)) {
            return fail(400, 40003, "categoryCode 非法: ${categoryCode}")
        }
        if (marketCode != null && !(marketCode in MARKET_CODES)) {
            return fail(400, 40003, "marketCode 非法: ${marketCode}")
        }
        if (ruleTypeId != null && !(ruleTypeId in RULE_TYPES)) {
            return fail(400, 40003, "ruleTypeId 非法: ${ruleTypeId}")
        }
        if (statusId != null && !(statusId in RULE_STATUSES)) {
            return fail(400, 40003, "statusId 非法: ${statusId}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .orderBy('categoryCode', 'marketCode', 'ruleCode', '-effectiveFrom').queryList()
        List<Map> rules = rows.findAll { GenericValue row ->
            (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (ruleTypeId == null || row.getString('ruleTypeId') == ruleTypeId) &&
                    (statusId == null || row.getString('statusId') == statusId) &&
                    (ruleCode == null || row.getString('ruleCode') == ruleCode)
        }.take(limit).collect { GenericValue row -> ruleDocument(row) }
        return ok([rules: rules, count: rules.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** C2 GET /rest/carpai/compliance/rules/{ruleId} — 查询规则详情与同编码全部版本。 */
Map carpaiGetComplianceRule() {
    try {
        String ruleId = text(parameters.ruleId)
        if (!ruleId) {
            return fail(400, 40003, '缺少 ruleId')
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleId', ruleId).queryOne()
        if (row == null) {
            return fail(404, 40428, "合规规则不存在: ${ruleId}")
        }
        List<GenericValue> versions = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleCode', row.getString('ruleCode')).orderBy('-effectiveFrom').queryList()
        List<Map> versionDocs = versions.collect { GenericValue item -> ruleDocument(item) }
        return ok([rule: ruleDocument(row), versions: versionDocs, versionCount: versionDocs.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** C3 POST /rest/carpai/compliance/rules — 录入候选规则（DRAFT，ruleKey 幂等）。 */
Map carpaiCreateComplianceRule() {
    try {
        Map validated = validateRuleInput(parameters)
        if (validated.error != null) {
            return fail(422, 42253, (String) validated.error)
        }
        Map f = (Map) validated.fields
        if (f.supersedesRuleId) {
            GenericValue oldRule = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                    .where('ruleId', f.supersedesRuleId).queryOne()
            if (oldRule == null) {
                return fail(422, 42253, "supersedesRuleId 不存在: ${f.supersedesRuleId}")
            }
            boolean sameFamily = oldRule.getString('ruleCode') == f.ruleCode &&
                    oldRule.getString('categoryCode') == f.categoryCode &&
                    oldRule.getString('marketCode') == f.marketCode &&
                    oldRule.getString('ruleTypeId') == f.ruleTypeId
            if (!sameFamily) {
                return fail(422, 42253, 'supersedesRuleId 必须为同 ruleCode/品类/市场/规则类型的旧版本')
            }
            if (oldRule.getString('version') == f.version) {
                return fail(422, 42253, '新版本号不能与旧版本相同')
            }
        }
        String key = ruleKey((String) f.categoryCode, (String) f.marketCode, (String) f.ruleTypeId,
                (String) f.ruleCode, (String) f.version)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleKey', key).queryOne()
        if (existing != null) {
            if (sameRulePayload(existing, f)) {
                return ok([rule: ruleDocument(existing), replayed: true], 200)
            }
            return fail(409, 40910, "合规规则幂等键冲突: ${key}")
        }
        GenericValue dupVersion = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleCode', f.ruleCode, 'version', f.version).queryOne()
        if (dupVersion != null) {
            return fail(409, 40912, "规则编码与版本已存在: ${f.ruleCode}@${f.version}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiComplianceRule', [
                ruleId: delegator.getNextSeqId('CarpaiComplianceRule'),
                ruleKey: key,
                ruleCode: f.ruleCode,
                version: f.version,
                categoryCode: f.categoryCode,
                marketCode: f.marketCode,
                ruleTypeId: f.ruleTypeId,
                title: f.title,
                requirement: f.requirement,
                requiredEvidence: f.requiredEvidence,
                mandatoryFlag: f.mandatoryFlag,
                estimatedCost: f.estimatedCost,
                costCurrencyUomId: f.costCurrencyUomId,
                costNote: f.costNote,
                effectiveFrom: f.effectiveFrom,
                effectiveTo: f.effectiveTo,
                sourceUrl: f.sourceUrl,
                sourceExcerpt: f.sourceExcerpt,
                sourceRetrievedDate: f.sourceRetrievedDate,
                statusId: 'DRAFT',
                supersedesRuleId: f.supersedesRuleId,
                createdByUserLogin: actor,
                createdDate: now,
                lastUpdated: now,
                note: f.note
        ])
        try {
            row.create()
        } catch (Exception createEx) {
            // R2：并发双创建被 ruleKey/ruleCode+version 唯一索引拒绝时，回滚中止事务并回读获胜行
            GenericValue raced = SellerIdempotencySupport.rollbackAndFind(
                    delegator, 'CarpaiComplianceRule', [ruleKey: key], createEx)
            if (raced != null) {
                if (sameRulePayload(raced, f)) {
                    return ok([rule: ruleDocument(raced), replayed: true], 200)
                }
                return fail(409, 40910, "合规规则幂等键并发冲突: ${key}")
            }
            if (SellerIdempotencySupport.isUniqueViolation(createEx)) {
                GenericValue racedVersion = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                        .where('ruleCode', f.ruleCode, 'version', f.version).queryOne()
                if (racedVersion != null) {
                    return fail(409, 40912, "规则编码与版本并发冲突: ${f.ruleCode}@${f.version}")
                }
            }
            throw createEx
        }
        writeAudit(delegator, 'RULE_CREATED', 'COMPLIANCE_RULE', row.getString('ruleId'), actor,
                [ruleCode: f.ruleCode, version: f.version, categoryCode: f.categoryCode,
                 marketCode: f.marketCode, ruleTypeId: f.ruleTypeId, sourceUrl: f.sourceUrl])
        return ok([rule: ruleDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C4 POST /rest/carpai/compliance/rules/{ruleId}/submit-review — 提交商家财务复核。 */
Map carpaiSubmitComplianceRule() {
    try {
        String ruleId = text(parameters.ruleId)
        if (!ruleId) {
            return fail(400, 40003, '缺少 ruleId')
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleId', ruleId).queryOne()
        if (row == null) {
            return fail(404, 40428, "合规规则不存在: ${ruleId}")
        }
        String statusId = row.getString('statusId')
        if (statusId == 'PENDING_REVIEW') {
            return ok([rule: ruleDocument(row), replayed: true], 200)
        }
        if (statusId != 'DRAFT') {
            return fail(409, 40912, "当前状态 ${statusId} 不允许提交复核")
        }
        if (!hasSourceTrace(row)) {
            return fail(422, 42253, '缺少来源链接/摘录/检索日期，不能提交复核')
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        row.put('statusId', 'PENDING_REVIEW')
        row.put('lastUpdated', now)
        row.store()
        writeAudit(delegator, 'RULE_SUBMITTED', 'COMPLIANCE_RULE', ruleId, actor,
                [ruleCode: row.getString('ruleCode'), version: row.getString('version')])
        return ok([rule: ruleDocument(row), replayed: false], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C5 POST /rest/carpai/compliance/rules/{ruleId}/review — 商家财务复核（VERIFY/REJECT）。 */
Map carpaiReviewComplianceRule() {
    try {
        String ruleId = text(parameters.ruleId)
        String decision = upperOrNull(parameters.decision)
        String reviewer = text(parameters.reviewer)
        String note = text(parameters.note)
        if (!ruleId) {
            return fail(400, 40003, '缺少 ruleId')
        }
        if (!decision || !(decision in REVIEW_DECISIONS)) {
            return fail(422, 42253, 'decision 必须为 VERIFY 或 REJECT')
        }
        if (!reviewer) {
            return fail(422, 42253, '缺少 reviewer（复核责任人：商家财务）')
        }
        if (note != null && note.length() > 4000) {
            return fail(422, 42253, '复核意见不超过 4000 字符')
        }
        GenericValue reviewerLogin = EntityQuery.use(delegator).from('UserLogin')
                .where('userLoginId', reviewer).queryOne()
        if (reviewerLogin == null) {
            return fail(422, 42253, "复核人不存在: ${reviewer}")
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleId', ruleId).queryOne()
        if (row == null) {
            return fail(404, 40428, "合规规则不存在: ${ruleId}")
        }
        String statusId = row.getString('statusId')
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        if (decision == 'VERIFY') {
            if (statusId == 'VERIFIED') {
                boolean sameReview = row.getString('reviewedBy') == reviewer &&
                        (row.getString('reviewNote') ?: '') == (note ?: '')
                if (sameReview) {
                    return ok([rule: ruleDocument(row), replayed: true], 200)
                }
                return fail(409, 40912, '规则已复核，禁止重复变更复核结论')
            }
            if (statusId != 'PENDING_REVIEW') {
                return fail(409, 40912, "当前状态 ${statusId} 不允许复核通过（需先提交复核）")
            }
            if (!hasSourceTrace(row)) {
                return fail(422, 42253, '缺少来源链接/摘录/检索日期，不能标记 VERIFIED')
            }
            row.put('statusId', 'VERIFIED')
            row.put('reviewedBy', reviewer)
            row.put('reviewedAt', now)
            row.put('reviewNote', note)
            row.put('lastUpdated', now)
            row.store()
            writeAudit(delegator, 'RULE_VERIFIED', 'COMPLIANCE_RULE', ruleId, actor,
                    [ruleCode: row.getString('ruleCode'), version: row.getString('version'),
                     reviewer: reviewer, sourceUrl: row.getString('sourceUrl'), decision: 'VERIFY'])
            return ok([rule: ruleDocument(row), replayed: false], 200)
        }
        if (statusId != 'PENDING_REVIEW') {
            return fail(409, 40912, "当前状态 ${statusId} 不允许驳回复核")
        }
        row.put('statusId', 'DRAFT')
        row.put('reviewedBy', reviewer)
        row.put('reviewedAt', now)
        row.put('reviewNote', note)
        row.put('lastUpdated', now)
        row.store()
        writeAudit(delegator, 'RULE_REJECTED', 'COMPLIANCE_RULE', ruleId, actor,
                [ruleCode: row.getString('ruleCode'), version: row.getString('version'),
                 reviewer: reviewer, decision: 'REJECT'])
        return ok([rule: ruleDocument(row), replayed: false], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C6 POST /rest/carpai/compliance/rules/{ruleId}/expire — 标记规则过期。 */
Map carpaiExpireComplianceRule() {
    try {
        String ruleId = text(parameters.ruleId)
        String reason = text(parameters.reason) ?: text(parameters.note)
        if (!ruleId) {
            return fail(400, 40003, '缺少 ruleId')
        }
        if (reason != null && reason.length() > 4000) {
            return fail(422, 42253, '过期原因不超过 4000 字符')
        }
        GenericValue row = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleId', ruleId).queryOne()
        if (row == null) {
            return fail(404, 40428, "合规规则不存在: ${ruleId}")
        }
        if (row.getString('statusId') == 'EXPIRED') {
            return ok([rule: ruleDocument(row), replayed: true], 200)
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        String existingNote = row.getString('reviewNote')
        String mergedNote = reason ? [existingNote, reason].findAll { String item -> item }.join(' | ') : existingNote
        row.put('statusId', 'EXPIRED')
        row.put('reviewNote', mergedNote)
        row.put('lastUpdated', now)
        row.store()
        writeAudit(delegator, 'RULE_EXPIRED', 'COMPLIANCE_RULE', ruleId, actor,
                [ruleCode: row.getString('ruleCode'), version: row.getString('version'), reason: reason])
        return ok([rule: ruleDocument(row), replayed: false], 200)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C7 POST /rest/carpai/compliance/evidence — 登记合规证据（evidenceKey 幂等）。 */
Map carpaiCreateComplianceEvidence() {
    try {
        String ruleId = text(parameters.ruleId)
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String evidenceType = upperOrNull(parameters.evidenceType)
        String evidenceRef = text(parameters.evidenceRef)
        String statusId = upperOrNull(parameters.statusId) ?: 'PROVIDED'
        String note = text(parameters.note)
        if (!ruleId) {
            return fail(422, 42253, '缺少 ruleId')
        }
        if (!evidenceType || !(evidenceType ==~ /^[A-Z][A-Z0-9_]{1,19}$/)) {
            return fail(422, 42253, 'evidenceType 非法（1-20 位大写字母/数字/下划线）')
        }
        if (!evidenceRef || evidenceRef.length() > 255) {
            return fail(422, 42253, 'evidenceRef 必填且不超过 255 字符')
        }
        if (!(statusId in EVIDENCE_STATUSES)) {
            return fail(422, 42253, "statusId 非法: ${statusId}")
        }
        if (note != null && note.length() > 4000) {
            return fail(422, 42253, 'note 不超过 4000 字符')
        }
        GenericValue rule = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('ruleId', ruleId).queryOne()
        if (rule == null) {
            return fail(422, 42253, "合规规则不存在: ${ruleId}")
        }
        String ruleCategory = rule.getString('categoryCode')
        String ruleMarket = rule.getString('marketCode')
        if (categoryCode != null && categoryCode != ruleCategory) {
            return fail(422, 42253, 'categoryCode 与规则品类不一致')
        }
        if (marketCode != null && marketCode != ruleMarket) {
            return fail(422, 42253, 'marketCode 与规则市场不一致')
        }
        categoryCode = ruleCategory
        marketCode = ruleMarket
        List<Map> requiredItems = parseRequiredEvidence(rule.getString('requiredEvidence'))
        List<String> allowedTypes = requiredItems.collect { Map item -> (String) item.code }
        if (!(evidenceType in allowedTypes)) {
            return fail(422, 42253, "evidenceType 不在规则必需证据清单中: ${evidenceType}")
        }
        if (productId != null) {
            GenericValue product = EntityQuery.use(delegator).from('Product')
                    .where('productId', productId).queryOne()
            if (product == null) {
                return fail(422, 42253, "商品不存在: ${productId}")
            }
        }
        String key = evidenceKey(ruleId, productId, categoryCode, marketCode, evidenceType)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiComplianceEvidence')
                .where('evidenceKey', key).queryOne()
        if (existing != null) {
            boolean same = existing.getString('ruleId') == ruleId &&
                    existing.getString('productId') == productId &&
                    existing.getString('categoryCode') == categoryCode &&
                    existing.getString('marketCode') == marketCode &&
                    existing.getString('evidenceType') == evidenceType &&
                    existing.getString('evidenceRef') == evidenceRef &&
                    existing.getString('statusId') == statusId &&
                    existing.getString('note') == note
            if (same) {
                return ok([evidence: evidenceDocument(existing), replayed: true], 200)
            }
            return fail(409, 40910, "合规证据幂等键冲突: ${key}")
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiComplianceEvidence', [
                evidenceId: delegator.getNextSeqId('CarpaiComplianceEvidence'),
                evidenceKey: key,
                ruleId: ruleId,
                ruleCode: rule.getString('ruleCode'),
                productId: productId,
                categoryCode: categoryCode,
                marketCode: marketCode,
                evidenceType: evidenceType,
                evidenceRef: evidenceRef,
                statusId: statusId,
                submittedBy: actor,
                submittedAt: now,
                note: note,
                createdDate: now,
                lastUpdated: now
        ])
        row.create()
        writeAudit(delegator, 'EVIDENCE_REGISTERED', 'COMPLIANCE_EVIDENCE', row.getString('evidenceId'), actor,
                [ruleId: ruleId, ruleCode: rule.getString('ruleCode'), productId: productId,
                 evidenceType: evidenceType, statusId: statusId])
        return ok([evidence: evidenceDocument(row), replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C8 GET /rest/carpai/compliance/evidence — 查询合规证据。 */
Map carpaiListComplianceEvidence() {
    try {
        String ruleId = text(parameters.ruleId)
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String evidenceType = upperOrNull(parameters.evidenceType)
        String statusId = upperOrNull(parameters.statusId)
        if (categoryCode != null && !(categoryCode in CATEGORY_CODES)) {
            return fail(400, 40003, "categoryCode 非法: ${categoryCode}")
        }
        if (marketCode != null && !(marketCode in MARKET_CODES)) {
            return fail(400, 40003, "marketCode 非法: ${marketCode}")
        }
        if (statusId != null && !(statusId in EVIDENCE_STATUSES)) {
            return fail(400, 40003, "statusId 非法: ${statusId}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiComplianceEvidence')
                .orderBy('-submittedAt').queryList()
        List<Map> evidences = rows.findAll { GenericValue row ->
            (ruleId == null || row.getString('ruleId') == ruleId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (evidenceType == null || row.getString('evidenceType') == evidenceType) &&
                    (statusId == null || row.getString('statusId') == statusId)
        }.take(limit).collect { GenericValue row -> evidenceDocument(row) }
        return ok([evidences: evidences, count: evidences.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** C9 GET /rest/carpai/compliance/lookup — 品类×市场合规清单查询（供 Admin 与 carpai-desk 只读消费）。 */
Map carpaiLookupCompliance() {
    try {
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        GenericValue product = null
        if (productId != null) {
            product = EntityQuery.use(delegator).from('Product')
                    .where('productId', productId).queryOne()
            if (product == null) {
                return fail(422, 42253, "商品不存在: ${productId}")
            }
        }
        if (categoryCode == null && product != null) {
            categoryCode = new SellerProfitResolver(delegator).resolveCategoryCode(productId, product)
        }
        if (!categoryCode || !(categoryCode in CATEGORY_CODES)) {
            return fail(422, 42253, '缺少或非法 categoryCode（或商品无法解析品类）')
        }
        if (!marketCode || !(marketCode in MARKET_CODES)) {
            return fail(422, 42253, '缺少或非法 marketCode')
        }
        Timestamp asOf = parseDate(parameters.asOf)
        if (text(parameters.asOf) != null && asOf == null) {
            return fail(400, 40003, 'asOf 时间格式非法')
        }
        Timestamp effectiveAsOf = asOf ?: UtilDateTime.nowTimestamp()
        SellerComplianceResolver resolver = new SellerComplianceResolver(delegator)
        return ok(resolver.lookup(categoryCode, marketCode, productId, effectiveAsOf))
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        return fail(500, 50001, e.getMessage())
    }
}

/** C10 POST /rest/carpai/compliance/gate/check — 合规门禁检查（Listing 发布预检接入，记录审计）。 */
Map carpaiCheckComplianceGate() {
    try {
        String channelId = text(parameters.channelId)
        String listingId = text(parameters.listingId)
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String channelCode = upperOrNull(parameters.channelCode)
        String requestId = text(parameters.requestId)
        if (channelId != null && channelId.length() > 255) {
            return fail(422, 42253, 'channelId 不超过 255 字符')
        }
        if (listingId != null && listingId.length() > 255) {
            return fail(422, 42253, 'listingId 不超过 255 字符')
        }
        if (requestId != null && requestId.length() > 60) {
            return fail(422, 42253, 'requestId 不超过 60 字符')
        }
        if (channelCode != null && !(channelCode ==~ /^[A-Z0-9_-]{1,20}$/)) {
            return fail(422, 42253, 'channelCode 非法（1-20 位大写字母/数字/下划线/连字符）')
        }
        GenericValue product = null
        if (productId != null) {
            product = EntityQuery.use(delegator).from('Product')
                    .where('productId', productId).queryOne()
            if (product == null) {
                return fail(422, 42253, "商品不存在: ${productId}")
            }
        }
        if (categoryCode == null && product != null) {
            categoryCode = new SellerProfitResolver(delegator).resolveCategoryCode(productId, product)
        }
        if (!categoryCode || !(categoryCode in CATEGORY_CODES)) {
            return fail(422, 42253, '缺少或非法 categoryCode（或商品无法解析品类）')
        }
        if (!marketCode || !(marketCode in MARKET_CODES)) {
            return fail(422, 42253, '缺少或非法 marketCode')
        }
        String key = gateCheckKey(channelId, listingId, productId, categoryCode, marketCode, requestId)
        GenericValue existing = EntityQuery.use(delegator).from('CarpaiComplianceGateCheck')
                .where('checkKey', key).queryOne()
        if (existing != null) {
            boolean same = existing.getString('channelId') == channelId &&
                    existing.getString('listingId') == listingId &&
                    existing.getString('productId') == productId &&
                    existing.getString('categoryCode') == categoryCode &&
                    existing.getString('marketCode') == marketCode
            if (!same) {
                return fail(409, 40910, "合规门禁检查幂等键冲突: ${key}")
            }
            Map details = parseJsonMap(existing.getString('details'))
            Map replayLookup = [
                    status: details.lookupStatus,
                    counts: details.counts,
                    gaps: details.gaps,
                    warnings: details.warnings,
                    costSummary: details.costSummary,
                    rules: details.rules,
                    disclaimer: details.disclaimer
            ]
            return ok([gateCheck: gateCheckDocument(existing), lookup: replayLookup, replayed: true], 200)
        }
        Timestamp now = UtilDateTime.nowTimestamp()
        SellerComplianceResolver resolver = new SellerComplianceResolver(delegator)
        Map lookup = resolver.lookup(categoryCode, marketCode, productId, now)
        Map gate = resolver.evaluateGate(lookup)
        Map details = resolver.gateDetails(lookup)
        String actor = currentActor()
        GenericValue row = delegator.makeValue('CarpaiComplianceGateCheck', [
                checkId: delegator.getNextSeqId('CarpaiComplianceGateCheck'),
                checkKey: key,
                channelId: channelId,
                listingId: listingId,
                productId: productId,
                categoryCode: categoryCode,
                marketCode: marketCode,
                channelCode: channelCode,
                result: gate.result,
                summary: gate.summary,
                details: JsonOutput.toJson(details),
                checkedBy: actor,
                checkedAt: now,
                createdDate: now
        ])
        row.create()
        writeAudit(delegator, 'GATE_CHECKED', 'GATE_CHECK', row.getString('checkId'), actor,
                [result: gate.result, channelId: channelId, listingId: listingId, productId: productId,
                 categoryCode: categoryCode, marketCode: marketCode, lookupStatus: lookup.status,
                 gapCount: ((List) lookup.gaps).size()])
        return ok([gateCheck: gateCheckDocument(row), lookup: lookup, replayed: false], 201)
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        rollbackQuietly()
        return fail(500, 50001, e.getMessage())
    }
}

/** C11 GET /rest/carpai/compliance/gate/checks — 查询门禁检查记录。 */
Map carpaiListComplianceGateChecks() {
    try {
        String channelId = text(parameters.channelId)
        String listingId = text(parameters.listingId)
        String productId = text(parameters.productId)
        String categoryCode = upperOrNull(parameters.categoryCode)
        String marketCode = upperOrNull(parameters.marketCode)
        String result = upperOrNull(parameters.result)
        if (categoryCode != null && !(categoryCode in CATEGORY_CODES)) {
            return fail(400, 40003, "categoryCode 非法: ${categoryCode}")
        }
        if (marketCode != null && !(marketCode in MARKET_CODES)) {
            return fail(400, 40003, "marketCode 非法: ${marketCode}")
        }
        if (result != null && !(result in GATE_RESULTS)) {
            return fail(400, 40003, "result 非法: ${result}")
        }
        Integer limit = parseLimit(parameters.limit, 50, 200)
        if (limit == null) {
            return fail(400, 40003, 'limit 非法')
        }
        List<GenericValue> rows = EntityQuery.use(delegator).from('CarpaiComplianceGateCheck')
                .orderBy('-checkedAt').queryList()
        List<Map> checks = rows.findAll { GenericValue row ->
            (channelId == null || row.getString('channelId') == channelId) &&
                    (listingId == null || row.getString('listingId') == listingId) &&
                    (productId == null || row.getString('productId') == productId) &&
                    (categoryCode == null || row.getString('categoryCode') == categoryCode) &&
                    (marketCode == null || row.getString('marketCode') == marketCode) &&
                    (result == null || row.getString('result') == result)
        }.take(limit).collect { GenericValue row -> gateCheckDocument(row) }
        return ok([checks: checks, count: checks.size()])
    } catch (Exception e) {
        Debug.logError(e, 'CarpaiComplianceServices')
        return fail(500, 50001, e.getMessage())
    }
}

// ==================== 私有辅助 ====================

private String currentActor() {
    return parameters.userLogin?.getString('userLoginId') ?: 'system'
}

private void rollbackQuietly() {
    try {
        org.apache.ofbiz.entity.transaction.TransactionUtil.rollback()
    } catch (Exception ignored) {
        Debug.logWarning(ignored, 'CarpaiComplianceServices: rollback 失败')
    }
}
