package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerComplianceSupport.COST_MISSING_MESSAGE
import static org.apache.carpai.bridge.SellerComplianceSupport.DISCLAIMER
import static org.apache.carpai.bridge.SellerComplianceSupport.EXPIRED_MESSAGE
import static org.apache.carpai.bridge.SellerComplianceSupport.LOOKUP_VERSION
import static org.apache.carpai.bridge.SellerComplianceSupport.NO_RULES_MESSAGE
import static org.apache.carpai.bridge.SellerComplianceSupport.PENDING_MESSAGE
import static org.apache.carpai.bridge.SellerComplianceSupport.SATISFIED_EVIDENCE_STATUSES
import static org.apache.carpai.bridge.SellerComplianceSupport.SCHEDULED_MESSAGE
import static org.apache.carpai.bridge.SellerComplianceSupport.buildWarning
import static org.apache.carpai.bridge.SellerComplianceSupport.parseRequiredEvidence
import java.math.RoundingMode
import java.sql.Timestamp
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

/**
 * P1c 合规规则匹配与清单引擎：按 品类 × 市场 × 生效时间 解析适用规则、证据缺口与成本摘要。
 * 未复核规则不参与强制门禁或成本承诺。
 */
class SellerComplianceResolver {

    private final Delegator delegator

    SellerComplianceResolver(Delegator delegator) {
        this.delegator = delegator
    }

    Map lookup(String categoryCode, String marketCode, String productId, Timestamp asOf) {
        List<GenericValue> ruleRows = EntityQuery.use(delegator).from('CarpaiComplianceRule')
                .where('categoryCode', categoryCode, 'marketCode', marketCode)
                .orderBy('ruleCode', 'effectiveFrom').queryList()
        List<GenericValue> evidenceRows = EntityQuery.use(delegator).from('CarpaiComplianceEvidence')
                .where('categoryCode', categoryCode, 'marketCode', marketCode).queryList()
        Map<String, List<GenericValue>> evidenceByRule = [:]
        evidenceRows.each { GenericValue row ->
            String ruleId = row.getString('ruleId')
            if (!evidenceByRule.containsKey(ruleId)) {
                evidenceByRule[ruleId] = []
            }
            evidenceByRule[ruleId].add(row)
        }
        Map<String, List<GenericValue>> rulesByCode = new TreeMap<>()
        ruleRows.each { GenericValue row ->
            String ruleCode = row.getString('ruleCode')
            if (!rulesByCode.containsKey(ruleCode)) {
                rulesByCode[ruleCode] = []
            }
            rulesByCode[ruleCode].add(row)
        }
        Map<String, String> stateByRule = [:]
        Map<String, String> currentByCode = [:]
        rulesByCode.each { String ruleCode, List<GenericValue> rows ->
            List<GenericValue> verified = rows.findAll { GenericValue row -> baseState(row, asOf) == 'VERIFIED' }
            GenericValue current = null
            if (!verified.isEmpty()) {
                verified.sort { GenericValue a, GenericValue b -> compareVerified(a, b) }
                current = verified.last()
                currentByCode[ruleCode] = current.getString('ruleId')
            }
            rows.each { GenericValue row ->
                String base = baseState(row, asOf)
                String ruleId = row.getString('ruleId')
                if (base == 'VERIFIED') {
                    stateByRule[ruleId] = (current != null && ruleId == current.getString('ruleId')) ?
                            'VERIFIED_ACTIVE' : 'SUPERSEDED'
                } else {
                    stateByRule[ruleId] = base
                }
            }
        }
        List<Map> rules = []
        List<Map> gaps = []
        Map<String, BigDecimal> verifiedCost = new TreeMap<>()
        Map<String, BigDecimal> referenceCost = new TreeMap<>()
        List<String> verifiedMissingCost = []
        int verifiedActive = 0
        int pendingReview = 0
        int draft = 0
        int expired = 0
        int scheduled = 0
        int superseded = 0
        ruleRows.each { GenericValue row ->
            String ruleId = row.getString('ruleId')
            String state = stateByRule[ruleId]
            Map doc = SellerComplianceSupport.ruleDocument(row)
            List<Map> checklist = buildChecklist(row, evidenceByRule[ruleId] ?: [], productId)
            List<String> missingMandatory = checklist.findAll { Map item ->
                item.mandatory && item.status == 'MISSING'
            }.collect { Map item -> (String) item.code }
            List<String> missingAll = checklist.findAll { Map item -> item.status == 'MISSING' }
                    .collect { Map item -> (String) item.code }
            doc.putAll([
                    effectiveState: state,
                    supersededBy: state == 'SUPERSEDED' ? currentByCode[row.getString('ruleCode')] : null,
                    evidenceChecklist: checklist,
                    missingEvidence: missingAll,
                    missingMandatoryEvidence: missingMandatory
            ])
            rules.add(doc)
            switch (state) {
                case 'VERIFIED_ACTIVE':
                    verifiedActive++
                    if (doc.estimatedCost != null) {
                        addCost(verifiedCost, row.getString('costCurrencyUomId'), row.getBigDecimal('estimatedCost'))
                    } else {
                        verifiedMissingCost.add(row.getString('ruleCode'))
                    }
                    if (!missingMandatory.isEmpty() && row.getString('mandatoryFlag') == 'Y') {
                        gaps.add([
                                ruleId: ruleId,
                                ruleCode: row.getString('ruleCode'),
                                version: row.getString('version'),
                                ruleTypeId: row.getString('ruleTypeId'),
                                title: row.getString('title'),
                                mandatory: true,
                                missingEvidence: missingMandatory,
                                message: ("已复核必需合规证据缺失: ${row.getString('ruleCode')} (${missingMandatory.join(',')})").toString()
                        ])
                    }
                    break
                case 'PENDING_REVIEW':
                    pendingReview++
                    if (row.getBigDecimal('estimatedCost') != null) {
                        addCost(referenceCost, row.getString('costCurrencyUomId'), row.getBigDecimal('estimatedCost'))
                    }
                    break
                case 'DRAFT':
                    draft++
                    if (row.getBigDecimal('estimatedCost') != null) {
                        addCost(referenceCost, row.getString('costCurrencyUomId'), row.getBigDecimal('estimatedCost'))
                    }
                    break
                case 'EXPIRED':
                    expired++
                    break
                case 'SCHEDULED':
                    scheduled++
                    break
                case 'SUPERSEDED':
                    superseded++
                    break
                default:
                    break
            }
        }
        List<Map> warnings = []
        if (ruleRows.isEmpty()) {
            warnings.add(buildWarning('NO_RULES', NO_RULES_MESSAGE))
        } else {
            if (pendingReview + draft > 0) {
                warnings.add(buildWarning('PENDING_REVIEW', PENDING_MESSAGE))
            }
            if (expired > 0) {
                warnings.add(buildWarning('EXPIRED', EXPIRED_MESSAGE))
            }
            if (scheduled > 0) {
                warnings.add(buildWarning('SCHEDULED', SCHEDULED_MESSAGE))
            }
            if (verifiedActive == 0) {
                warnings.add(buildWarning('NOT_VERIFIED', '暂无已复核 VERIFIED 规则，不视为合规通过'))
            }
        }
        if (!verifiedMissingCost.isEmpty()) {
            warnings.add(buildWarning('COST_MISSING', COST_MISSING_MESSAGE))
        }
        String status
        if (ruleRows.isEmpty()) {
            status = 'NO_RULES'
        } else if (!gaps.isEmpty()) {
            status = 'GAPS'
        } else if (pendingReview + draft > 0) {
            status = 'PENDING_REVIEW'
        } else if (verifiedActive > 0) {
            status = 'COMPLIANT'
        } else if (expired > 0) {
            status = 'EXPIRED'
        } else {
            status = 'PENDING_EFFECTIVE'
        }
        return [
                lookupVersion: LOOKUP_VERSION,
                categoryCode: categoryCode,
                marketCode: marketCode,
                productId: productId,
                asOf: asOf?.toString(),
                status: status,
                rules: rules,
                gaps: gaps,
                warnings: warnings,
                costSummary: [
                        verified: currencyList(verifiedCost),
                        reference: currencyList(referenceCost),
                        verifiedRulesMissingCost: verifiedMissingCost
                ],
                counts: [
                        total: ruleRows.size(),
                        verifiedActive: verifiedActive,
                        pendingReview: pendingReview,
                        draft: draft,
                        expired: expired,
                        scheduled: scheduled,
                        superseded: superseded
                ],
                disclaimer: DISCLAIMER
        ]
    }

    Map evaluateGate(Map lookup) {
        List<Map> gaps = (List<Map>) lookup.gaps
        Map counts = (Map) lookup.counts
        String result
        String summary
        if (!gaps.isEmpty()) {
            result = 'BLOCK'
            summary = ("合规门禁阻断：${gaps.size()} 项已复核必需合规证据缺失").toString()
        } else if (counts.verifiedActive > 0 && counts.pendingReview == 0 && counts.draft == 0 &&
                counts.expired == 0 && counts.scheduled == 0) {
            result = 'PASS'
            summary = '合规门禁通过：已复核规则必需证据齐全'
        } else {
            result = 'WARN'
            List<Map> warnings = (List<Map>) lookup.warnings
            String reason = warnings.isEmpty() ? 'NOT_VERIFIED' :
                    warnings.collect { Map item -> (String) item.code }.join('/')
            summary = ("提示性警告：${reason}（待商家财务复核/暂无适用规则，不视为合规通过，不直接阻断）").toString()
        }
        return [result: result, summary: summary, lookup: lookup]
    }

    Map gateDetails(Map lookup) {
        List<Map> ruleRefs = ((List<Map>) lookup.rules).collect { Map rule ->
            return [ruleId: rule.ruleId, ruleCode: rule.ruleCode, version: rule.version,
                    ruleTypeId: rule.ruleTypeId, effectiveState: rule.effectiveState]
        }
        return [
                lookupStatus: lookup.status,
                counts: lookup.counts,
                gaps: lookup.gaps,
                warnings: lookup.warnings,
                costSummary: lookup.costSummary,
                rules: ruleRefs,
                disclaimer: lookup.disclaimer
        ]
    }

    private String baseState(GenericValue row, Timestamp asOf) {
        Timestamp effectiveFrom = row.getTimestamp('effectiveFrom')
        Timestamp effectiveTo = row.getTimestamp('effectiveTo')
        if (row.getString('statusId') == 'EXPIRED') {
            return 'EXPIRED'
        }
        if (effectiveTo != null && !effectiveTo.after(asOf)) {
            return 'EXPIRED'
        }
        if (effectiveFrom?.after(asOf)) {
            return 'SCHEDULED'
        }
        String statusId = row.getString('statusId')
        return statusId in ['VERIFIED', 'PENDING_REVIEW', 'DRAFT'] ? statusId : 'EXPIRED'
    }

    private int compareVerified(GenericValue a, GenericValue b) {
        long aFrom = a.getTimestamp('effectiveFrom')?.time ?: 0L
        long bFrom = b.getTimestamp('effectiveFrom')?.time ?: 0L
        int fromCompare = aFrom <=> bFrom
        if (fromCompare != 0) {
            return fromCompare
        }
        long aReviewed = a.getTimestamp('reviewedAt')?.time ?: 0L
        long bReviewed = b.getTimestamp('reviewedAt')?.time ?: 0L
        int reviewedCompare = aReviewed <=> bReviewed
        if (reviewedCompare != 0) {
            return reviewedCompare
        }
        long aCreated = a.getTimestamp('createdDate')?.time ?: 0L
        long bCreated = b.getTimestamp('createdDate')?.time ?: 0L
        return aCreated <=> bCreated
    }

    private List<Map> buildChecklist(GenericValue rule, List<GenericValue> evidenceRows, String productId) {
        List<Map> items = parseRequiredEvidence(rule.getString('requiredEvidence'))
        return items.collect { Map item ->
            List<GenericValue> matches = evidenceRows.findAll { GenericValue evidence ->
                evidence.getString('evidenceType') == item.code &&
                        evidence.getString('statusId') in SATISFIED_EVIDENCE_STATUSES &&
                        evidenceScopeMatches(evidence, productId)
            }
            GenericValue hit = null
            if (!matches.isEmpty()) {
                matches.sort { GenericValue a, GenericValue b ->
                    long aAt = a.getTimestamp('submittedAt')?.time ?: a.getTimestamp('createdDate')?.time ?: 0L
                    long bAt = b.getTimestamp('submittedAt')?.time ?: b.getTimestamp('createdDate')?.time ?: 0L
                    return aAt <=> bAt
                }
                hit = matches.last()
            }
            return [
                    code: item.code,
                    name: item.name,
                    mandatory: item.mandatory,
                    status: hit != null ? 'PROVIDED' : 'MISSING',
                    evidenceId: hit?.getString('evidenceId'),
                    evidenceRef: hit?.getString('evidenceRef'),
                    submittedAt: hit?.getTimestamp('submittedAt')?.toString()
            ]
        }
    }

    private boolean evidenceScopeMatches(GenericValue evidence, String productId) {
        String evidenceProduct = evidence.getString('productId')
        if (productId == null) {
            return evidenceProduct == null
        }
        return evidenceProduct == null || evidenceProduct == productId
    }

    private void addCost(Map<String, BigDecimal> totals, String currency, BigDecimal amount) {
        String key = currency ?: '_UNKNOWN_'
        totals[key] = (totals[key] ?: BigDecimal.ZERO).add(amount)
    }

    private List<Map> currencyList(Map<String, BigDecimal> totals) {
        return totals.collect { String currency, BigDecimal amount ->
            return [currencyUomId: currency, amount: amount.setScale(2, RoundingMode.HALF_UP)]
        }
    }

}
