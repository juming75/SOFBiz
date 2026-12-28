package org.apache.carpai.bridge

import static org.apache.carpai.bridge.SellerProfitSupport.decimalOrNull
import static org.apache.carpai.bridge.SellerProfitSupport.sha256Hex
import static org.apache.carpai.bridge.SellerProfitSupport.text
import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import java.math.RoundingMode
import java.sql.Timestamp
import java.text.SimpleDateFormat
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilDateTime
import org.apache.ofbiz.entity.Delegator
import org.apache.ofbiz.entity.GenericValue

/**
 * P1b 海外仓备货通用常量、文档映射与纯工具。
 */
final class SellerStockingSupport {

    static final List<String> WAREHOUSE_TYPES = ['PLATFORM_OWNED', 'PLATFORM_PARTNER', 'THIRD_PARTY']
    static final List<String> PLATFORM_CODES = ['ALI', 'BYTE', 'EBAY', 'OTHER']
    static final List<String> PARAM_TYPES = ['LEAD_TIME_DAYS', 'TRANSIT_DAYS', 'MOQ', 'SAFETY_STOCK_DAYS',
                                             'REVIEW_CYCLE_DAYS', 'CAPITAL_COST_RATE', 'MIN_HISTORY_DAYS',
                                             'MIN_SAMPLE_ORDERS', 'GROWTH_LOOKBACK_DAYS']
    static final List<String> PARAM_SCOPE_TYPES = ['WAREHOUSE_PRODUCT', 'WAREHOUSE_CATEGORY', 'WAREHOUSE',
                                                    'CATEGORY', 'GLOBAL']
    static final List<String> REQUIRED_PARAMS = ['LEAD_TIME_DAYS', 'TRANSIT_DAYS', 'MOQ', 'SAFETY_STOCK_DAYS',
                                                 'REVIEW_CYCLE_DAYS', 'CAPITAL_COST_RATE']
    static final Map<String, Integer> PARAM_SCOPE_PRIORITY = ['WAREHOUSE_PRODUCT': 1, 'WAREHOUSE_CATEGORY': 2,
                                                               'WAREHOUSE': 3, 'CATEGORY': 4, 'GLOBAL': 5]
    static final List<String> INBOUND_STATUSES = ['OPEN', 'RECEIVED', 'CANCELLED']
    static final List<String> RULE_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED']
    static final List<String> ADVICE_TYPES = ['STOCK', 'DO_NOT_STOCK', 'TRIAL', 'INSUFFICIENT_DATA']
    static final List<String> DECISIONS = ['ADOPTED', 'ADJUSTED', 'REJECTED']
    static final List<String> RULE_NUMERIC_KEYS = ['minHistoryDays', 'minSampleOrders', 'trialMaxDailySales',
                                                   'trialMaxQty', 'trialDays', 'rangePct', 'minMarginRate',
                                                   'highTurnoverDays', 'negativeGrowthThreshold']
    static final List<String> WEIGHT_KEYS = ['demand', 'margin', 'turnover', 'return']

    static Map warehouseDocument(GenericValue row) {
        return [
                warehouseId: row.getString('warehouseId'),
                warehouseCode: row.getString('warehouseCode'),
                warehouseName: row.getString('warehouseName'),
                warehouseType: row.getString('warehouseType'),
                platformCode: row.getString('platformCode'),
                marketCode: row.getString('marketCode'),
                countryCode: row.getString('countryCode'),
                facilityId: row.getString('facilityId'),
                statusId: row.getString('statusId'),
                sourceType: row.getString('sourceType'),
                sourceRef: row.getString('sourceRef'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString()
        ]
    }

    static Map paramDocument(GenericValue row) {
        return [
                paramId: row.getString('paramId'),
                paramKey: row.getString('paramKey'),
                paramType: row.getString('paramType'),
                scopeType: row.getString('scopeType'),
                warehouseId: row.getString('warehouseId'),
                categoryCode: row.getString('categoryCode'),
                productId: row.getString('productId'),
                paramValue: row.getBigDecimal('paramValue'),
                effectiveFrom: row.getTimestamp('effectiveFrom')?.toString(),
                effectiveTo: row.getTimestamp('effectiveTo')?.toString(),
                statusId: row.getString('statusId'),
                sourceType: row.getString('sourceType'),
                sourceRef: row.getString('sourceRef'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString(),
                note: row.getString('note')
        ]
    }

    static Map inboundDocument(GenericValue row) {
        return [
                inboundId: row.getString('inboundId'),
                requestId: row.getString('requestId'),
                warehouseId: row.getString('warehouseId'),
                productId: row.getString('productId'),
                quantity: row.getBigDecimal('quantity'),
                etaDate: row.getTimestamp('etaDate')?.toString(),
                statusId: row.getString('statusId'),
                sourceType: row.getString('sourceType'),
                sourceRef: row.getString('sourceRef'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString()
        ]
    }

    static Map ruleDocument(GenericValue row) {
        return [
                ruleVersionId: row.getString('ruleVersionId'),
                name: row.getString('name'),
                statusId: row.getString('statusId'),
                effectiveFrom: row.getTimestamp('effectiveFrom')?.toString(),
                effectiveTo: row.getTimestamp('effectiveTo')?.toString(),
                configJson: row.getString('configJson'),
                config: parseJsonMap(row.getString('configJson')),
                configHash: row.getString('configHash'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                activatedBy: row.getString('activatedBy'),
                activatedDate: row.getTimestamp('activatedDate')?.toString(),
                note: row.getString('note')
        ]
    }

    static Map adviceDocument(GenericValue row) {
        return [
                adviceId: row.getString('adviceId'),
                adviceKey: row.getString('adviceKey'),
                batchId: row.getString('batchId'),
                ruleVersionId: row.getString('ruleVersionId'),
                warehouseId: row.getString('warehouseId'),
                productId: row.getString('productId'),
                categoryCode: row.getString('categoryCode'),
                marketCode: row.getString('marketCode'),
                adviceType: row.getString('adviceType'),
                qtyMin: row.getBigDecimal('qtyMin'),
                qtyMax: row.getBigDecimal('qtyMax'),
                reorderPoint: row.getBigDecimal('reorderPoint'),
                score: row.getBigDecimal('score'),
                reasons: parseJsonList(row.getString('reasons')),
                assumptions: parseJsonList(row.getString('assumptions')),
                gaps: parseJsonList(row.getString('gaps')),
                signalsSnapshot: parseJsonMap(row.getString('signalsSnapshot')),
                dataAsOf: row.getTimestamp('dataAsOf')?.toString(),
                asOfDate: row.getString('asOfDate'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString()
        ]
    }

    static Map confirmationDocument(GenericValue row) {
        return [
                confirmationId: row.getString('confirmationId'),
                adviceId: row.getString('adviceId'),
                decision: row.getString('decision'),
                confirmedQtyMin: row.getBigDecimal('confirmedQtyMin'),
                confirmedQtyMax: row.getBigDecimal('confirmedQtyMax'),
                confirmedBy: row.getString('confirmedBy'),
                confirmedAt: row.getTimestamp('confirmedAt')?.toString(),
                idempotencyKey: row.getString('idempotencyKey'),
                note: row.getString('note')
        ]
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

    static List parseJsonList(String json) {
        if (!json) {
            return []
        }
        try {
            Object parsed = new JsonSlurper().parseText(json)
            return parsed instanceof List ? (List) parsed : []
        } catch (Exception ignored) {
            return []
        }
    }

    static String canonicalJson(Object value) {
        return JsonOutput.toJson(sortValue(value))
    }

    static String validateRuleConfig(Object parsed) {
        if (!(parsed instanceof Map)) {
            return 'configJson 必须为 JSON 对象'
        }
        Map config = (Map) parsed
        for (String key : RULE_NUMERIC_KEYS) {
            if (!config.containsKey(key) || decimalOrNull(config[key]) == null) {
                return "configJson 缺少或非法数值字段: ${key}"
            }
        }
        if (configDecimal(config, 'minHistoryDays').signum() <= 0) {
            return 'minHistoryDays 必须大于 0'
        }
        if (configDecimal(config, 'minSampleOrders').signum() <= 0) {
            return 'minSampleOrders 必须大于 0'
        }
        if (configDecimal(config, 'trialMaxDailySales').signum() < 0) {
            return 'trialMaxDailySales 不能为负'
        }
        if (configDecimal(config, 'trialMaxQty').signum() <= 0) {
            return 'trialMaxQty 必须大于 0'
        }
        if (configDecimal(config, 'trialDays').signum() <= 0) {
            return 'trialDays 必须大于 0'
        }
        BigDecimal rangePct = configDecimal(config, 'rangePct')
        if (rangePct.signum() < 0 || rangePct >= BigDecimal.ONE) {
            return 'rangePct 必须在 [0,1) 区间'
        }
        BigDecimal minMarginRate = configDecimal(config, 'minMarginRate')
        if (minMarginRate.signum() < 0 || minMarginRate > BigDecimal.ONE) {
            return 'minMarginRate 必须在 [0,1] 区间'
        }
        if (configDecimal(config, 'highTurnoverDays').signum() <= 0) {
            return 'highTurnoverDays 必须大于 0'
        }
        BigDecimal negativeGrowth = configDecimal(config, 'negativeGrowthThreshold')
        if (negativeGrowth.signum() > 0 || negativeGrowth < -BigDecimal.ONE) {
            return 'negativeGrowthThreshold 必须在 [-1,0] 区间'
        }
        Object rawWeights = config.weights
        if (!(rawWeights instanceof Map)) {
            return 'configJson.weights 必须为对象'
        }
        Map weights = (Map) rawWeights
        BigDecimal weightSum = BigDecimal.ZERO
        for (String key : WEIGHT_KEYS) {
            BigDecimal value = decimalOrNull(weights[key])
            if (value == null || value.signum() < 0) {
                return "weights.${key} 必须为非负数值"
            }
            weightSum = weightSum.add(value)
        }
        return weightSum.signum() > 0 ? null : 'weights 权重之和必须大于 0'
    }

    static BigDecimal configDecimal(Map config, String key) {
        return decimalOrNull(config[key])
    }

    static Map<String, BigDecimal> weightsMap(Map config) {
        Map raw = config.weights instanceof Map ? (Map) config.weights : [:]
        Map<String, BigDecimal> weights = [:]
        for (String key : WEIGHT_KEYS) {
            weights[key] = decimalOrNull(raw[key]) ?: BigDecimal.ZERO
        }
        return weights
    }

    static Timestamp parseDateOnly(Object value) {
        String textValue = text(value)
        if (textValue == null || !(textValue ==~ /^\d{4}-\d{2}-\d{2}$/)) {
            return null
        }
        Timestamp parsed = null
        try {
            parsed = Timestamp.valueOf("${textValue} 00:00:00")
        } catch (Exception ignored) {
            parsed = null
        }
        return parsed
    }

    static String formatDateOnly(Timestamp value) {
        return value == null ? null : new SimpleDateFormat('yyyy-MM-dd', Locale.ROOT).format(value)
    }

    static Timestamp endOfDay(Timestamp dateStart) {
        return new Timestamp(dateStart.time + 86399000L)
    }

    static BigDecimal ceilQty(BigDecimal value) {
        return value == null ? null : value.setScale(0, RoundingMode.CEILING)
    }

    static BigDecimal roundUpMoq(BigDecimal value, BigDecimal moq) {
        if (value == null) {
            return null
        }
        if (moq == null || moq.signum() <= 0) {
            return value
        }
        return value.divide(moq, 0, RoundingMode.CEILING) * moq
    }

    static BigDecimal clamp(BigDecimal value, BigDecimal min, BigDecimal max) {
        if (value == null) {
            return min
        }
        if (value < min) {
            return min
        }
        return value > max ? max : value
    }

    static BigDecimal scale6(BigDecimal value) {
        return value == null ? null : value.setScale(6, RoundingMode.HALF_UP)
    }

    static String canonicalQty(BigDecimal value) {
        return value == null ? '' : value.stripTrailingZeros().toPlainString()
    }

    static String signalsHash(Map signals) {
        return sha256Hex(canonicalJson(signals)).substring(0, 32)
    }

    static String adviceKey(String ruleVersionId, String warehouseId, String productId, String asOfDate,
                            String signalsHash) {
        return 'SA' + sha256Hex([ruleVersionId, warehouseId, productId, asOfDate, signalsHash].join('|'))
                .substring(0, 17)
    }

    static String paramKey(String paramType, String scopeType, String warehouseId, String categoryCode,
                           String productId, String effectiveFrom) {
        return 'SP' + sha256Hex([paramType, scopeType, warehouseId ?: '', categoryCode ?: '', productId ?: '',
                                 effectiveFrom].join('|')).substring(0, 17)
    }

    static Map buildGap(String paramType, String scopeType, String warehouseId, String categoryCode,
                        String productId, String reason) {
        return [paramType: paramType, scopeType: scopeType, warehouseId: warehouseId, categoryCode: categoryCode,
                productId: productId, reason: reason]
    }

    static List<Map> dedupeGaps(List<Map> gaps) {
        Map<String, Map> unique = [:]
        for (Map gap : gaps) {
            unique["${gap.paramType}|${gap.reason}"] = gap
        }
        return unique.values().asList()
    }

    static void writeAudit(Delegator delegator, String eventType, String targetType, String targetId,
                           String actor, Map detail) {
        try {
            delegator.makeValue('CarpaiSellerDataAudit', [
                    auditId: delegator.getNextSeqId('CarpaiSellerDataAudit'),
                    domain: 'STOCKING',
                    eventType: eventType,
                    targetType: targetType,
                    targetId: targetId,
                    actor: actor ?: 'system',
                    detail: JsonOutput.toJson(detail ?: [:]),
                    createdDate: UtilDateTime.nowTimestamp()
            ]).create()
        } catch (Exception e) {
            Debug.logWarning(e, 'SellerStockingSupport: 审计写入失败')
        }
    }

    private static Object sortValue(Object value) {
        if (value instanceof Map) {
            Map sorted = new TreeMap()
            ((Map) value).each { Object key, Object item ->
                sorted[String.valueOf(key)] = sortValue(item)
            }
            return sorted
        }
        if (value instanceof List) {
            return ((List) value).collect { Object item -> sortValue(item) }
        }
        return value
    }

}
