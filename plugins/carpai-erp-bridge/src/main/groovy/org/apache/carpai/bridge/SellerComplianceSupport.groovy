package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerProfitSupport.CATEGORY_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.MARKET_CODES
import static org.apache.carpai.bridge.SellerProfitSupport.decimalOrNull
import static org.apache.carpai.bridge.SellerProfitSupport.decimalEquals
import static org.apache.carpai.bridge.SellerProfitSupport.parseBool
import static org.apache.carpai.bridge.SellerProfitSupport.parseDate
import static org.apache.carpai.bridge.SellerProfitSupport.sameTimestamp
import static org.apache.carpai.bridge.SellerProfitSupport.sha256Hex
import static org.apache.carpai.bridge.SellerProfitSupport.text
import static org.apache.carpai.bridge.SellerProfitSupport.upperOrNull
import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import java.math.RoundingMode
import java.sql.Timestamp
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue

/**
 * P1c 合规知识库通用常量、文档映射与纯校验工具。
 */
final class SellerComplianceSupport {

    static final List<String> RULE_TYPES = ['CERTIFICATION', 'TAX_REGISTRATION', 'IMPORTER_QUALIFICATION',
                                             'PRIVACY', 'LABELING', 'HS_TARIFF']
    static final List<String> RULE_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'VERIFIED', 'EXPIRED']
    static final List<String> EVIDENCE_STATUSES = ['PROVIDED', 'ACCEPTED', 'REJECTED']
    static final List<String> SATISFIED_EVIDENCE_STATUSES = ['PROVIDED', 'ACCEPTED']
    static final List<String> REVIEW_DECISIONS = ['VERIFY', 'REJECT']
    static final List<String> GATE_RESULTS = ['PASS', 'WARN', 'BLOCK']
    static final String LOOKUP_VERSION = '2026-12-27.1'
    static final String DISCLAIMER = '合规清单基于公开资料整理，仅作信息参考；未经商家财务复核的规则不构成合规结论或成本承诺，具体以官方要求及专业意见为准。'
    static final String COST_MISSING_MESSAGE = '已复核规则缺少估算成本，成本承诺不完整'
    static final String PENDING_MESSAGE = '存在待商家财务复核的候选规则，不视为合规通过'
    static final String NO_RULES_MESSAGE = '暂无适用规则，不视为合规通过'
    static final String EXPIRED_MESSAGE = '存在已过期规则，请复核更新'
    static final String SCHEDULED_MESSAGE = '存在尚未生效的规则'

    private SellerComplianceSupport() {
    }

    static Map ruleDocument(GenericValue row) {
        return [
                ruleId: row.getString('ruleId'),
                ruleKey: row.getString('ruleKey'),
                ruleCode: row.getString('ruleCode'),
                version: row.getString('version'),
                categoryCode: row.getString('categoryCode'),
                marketCode: row.getString('marketCode'),
                ruleTypeId: row.getString('ruleTypeId'),
                title: row.getString('title'),
                requirement: row.getString('requirement'),
                requiredEvidence: parseRequiredEvidence(row.getString('requiredEvidence')),
                mandatory: row.getString('mandatoryFlag') == 'Y',
                estimatedCost: row.getBigDecimal('estimatedCost'),
                costCurrencyUomId: row.getString('costCurrencyUomId'),
                costNote: row.getString('costNote'),
                effectiveFrom: row.getTimestamp('effectiveFrom')?.toString(),
                effectiveTo: row.getTimestamp('effectiveTo')?.toString(),
                sourceUrl: row.getString('sourceUrl'),
                sourceExcerpt: row.getString('sourceExcerpt'),
                sourceRetrievedDate: row.getTimestamp('sourceRetrievedDate')?.toString(),
                statusId: row.getString('statusId'),
                reviewedBy: row.getString('reviewedBy'),
                reviewedAt: row.getTimestamp('reviewedAt')?.toString(),
                reviewNote: row.getString('reviewNote'),
                supersedesRuleId: row.getString('supersedesRuleId'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString(),
                note: row.getString('note')
        ]
    }

    static Map evidenceDocument(GenericValue row) {
        return [
                evidenceId: row.getString('evidenceId'),
                evidenceKey: row.getString('evidenceKey'),
                ruleId: row.getString('ruleId'),
                ruleCode: row.getString('ruleCode'),
                productId: row.getString('productId'),
                categoryCode: row.getString('categoryCode'),
                marketCode: row.getString('marketCode'),
                evidenceType: row.getString('evidenceType'),
                evidenceRef: row.getString('evidenceRef'),
                statusId: row.getString('statusId'),
                submittedBy: row.getString('submittedBy'),
                submittedAt: row.getTimestamp('submittedAt')?.toString(),
                note: row.getString('note'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString()
        ]
    }

    static Map gateCheckDocument(GenericValue row) {
        return [
                checkId: row.getString('checkId'),
                checkKey: row.getString('checkKey'),
                channelId: row.getString('channelId'),
                listingId: row.getString('listingId'),
                productId: row.getString('productId'),
                categoryCode: row.getString('categoryCode'),
                marketCode: row.getString('marketCode'),
                channelCode: row.getString('channelCode'),
                result: row.getString('result'),
                summary: row.getString('summary'),
                details: parseJsonMap(row.getString('details')),
                checkedBy: row.getString('checkedBy'),
                checkedAt: row.getTimestamp('checkedAt')?.toString(),
                createdDate: row.getTimestamp('createdDate')?.toString()
        ]
    }

    static List<Map> parseRequiredEvidence(String json) {
        if (!json) {
            return []
        }
        try {
            Object parsed = new JsonSlurper().parseText(json)
            if (!(parsed instanceof List)) {
                return []
            }
            return ((List) parsed).findAll { Object item -> item instanceof Map }.collect { Object item ->
                Map map = (Map) item
                return [code: map.code?.toString(), name: map.name?.toString(),
                        mandatory: !map.containsKey('mandatory') || parseBool(map.mandatory)]
            }
        } catch (Exception ignored) {
            return []
        }
    }

    static Map parseJsonMap(String json) {
        if (!json) {
            return [:]
        }
        try {
            Object parsed = new JsonSlurper().parseText(json)
            return parsed instanceof Map ? (Map) parsed : [:]
        } catch (Exception ignored) {
            return [:]
        }
    }

    static Map validateRequiredEvidenceInput(Object raw) {
        Object parsed = raw
        if (raw instanceof String) {
            String textValue = text(raw)
            if (textValue == null) {
                return [error: 'requiredEvidence 不能为空', items: null]
            }
            try {
                parsed = new JsonSlurper().parseText(textValue)
            } catch (Exception ignored) {
                return [error: 'requiredEvidence 必须为合法 JSON 数组', items: null]
            }
        }
        if (!(parsed instanceof List) || ((List) parsed).isEmpty()) {
            return [error: 'requiredEvidence 必须为非空数组', items: null]
        }
        List<Map> items = []
        Set<String> seenCodes = new LinkedHashSet<>()
        for (Object entry : (List) parsed) {
            if (!(entry instanceof Map)) {
                return [error: 'requiredEvidence 每项必须为对象 {code,name,mandatory}', items: null]
            }
            Map map = (Map) entry
            String code = upperOrNull(map.code)
            String name = text(map.name)
            if (!code || !(code ==~ /^[A-Z][A-Z0-9_]{1,19}$/)) {
                return [error: "requiredEvidence.code 非法: ${map.code}", items: null]
            }
            if (!seenCodes.add(code)) {
                return [error: "requiredEvidence.code 重复: ${code}", items: null]
            }
            if (!name || name.length() > 120) {
                return [error: "requiredEvidence.name 必填且不超过 120 字符: ${code}", items: null]
            }
            boolean mandatory = !map.containsKey('mandatory') || parseBool(map.mandatory)
            items.add([code: code, name: name, mandatory: mandatory])
        }
        return [error: null, items: items]
    }

    static String serializeRequiredEvidence(List<Map> items) {
        List<Map> normalized = items.collect { Map item ->
            return [code: item.code, name: item.name, mandatory: item.mandatory ? true : false]
        }
        return JsonOutput.toJson(normalized)
    }

    static boolean isValidSourceUrl(String url) {
        return url != null && url.length() <= 255 && url ==~ /^https?:\/\/[^\s<>"]+$/
    }

    static Map validateRuleInput(Map params) {
        String ruleCode = upperOrNull(params.ruleCode)
        String version = text(params.version)
        String categoryCode = upperOrNull(params.categoryCode)
        String marketCode = upperOrNull(params.marketCode)
        String ruleTypeId = upperOrNull(params.ruleTypeId)
        String title = text(params.title)
        String requirement = text(params.requirement)
        if (!ruleCode || !(ruleCode ==~ /^[A-Z0-9][A-Z0-9_-]{2,59}$/)) {
            return [error: 'ruleCode 非法（3-60 位大写字母/数字/下划线/连字符）', fields: null]
        }
        if (!version || !(version ==~ /^[A-Za-z0-9._-]{1,20}$/)) {
            return [error: 'version 必填且为 1-20 位字母/数字/点/下划线/连字符', fields: null]
        }
        if (!categoryCode || !(categoryCode in CATEGORY_CODES)) {
            return [error: "categoryCode 非法: ${categoryCode}", fields: null]
        }
        if (!marketCode || !(marketCode in MARKET_CODES)) {
            return [error: "marketCode 非法: ${marketCode}", fields: null]
        }
        if (!ruleTypeId || !(ruleTypeId in RULE_TYPES)) {
            return [error: "ruleTypeId 非法: ${ruleTypeId}", fields: null]
        }
        if (!title || title.length() > 255) {
            return [error: 'title 必填且不超过 255 字符', fields: null]
        }
        if (!requirement || requirement.length() > 8000) {
            return [error: 'requirement 必填且不超过 8000 字符', fields: null]
        }
        Map evidenceResult = validateRequiredEvidenceInput(params.requiredEvidence)
        if (evidenceResult.error != null) {
            return [error: evidenceResult.error, fields: null]
        }
        String mandatoryFlag = normalizeMandatoryFlag(params.mandatoryFlag != null ? params.mandatoryFlag : params.mandatory)
        if (mandatoryFlag == null) {
            return [error: 'mandatoryFlag 非法（仅支持 Y/N 或布尔值）', fields: null]
        }
        Object rawCost = params.estimatedCost
        BigDecimal estimatedCost = null
        if (rawCost != null && text(rawCost) != null) {
            estimatedCost = decimalOrNull(rawCost)
            if (estimatedCost == null || estimatedCost.signum() < 0) {
                return [error: 'estimatedCost 必须为非负数值', fields: null]
            }
            estimatedCost = estimatedCost.setScale(2, RoundingMode.HALF_UP)
        }
        String costCurrency = upperOrNull(params.costCurrencyUomId)
        if (estimatedCost != null) {
            if (!costCurrency || !(costCurrency ==~ /^[A-Z]{3}$/)) {
                return [error: '填写 estimatedCost 时 costCurrencyUomId 必须为 3 位大写币种', fields: null]
            }
        } else if (costCurrency != null) {
            return [error: '未填写 estimatedCost 时不应提供 costCurrencyUomId', fields: null]
        }
        String costNote = text(params.costNote)
        if (costNote != null && costNote.length() > 255) {
            return [error: 'costNote 不超过 255 字符', fields: null]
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
        String sourceUrl = text(params.sourceUrl)
        if (!isValidSourceUrl(sourceUrl)) {
            return [error: 'sourceUrl 必填且必须为 http(s) URL（≤255 字符）', fields: null]
        }
        String sourceExcerpt = text(params.sourceExcerpt)
        if (!sourceExcerpt || sourceExcerpt.length() > 4000) {
            return [error: 'sourceExcerpt 必填且不超过 4000 字符', fields: null]
        }
        Timestamp sourceRetrievedDate = parseDate(params.sourceRetrievedDate)
        if (sourceRetrievedDate == null) {
            return [error: '缺少或非法 sourceRetrievedDate', fields: null]
        }
        String note = text(params.note)
        if (note != null && note.length() > 4000) {
            return [error: 'note 不超过 4000 字符', fields: null]
        }
        String supersedesRuleId = text(params.supersedesRuleId)
        return [error: null, fields: [
                ruleCode: ruleCode,
                version: version,
                categoryCode: categoryCode,
                marketCode: marketCode,
                ruleTypeId: ruleTypeId,
                title: title,
                requirement: requirement,
                requiredEvidence: serializeRequiredEvidence((List<Map>) evidenceResult.items),
                requiredEvidenceItems: evidenceResult.items,
                mandatoryFlag: mandatoryFlag,
                estimatedCost: estimatedCost,
                costCurrencyUomId: estimatedCost == null ? null : costCurrency,
                costNote: costNote,
                effectiveFrom: effectiveFrom,
                effectiveTo: effectiveTo,
                sourceUrl: sourceUrl,
                sourceExcerpt: sourceExcerpt,
                sourceRetrievedDate: sourceRetrievedDate,
                supersedesRuleId: supersedesRuleId,
                note: note
        ]]
    }

    static String normalizeMandatoryFlag(Object raw) {
        if (raw == null) {
            return 'Y'
        }
        if (raw instanceof Boolean) {
            return raw ? 'Y' : 'N'
        }
        String value = raw.toString().trim().toUpperCase()
        if (value in ['Y', 'YES', 'TRUE', '1']) {
            return 'Y'
        }
        return value in ['N', 'NO', 'FALSE', '0'] ? 'N' : null
    }

    static boolean hasSourceTrace(GenericValue row) {
        return text(row.getString('sourceUrl')) != null &&
                text(row.getString('sourceExcerpt')) != null &&
                row.getTimestamp('sourceRetrievedDate') != null
    }

    static String ruleKey(String categoryCode, String marketCode, String ruleTypeId, String ruleCode,
                          String version) {
        return 'CP' + sha256Hex([categoryCode, marketCode, ruleTypeId, ruleCode, version].join('|'))
                .substring(0, 17)
    }

    static String evidenceKey(String ruleId, String productId, String categoryCode, String marketCode,
                              String evidenceType) {
        return 'CE' + sha256Hex([ruleId, productId ?: '', categoryCode, marketCode, evidenceType].join('|'))
                .substring(0, 17)
    }

    static String gateCheckKey(String channelId, String listingId, String productId, String categoryCode,
                               String marketCode, String requestId) {
        String nonce = requestId ?: UUID.randomUUID().toString()
        return 'CG' + sha256Hex([channelId ?: '', listingId ?: '', productId ?: '', categoryCode, marketCode,
                                 nonce].join('|')).substring(0, 17)
    }

    static Map buildWarning(String code, String message) {
        return [code: code, message: message]
    }

    static void writeAudit(Delegator delegator, String eventType, String targetType, String targetId,
                           String actor, Map detail) {
        try {
            delegator.makeValue('CarpaiSellerDataAudit', [
                    auditId: delegator.getNextSeqId('CarpaiSellerDataAudit'),
                    domain: 'COMPLIANCE',
                    eventType: eventType,
                    targetType: targetType,
                    targetId: targetId,
                    actor: actor ?: 'system',
                    detail: JsonOutput.toJson(detail ?: [:]),
                    createdDate: UtilDateTime.nowTimestamp()
            ]).create()
        } catch (Exception e) {
            Debug.logWarning(e, 'SellerComplianceSupport: 审计写入失败')
        }
    }

    /**
     * 合规规则创建的同体比较（R2）：预检查命中与唯一冲突回读后的获胜行都用同一口径判断，
     * 同体可幂等重放，异体返回 409。f 为 validateRuleInput 归一化后的字段 Map。
     */
    static boolean sameRulePayload(GenericValue existing, Map f) {
        if (existing == null || f == null) {
            return false
        }
        return existing.getString('ruleCode') == f.ruleCode &&
                existing.getString('version') == f.version &&
                existing.getString('categoryCode') == f.categoryCode &&
                existing.getString('marketCode') == f.marketCode &&
                existing.getString('ruleTypeId') == f.ruleTypeId &&
                existing.getString('title') == f.title &&
                existing.getString('requirement') == f.requirement &&
                existing.getString('requiredEvidence') == f.requiredEvidence &&
                existing.getString('mandatoryFlag') == f.mandatoryFlag &&
                decimalEquals(existing.getBigDecimal('estimatedCost'), (BigDecimal) f.estimatedCost) &&
                existing.getString('costCurrencyUomId') == f.costCurrencyUomId &&
                existing.getString('costNote') == f.costNote &&
                sameTimestamp(existing.getTimestamp('effectiveFrom'), (Timestamp) f.effectiveFrom) &&
                sameTimestamp(existing.getTimestamp('effectiveTo'), (Timestamp) f.effectiveTo) &&
                existing.getString('sourceUrl') == f.sourceUrl &&
                existing.getString('sourceExcerpt') == f.sourceExcerpt &&
                sameTimestamp(existing.getTimestamp('sourceRetrievedDate'), (Timestamp) f.sourceRetrievedDate) &&
                existing.getString('supersedesRuleId') == f.supersedesRuleId &&
                existing.getString('note') == f.note
    }

}
