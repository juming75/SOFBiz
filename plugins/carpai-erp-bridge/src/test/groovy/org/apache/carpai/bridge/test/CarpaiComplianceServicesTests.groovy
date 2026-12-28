package org.apache.carpai.bridge.test

import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * P1c 合规知识库与门禁服务回归（seller-data-decisions Task 7/8，TR-7.1/7.2/7.3、TR-8.1/8.2）。
 * 测试事务结束回滚，不污染演示数据；各用例使用互不重叠的 品类×市场 组合，保证顺序无关。
 */
@JunitJupiterTest
class CarpaiComplianceServicesTests implements JupiterTestHelper {

    private static final String EVIDENCE_JSON = '[{"code":"CERT_DOC","name":"认证证书","mandatory":true},' +
            '{"code":"OPT_DOC","name":"补充说明","mandatory":false}]'

    @Test
    void ruleLifecycleReviewGovernanceAndValidation() {
        GenericValue userLogin = getUserLogin('admin')
        Map body = baseRule('UT-COMP-LIFE', 'DRONE', 'GB', 'CERTIFICATION', 'v1')
        Map created = createRule(body)
        assert created.code == 0: "创建规则失败: ${created}"
        assert created.httpResponseStatus == 201
        String ruleId = created.data.rule.ruleId
        assert created.data.rule.statusId == 'DRAFT'
        assert created.data.rule.requiredEvidence.size() == 2
        assert created.data.rule.mandatory == true
        Map replay = createRule(body)
        assert replay.code == 0 && replay.data.replayed == true
        assert replay.data.rule.ruleId == ruleId
        Map conflict = createRule(body + [title: '不同标题'])
        assert conflict.code == 40910
        Map dupVersion = createRule(baseRule('UT-COMP-LIFE', 'UGV', 'GB', 'CERTIFICATION', 'v1'))
        assert dupVersion.code == 40912

        assert createRule(body + [sourceUrl: 'ftp://example.com/a']).code == 42253
        assert createRule(body + [sourceUrl: '']).code == 42253
        assert createRule(body + [sourceExcerpt: '']).code == 42253
        assert createRule(body + [requiredEvidence: 'not-json']).code == 42253
        assert createRule(body + [requiredEvidence: '[]']).code == 42253
        assert createRule(body + [requiredEvidence: '[{"code":"bad-code","name":"x"}]']).code == 42253
        assert createRule(body + [effectiveTo: '2026-01-01 00:00:00']).code == 42253
        assert createRule(body + [estimatedCost: 10.00]).code == 42253
        assert createRule(body + [costCurrencyUomId: 'USD']).code == 42253
        assert createRule(body + [categoryCode: 'UNKNOWN']).code == 42253
        assert createRule(body + [marketCode: 'MARS']).code == 42253
        assert createRule(body + [ruleTypeId: 'UNKNOWN']).code == 42253
        assert createRule(body + [mandatoryFlag: 'MAYBE']).code == 42253

        Map reviewBeforeSubmit = reviewRule(ruleId, 'VERIFY', 'admin', 'ok')
        assert reviewBeforeSubmit.code == 40912
        Map submitted = submitRule(ruleId)
        assert submitted.code == 0 && submitted.data.rule.statusId == 'PENDING_REVIEW'
        assert submitRule(ruleId).data.replayed == true
        assert reviewRule(ruleId, 'VERIFY', '', 'ok').code == 42253
        assert reviewRule(ruleId, 'VERIFY', 'no-such-reviewer', 'ok').code == 42253
        assert reviewRule(ruleId, 'UNKNOWN', 'admin', 'ok').code == 42253
        Map rejected = reviewRule(ruleId, 'REJECT', 'admin', '来源需补充')
        assert rejected.code == 0 && rejected.data.rule.statusId == 'DRAFT'
        assert rejected.data.rule.reviewedBy == 'admin'
        assert submittedRuleStatus(ruleId) == 'DRAFT'
        assert submitRule(ruleId).code == 0
        Map verified = reviewRule(ruleId, 'VERIFY', 'admin', '来源已核对')
        assert verified.code == 0 && verified.data.rule.statusId == 'VERIFIED'
        assert verified.data.rule.reviewedBy == 'admin'
        assert verified.data.rule.reviewedAt != null
        Map verifyReplay = reviewRule(ruleId, 'VERIFY', 'admin', '来源已核对')
        assert verifyReplay.code == 0 && verifyReplay.data.replayed == true
        assert reviewRule(ruleId, 'VERIFY', 'admin', '变更结论').code == 40912
        assert reviewRule(ruleId, 'REJECT', 'admin', '反悔').code == 40912
        assert submitRule(ruleId).code == 40912

        Map detail = call('carpaiGetComplianceRule', [ruleId: ruleId])
        assert detail.code == 0 && detail.data.versions.size() == 1
        Map list = call('carpaiListComplianceRules', [categoryCode: 'DRONE', marketCode: 'GB',
                                                       statusId: 'VERIFIED', ruleCode: 'UT-COMP-LIFE'])
        assert list.code == 0 && list.data.rules.any { it.ruleId == ruleId }
        assert call('carpaiListComplianceRules', [categoryCode: 'UNKNOWN']).code == 40003
        assert call('carpaiListComplianceRules', [limit: 'abc']).code == 40003

        Map expired = call('carpaiExpireComplianceRule', [ruleId: ruleId, reason: '来源更新'])
        assert expired.code == 0 && expired.data.rule.statusId == 'EXPIRED'
        assert call('carpaiExpireComplianceRule', [ruleId: ruleId]).data.replayed == true
        assert submitRule(ruleId).code == 40912
        assert reviewRule(ruleId, 'VERIFY', 'admin', 'ok').code == 40912
        assert call('carpaiGetComplianceRule', [ruleId: 'NOT-EXIST-RULE']).code == 40428
        assert call('carpaiSubmitComplianceRule', [ruleId: 'NOT-EXIST-RULE']).code == 40428
        assert call('carpaiReviewComplianceRule', [ruleId: 'NOT-EXIST-RULE', decision: 'VERIFY',
                                                    reviewer: 'admin']).code == 40428
        assert call('carpaiExpireComplianceRule', [ruleId: 'NOT-EXIST-RULE']).code == 40428

        List<GenericValue> audits = EntityQuery.use(getDelegator()).from('CarpaiSellerDataAudit')
                .where('domain', 'COMPLIANCE', 'targetId', ruleId).queryList()
        List<String> eventTypes = audits*.getString('eventType')
        assert 'RULE_CREATED' in eventTypes
        assert 'RULE_SUBMITTED' in eventTypes
        assert 'RULE_REJECTED' in eventTypes
        assert 'RULE_VERIFIED' in eventTypes
        assert 'RULE_EXPIRED' in eventTypes
        assert userLogin.getString('userLoginId') == 'admin'
    }

    @Test
    void lookupMatchingEffectiveVersionEvidenceGapsAndCost() {
        Map empty = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-12-20 10:00:00'])
        assert empty.code == 0: "空规则查询失败: ${empty}"
        assert empty.data.status == 'NO_RULES'
        assert empty.data.rules.isEmpty()
        assert empty.data.gaps.isEmpty()
        assert empty.data.warnings.any { it.code == 'NO_RULES' }
        assert empty.data.disclaimer != null

        Map body = baseRule('UT-COMP-JP', 'DRONE', 'JP', 'CERTIFICATION', 'v1') + [
                estimatedCost: 12.50, costCurrencyUomId: 'USD', costNote: '单件认证摊销估算']
        Map created = createRule(body)
        assert created.code == 0: "创建规则失败: ${created}"
        String ruleId = created.data.rule.ruleId
        assert submitRule(ruleId).code == 0
        Map verified = reviewRule(ruleId, 'VERIFY', 'admin', 'ok')
        assert verified.code == 0 && verified.data.rule.statusId == 'VERIFIED'
        assert call('carpaiReviewComplianceRule', [ruleId: ruleId, decision: 'VERIFY', reviewer: 'admin',
                                                   note: 'ok']).data.replayed == true

        Map beforeEvidence = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-12-20 10:00:00'])
        assert beforeEvidence.data.status == 'GAPS'
        assert beforeEvidence.data.gaps.size() == 1
        assert beforeEvidence.data.gaps[0].missingEvidence == ['CERT_DOC']
        assert beforeEvidence.data.costSummary.verified.size() == 1
        assert beforeEvidence.data.costSummary.verified[0].currencyUomId == 'USD'
        assert dec(beforeEvidence.data.costSummary.verified[0].amount) == 12.50

        Map evidenceBody = [ruleId: ruleId, evidenceType: 'CERT_DOC', evidenceRef: 'CERT-JP-001']
        Map evidence = createEvidence(evidenceBody)
        assert evidence.code == 0 && evidence.httpResponseStatus == 201
        assert createEvidence(evidenceBody).data.replayed == true
        assert createEvidence(evidenceBody + [evidenceRef: 'CERT-JP-002']).code == 40910
        assert createEvidence([ruleId: ruleId, evidenceType: 'UNKNOWN', evidenceRef: 'X']).code == 42253
        assert createEvidence([ruleId: 'NOT-EXIST-RULE', evidenceType: 'CERT_DOC',
                               evidenceRef: 'X']).code == 42253
        assert createEvidence([ruleId: ruleId, evidenceType: 'OPT_DOC', evidenceRef: 'X',
                               productId: 'NOT-EXIST-PRODUCT']).code == 42253

        Map afterEvidence = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-12-20 10:00:00'])
        assert afterEvidence.data.status == 'COMPLIANT'
        assert afterEvidence.data.gaps.isEmpty()
        assert afterEvidence.data.rules[0].evidenceChecklist.any { it.code == 'OPT_DOC' && it.status == 'MISSING' }
        assert afterEvidence.data.warnings.isEmpty()

        Map privacyBody = baseRule('UT-COMP-JP-PRIVACY', 'DRONE', 'JP', 'PRIVACY', 'v1') + [
                requiredEvidence: '[{"code":"PRIVACY_DOC","name":"隐私政策","mandatory":true}]']
        Map privacyRule = createRule(privacyBody)
        assert privacyRule.code == 0
        String privacyRuleId = privacyRule.data.rule.ruleId
        assert submitRule(privacyRuleId).code == 0
        assert reviewRule(privacyRuleId, 'VERIFY', 'admin', 'ok').code == 0
        getDelegator().create('Product', [productId: 'UTCOMPP1', productTypeId: 'FINISHED_GOOD',
                                          internalName: 'UT Compliance Product'])
        getDelegator().create('ProductAttribute', [productId: 'UTCOMPP1', attrName: 'SELLER_CATEGORY_CODE',
                                                   attrValue: 'DRONE'])
        Map productEvidence = createEvidence([ruleId: privacyRuleId, productId: 'UTCOMPP1',
                                              evidenceType: 'PRIVACY_DOC', evidenceRef: 'PRIV-001'])
        assert productEvidence.code == 0: "登记商品证据失败: ${productEvidence}"
        Map categoryOnly = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-12-20 10:00:00'])
        assert categoryOnly.data.status == 'GAPS'
        assert categoryOnly.data.gaps.any { it.ruleCode == 'UT-COMP-JP-PRIVACY' }
        Map productLookup = lookup([categoryCode: 'DRONE', marketCode: 'JP', productId: 'UTCOMPP1',
                                    asOf: '2026-12-20 10:00:00'])
        assert productLookup.data.gaps.isEmpty()
        assert productLookup.data.status == 'COMPLIANT'
        Map productAutoCategory = lookup([marketCode: 'JP', productId: 'UTCOMPP1',
                                          asOf: '2026-12-20 10:00:00'])
        assert productAutoCategory.code == 0
        assert productAutoCategory.data.categoryCode == 'DRONE'
        assert productAutoCategory.data.gaps.isEmpty()
        Map categoryPrivacyEvidence = createEvidence([ruleId: privacyRuleId, evidenceType: 'PRIVACY_DOC',
                                                     evidenceRef: 'PRIV-CAT-001'])
        assert categoryPrivacyEvidence.code == 0

        Map draftBody = baseRule('UT-COMP-JP-DRAFT', 'DRONE', 'JP', 'LABELING', 'v1') + [
                estimatedCost: 3.00, costCurrencyUomId: 'USD']
        Map draftRule = createRule(draftBody)
        assert draftRule.code == 0
        Map withDraft = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-12-20 10:00:00'])
        assert withDraft.data.status == 'PENDING_REVIEW'
        assert withDraft.data.costSummary.reference.size() == 1
        assert dec(withDraft.data.costSummary.reference[0].amount) == 3.00
        assert withDraft.data.costSummary.verified.size() == 1
        assert withDraft.data.warnings.any { it.code == 'PENDING_REVIEW' }

        Map v2Body = baseRule('UT-COMP-JP', 'DRONE', 'JP', 'CERTIFICATION', 'v2') + [
                effectiveFrom: '2026-06-01 00:00:00', supersedesRuleId: ruleId,
                estimatedCost: 15.00, costCurrencyUomId: 'USD']
        Map v2 = createRule(v2Body)
        assert v2.code == 0: "创建 v2 失败: ${v2}"
        String v2Id = v2.data.rule.ruleId
        assert submitRule(v2Id).code == 0
        assert reviewRule(v2Id, 'VERIFY', 'admin', 'ok').code == 0
        Map afterV2 = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-07-01 00:00:00'])
        Map v1Doc = afterV2.data.rules.find { it.ruleId == ruleId }
        Map v2Doc = afterV2.data.rules.find { it.ruleId == v2Id }
        assert v1Doc.effectiveState == 'SUPERSEDED'
        assert v1Doc.supersededBy == v2Id
        assert v2Doc.effectiveState == 'VERIFIED_ACTIVE'
        assert dec(afterV2.data.costSummary.verified.find { it.currencyUomId == 'USD' }.amount) == 15.00
        Map beforeV2 = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-03-01 00:00:00'])
        assert beforeV2.data.rules.find { it.ruleId == v2Id }.effectiveState == 'SCHEDULED'
        assert beforeV2.data.rules.find { it.ruleId == ruleId }.effectiveState == 'VERIFIED_ACTIVE'
        assert beforeV2.data.warnings.any { it.code == 'SCHEDULED' }
        assert dec(beforeV2.data.costSummary.verified.find { it.currencyUomId == 'USD' }.amount) == 12.50

        Map expiring = createRule(baseRule('UT-COMP-JP-EXP', 'DRONE', 'JP', 'HS_TARIFF', 'v1') + [
                effectiveFrom: '2026-01-01 00:00:00', effectiveTo: '2026-04-01 00:00:00'])
        assert expiring.code == 0
        String expId = expiring.data.rule.ruleId
        assert submitRule(expId).code == 0
        assert reviewRule(expId, 'VERIFY', 'admin', 'ok').code == 0
        Map expiredLookup = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-05-01 00:00:00'])
        assert expiredLookup.data.rules.find { it.ruleId == expId }.effectiveState == 'EXPIRED'
        assert expiredLookup.data.warnings.any { it.code == 'EXPIRED' }
        Map activeLookup = lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: '2026-03-01 00:00:00'])
        assert activeLookup.data.rules.find { it.ruleId == expId }.effectiveState == 'VERIFIED_ACTIVE'

        Map evidenceList = call('carpaiListComplianceEvidence', [ruleId: ruleId])
        assert evidenceList.code == 0 && evidenceList.data.evidences.any { it.evidenceRef == 'CERT-JP-001' }
        assert call('carpaiListComplianceEvidence', [categoryCode: 'UNKNOWN']).code == 40003
        assert lookup([categoryCode: 'DRONE', marketCode: 'JP', asOf: 'bad-date']).code == 40003
        assert lookup([categoryCode: 'DRONE']).code == 42253
        assert lookup([categoryCode: 'DRONE', marketCode: 'JP', productId: 'NOT-EXIST-PRODUCT']).code == 42253
    }

    @Test
    void seededCandidateRulesLookupPendingAndNoVerified() {
        Map seeded = lookup([categoryCode: 'CONNECTED_VEHICLE', marketCode: 'US', asOf: '2026-12-27 12:00:00'])
        assert seeded.code == 0: "种子规则查询失败: ${seeded}"
        assert seeded.data.status == 'PENDING_REVIEW'
        assert seeded.data.rules.size() >= 1
        assert seeded.data.rules.every { it.statusId in ['DRAFT', 'PENDING_REVIEW'] }
        assert seeded.data.rules.every {
            it.sourceUrl != null && it.sourceExcerpt != null && it.sourceRetrievedDate != null
        }
        assert seeded.data.rules.every { it.effectiveState in ['PENDING_REVIEW', 'DRAFT'] }
        assert seeded.data.gaps.isEmpty()
        assert seeded.data.costSummary.verified.isEmpty()
        assert seeded.data.warnings.any { it.code == 'PENDING_REVIEW' }
        assert seeded.data.warnings.any { it.code == 'NOT_VERIFIED' }
        Map textileGb = lookup([categoryCode: 'TEXTILE', marketCode: 'GB', asOf: '2026-12-27 12:00:00'])
        assert textileGb.code == 0 && textileGb.data.status == 'PENDING_REVIEW'
        assert textileGb.data.rules.any { it.ruleTypeId == 'TAX_REGISTRATION' }
        Map future = lookup([categoryCode: 'CONNECTED_VEHICLE', marketCode: 'US', asOf: '2026-01-01 00:00:00'])
        assert future.data.status == 'PENDING_EFFECTIVE'
        assert future.data.warnings.any { it.code == 'SCHEDULED' }
    }

    @Test
    void gateBlockWarnPassIdempotencyAuditAndListingContext() {
        Map noRules = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                 channelId: 'UT-CH-1', requestId: 'UT-GATE-0'])
        assert noRules.code == 0 && noRules.httpResponseStatus == 201
        assert noRules.data.gateCheck.result == 'WARN'
        assert noRules.data.lookup.status == 'NO_RULES'
        assert noRules.data.gateCheck.summary.contains('提示性')
        String warnCheckId = noRules.data.gateCheck.checkId

        Map rule = createRule(baseRule('UT-COMP-UGV', 'UGV', 'JP', 'CERTIFICATION', 'v1') + [
                mandatoryFlag: 'Y'])
        assert rule.code == 0
        String ruleId = rule.data.rule.ruleId
        assert submitRule(ruleId).code == 0
        assert reviewRule(ruleId, 'VERIFY', 'admin', 'ok').code == 0

        Map blocked = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                 channelId: 'UT-CH-1', requestId: 'UT-GATE-1'])
        assert blocked.code == 0 && blocked.data.gateCheck.result == 'BLOCK'
        assert blocked.data.gateCheck.details.gaps.size() == 1
        assert blocked.data.lookup.status == 'GAPS'
        Map gateReplay = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                    channelId: 'UT-CH-1', requestId: 'UT-GATE-1'])
        assert gateReplay.code == 0 && gateReplay.data.replayed == true
        assert gateReplay.data.gateCheck.checkId == blocked.data.gateCheck.checkId
        Map otherListing = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-2',
                                      channelId: 'UT-CH-1', requestId: 'UT-GATE-1'])
        assert otherListing.code == 0 && otherListing.data.replayed == false
        assert otherListing.data.gateCheck.listingId == 'UT-LIST-2'
        assert otherListing.data.gateCheck.checkId != blocked.data.gateCheck.checkId

        Map evidence = createEvidence([ruleId: ruleId, evidenceType: 'CERT_DOC', evidenceRef: 'UGV-CERT-1'])
        assert evidence.code == 0
        Map passed = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                channelId: 'UT-CH-1', requestId: 'UT-GATE-2'])
        assert passed.code == 0 && passed.data.gateCheck.result == 'PASS'
        assert passed.data.lookup.status == 'COMPLIANT'
        assert passed.data.gateCheck.summary.contains('通过')

        Map pendingRule = createRule(baseRule('UT-COMP-UGV-DRAFT', 'UGV', 'JP', 'PRIVACY', 'v1') + [
                requiredEvidence: '[{"code":"PRIVACY_DOC","name":"隐私政策","mandatory":true}]'])
        assert pendingRule.code == 0
        Map warnedPending = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                       channelId: 'UT-CH-1', requestId: 'UT-GATE-3'])
        assert warnedPending.code == 0 && warnedPending.data.gateCheck.result == 'WARN'
        assert warnedPending.data.lookup.status == 'PENDING_REVIEW'

        assert call('carpaiExpireComplianceRule', [ruleId: ruleId, reason: '过期测试']).code == 0
        Map warnedExpired = checkGate([categoryCode: 'UGV', marketCode: 'JP', listingId: 'UT-LIST-1',
                                       channelId: 'UT-CH-1', requestId: 'UT-GATE-4'])
        assert warnedExpired.code == 0 && warnedExpired.data.gateCheck.result == 'WARN'
        assert warnedExpired.data.lookup.warnings.any { it.code == 'EXPIRED' }

        Map checks = call('carpaiListComplianceGateChecks', [listingId: 'UT-LIST-1'])
        assert checks.code == 0 && checks.data.checks.any { it.checkId == warnCheckId }
        assert checks.data.checks.any { it.result == 'BLOCK' }
        assert call('carpaiListComplianceGateChecks', [result: 'PASS']).data.checks.every { it.result == 'PASS' }
        assert call('carpaiListComplianceGateChecks', [result: 'UNKNOWN']).code == 40003
        assert call('carpaiCheckComplianceGate', [categoryCode: 'UGV']).code == 42253
        assert call('carpaiCheckComplianceGate', [categoryCode: 'UNKNOWN', marketCode: 'JP']).code == 42253
        assert call('carpaiCheckComplianceGate', [categoryCode: 'UGV', marketCode: 'JP',
                                                  productId: 'NOT-EXIST-PRODUCT']).code == 42253

        List<GenericValue> audits = EntityQuery.use(getDelegator()).from('CarpaiSellerDataAudit')
                .where('domain', 'COMPLIANCE', 'eventType', 'GATE_CHECKED').queryList()
        assert audits.any { GenericValue audit -> audit.getString('targetId') == warnCheckId }
    }

    private static BigDecimal dec(Object value) {
        return value == null ? null : value as BigDecimal
    }

    private Map baseRule(String ruleCode, String categoryCode, String marketCode, String ruleTypeId,
                         String version) {
        return [
                ruleCode: ruleCode,
                version: version,
                categoryCode: categoryCode,
                marketCode: marketCode,
                ruleTypeId: ruleTypeId,
                title: "UT 合规规则 ${ruleCode} ${version}",
                requirement: '公开资料整理候选要求，需商家财务复核。',
                requiredEvidence: EVIDENCE_JSON,
                mandatoryFlag: 'Y',
                effectiveFrom: '2026-01-01 00:00:00',
                sourceUrl: 'https://example.gov/compliance-source',
                sourceExcerpt: 'Public guidance excerpt used for unit test.',
                sourceRetrievedDate: '2026-12-27 00:00:00',
                note: 'UT fixture'
        ]
    }

    private Map call(String serviceName, Map fields) {
        Map params = new HashMap(fields)
        params.userLogin = getUserLogin('admin')
        return getDispatcher().runSync(serviceName, params)
    }

    private Map createRule(Map fields) {
        return call('carpaiCreateComplianceRule', fields)
    }

    private Map submitRule(String ruleId) {
        return call('carpaiSubmitComplianceRule', [ruleId: ruleId])
    }

    private Map reviewRule(String ruleId, String decision, String reviewer, String note) {
        return call('carpaiReviewComplianceRule', [ruleId: ruleId, decision: decision,
                                                   reviewer: reviewer, note: note])
    }

    private String submittedRuleStatus(String ruleId) {
        Map detail = call('carpaiGetComplianceRule', [ruleId: ruleId])
        return (String) detail.data.rule.statusId
    }

    private Map createEvidence(Map fields) {
        return call('carpaiCreateComplianceEvidence', fields)
    }

    private Map lookup(Map fields) {
        return call('carpaiLookupCompliance', fields)
    }

    private Map checkGate(Map fields) {
        return call('carpaiCheckComplianceGate', fields)
    }

}
