package org.apache.carpai.bridge

import groovy.json.JsonSlurper
import java.math.RoundingMode
import java.security.MessageDigest
import java.sql.Timestamp
import java.text.SimpleDateFormat
import org.apache.ofbiz.entity.GenericValue

/**
 * P1a 利润瀑布通用常量与无状态工具。
 */
final class SellerProfitSupport {

    static final List<String> RATE_TYPES = ['PURCHASE', 'FIRST_LEG', 'DUTY', 'PAYMENT_FEE', 'COMMISSION',
                                             'LAST_MILE', 'RETURN_LOSS', 'WAREHOUSE', 'COMPLIANCE']
    static final List<String> REQUIRED_COMPONENTS = ['PURCHASE', 'FIRST_LEG', 'DUTY', 'PAYMENT_FEE',
                                                      'COMMISSION', 'LAST_MILE', 'RETURN_LOSS', 'WAREHOUSE']
    static final List<String> SCOPE_TYPES = ['PRODUCT_MKT_CH', 'PRODUCT_MKT', 'PRODUCT',
                                              'CATEGORY_MKT_CH', 'CATEGORY_MKT', 'CATEGORY']
    static final Map<String, Integer> SCOPE_LEVEL = ['PRODUCT_MKT_CH': 1, 'PRODUCT_MKT': 2, 'PRODUCT': 3,
                                                      'CATEGORY_MKT_CH': 4, 'CATEGORY_MKT': 5, 'CATEGORY': 6]
    static final List<String> CATEGORY_CODES = ['CONNECTED_VEHICLE', 'DRONE', 'UGV', 'TEXTILE']
    static final List<String> MARKET_CODES = ['US', 'EU', 'GB', 'JP', 'SEA', 'ME']
    static final List<String> CHANNEL_CODES = ['STOREFRONT', 'LIVE', 'PARK']
    static final List<String> SOURCE_TYPES = ['MANUAL', 'IMPORT', 'CONTRACT_QUOTE', 'PUBLIC_REF', 'FIXTURE']
    static final List<String> PERCENT_BASES = ['ITEM_AMOUNT', 'NET_REVENUE', 'DECLARED_VALUE']
    static final String CALC_VERSION = '2026-12-27.1'
    static final List<String> EU_COUNTRIES = ['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'SE', 'PL', 'PT', 'IE',
                                               'DK', 'FI', 'CZ', 'HU', 'RO', 'BG', 'GR', 'HR', 'SK', 'SI', 'LT',
                                               'LV', 'EE', 'LU', 'MT', 'CY']
    static final List<String> SEA_COUNTRIES = ['SG', 'MY', 'TH', 'VN', 'ID', 'PH', 'KH', 'LA', 'MM', 'BN']
    static final List<String> ME_COUNTRIES = ['AE', 'SA', 'QA', 'KW', 'OM', 'BH', 'IL', 'TR', 'EG', 'JO']

    private SellerProfitSupport() {
    }

    static Map ok(Object data, int httpStatus = 200) {
        return [data: data, code: 0, message: 'OK', httpResponseStatus: httpStatus]
    }

    static Map fail(int httpStatus, int code, String message) {
        return [data: null, code: code, message: message, httpResponseStatus: httpStatus]
    }

    static String text(Object value) {
        String textValue = value?.toString()?.trim()
        return textValue ?: null
    }

    static String upperOrNull(Object value) {
        String textValue = text(value)
        return textValue == null ? null : textValue.toUpperCase()
    }

    static boolean isCurrency(String value) {
        return value != null && value ==~ /^[A-Z]{3}$/
    }

    static BigDecimal scale2(BigDecimal value) {
        return value == null ? null : value.setScale(2, RoundingMode.HALF_UP)
    }

    static BigDecimal decimalOrNull(Object value) {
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

    static Timestamp parseDate(Object value) {
        String textValue = text(value)
        if (!textValue) {
            return null
        }
        Timestamp parsed = null
        try {
            parsed = Timestamp.valueOf(textValue.replace('T', ' ').replace('Z', '').take(19))
        } catch (Exception ignored) {
            parsed = null
        }
        return parsed
    }

    static boolean parseBool(Object value) {
        if (value == null) {
            return false
        }
        return value.toString().trim().toLowerCase() in ['true', 'y', '1', 'yes']
    }

    static Integer parseLimit(Object value, int defaultValue, int max) {
        if (value == null || value.toString().trim().isEmpty()) {
            return defaultValue
        }
        Integer result = null
        try {
            int parsed = new BigDecimal(value.toString().trim()).intValueExact()
            result = parsed < 1 ? 1 : Math.min(parsed, max)
        } catch (Exception ignored) {
            result = null
        }
        return result
    }

    static String sha256Hex(String input) {
        MessageDigest digest = MessageDigest.getInstance('SHA-256')
        byte[] bytes = digest.digest(input.getBytes('UTF-8'))
        StringBuilder builder = new StringBuilder()
        bytes.each { byte b -> builder.append(String.format(Locale.ROOT, '%02x', b & 0xff)) }
        return builder.toString()
    }

    static String canonicalDate(Timestamp value) {
        if (value == null) {
            return ''
        }
        return new SimpleDateFormat('yyyy-MM-dd\'T\'HH:mm:ss', Locale.ROOT).format(value)
    }

    static boolean sameTimestamp(Timestamp a, Timestamp b) {
        if (a == null && b == null) {
            return true
        }
        if (a == null || b == null) {
            return false
        }
        return a.time == b.time
    }

    static boolean decimalEquals(BigDecimal a, BigDecimal b) {
        if (a == null && b == null) {
            return true
        }
        if (a == null || b == null) {
            return false
        }
        return a == b
    }

    static boolean isEffective(GenericValue row, Timestamp asOf) {
        Timestamp from = row.getTimestamp('effectiveFrom')
        Timestamp to = row.getTimestamp('effectiveTo')
        return (from == null || !from.after(asOf)) && (to == null || to.after(asOf))
    }

    static int componentOrder(String componentTypeId) {
        int index = REQUIRED_COMPONENTS.indexOf(componentTypeId)
        if (index >= 0) {
            return index
        }
        return componentTypeId == 'COMPLIANCE' ? REQUIRED_COMPONENTS.size() : 99
    }

    static List<Map> parseMissingComponents(String json) {
        if (!json) {
            return []
        }
        try {
            Object parsed = new JsonSlurper().parseText(json)
            return parsed instanceof List ? (List<Map>) parsed : []
        } catch (Exception ignored) {
            return []
        }
    }

    static String mapCountryToMarket(String countryGeoId) {
        if (!countryGeoId) {
            return null
        }
        String country = countryGeoId.trim().toUpperCase()
        if (country == 'US') {
            return 'US'
        }
        if (country == 'GB' || country == 'UK') {
            return 'GB'
        }
        if (country == 'JP') {
            return 'JP'
        }
        if (country in EU_COUNTRIES) {
            return 'EU'
        }
        if (country in SEA_COUNTRIES) {
            return 'SEA'
        }
        return country in ME_COUNTRIES ? 'ME' : null
    }

    static Map costRateDocument(GenericValue row) {
        return [
                rateId: row.getString('rateId'),
                rateKey: row.getString('rateKey'),
                rateTypeId: row.getString('rateTypeId'),
                scopeType: row.getString('scopeType'),
                productId: row.getString('productId'),
                categoryCode: row.getString('categoryCode'),
                marketCode: row.getString('marketCode'),
                channelCode: row.getString('channelCode'),
                hsCode: row.getString('hsCode'),
                calcMethod: row.getString('calcMethod'),
                unitAmount: row.getBigDecimal('unitAmount'),
                percentRate: row.getBigDecimal('percentRate'),
                percentBase: row.getString('percentBase'),
                currencyUomId: row.getString('currencyUomId'),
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

    static Map fxRateDocument(GenericValue row) {
        return [
                fxRateId: row.getString('fxRateId'),
                fxKey: row.getString('fxKey'),
                fromCurrencyUomId: row.getString('fromCurrencyUomId'),
                toCurrencyUomId: row.getString('toCurrencyUomId'),
                conversionRate: row.getBigDecimal('conversionRate'),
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

    static Map snapshotDocument(GenericValue row, List<GenericValue> items) {
        return [
                landedCostId: row.getString('landedCostId'),
                orderId: row.getString('orderId'),
                orderItemSeqId: row.getString('orderItemSeqId'),
                productId: row.getString('productId'),
                storeId: row.getString('storeId'),
                channelCode: row.getString('channelCode'),
                marketCode: row.getString('marketCode'),
                quantity: row.getBigDecimal('quantity'),
                currencyUomId: row.getString('currencyUomId'),
                itemAmount: row.getBigDecimal('itemAmount'),
                discountAmount: row.getBigDecimal('discountAmount'),
                netRevenue: row.getBigDecimal('netRevenue'),
                totalCost: row.getBigDecimal('totalCost'),
                grossProfit: row.getBigDecimal('grossProfit'),
                grossMarginRate: row.getBigDecimal('grossMarginRate'),
                statusId: row.getString('statusId'),
                missingComponents: parseMissingComponents(row.getString('missingComponents')),
                calcVersion: row.getString('calcVersion'),
                computedAt: row.getTimestamp('computedAt')?.toString(),
                revision: row.getBigDecimal('revision'),
                idempotencyKey: row.getString('idempotencyKey'),
                createdByUserLogin: row.getString('createdByUserLogin'),
                createdDate: row.getTimestamp('createdDate')?.toString(),
                lastUpdated: row.getTimestamp('lastUpdated')?.toString(),
                items: items.collect { GenericValue item -> itemDocument(item) }
        ]
    }

    static Map itemDocument(GenericValue item) {
        return [
                costItemId: item.getString('costItemId'),
                landedCostId: item.getString('landedCostId'),
                orderId: item.getString('orderId'),
                orderItemSeqId: item.getString('orderItemSeqId'),
                componentTypeId: item.getString('componentTypeId'),
                rateId: item.getString('rateId'),
                rateKey: item.getString('rateKey'),
                calcMethod: item.getString('calcMethod'),
                percentBase: item.getString('percentBase'),
                unitAmount: item.getBigDecimal('unitAmount'),
                percentRate: item.getBigDecimal('percentRate'),
                basisAmount: item.getBigDecimal('basisAmount'),
                amount: item.getBigDecimal('amount'),
                currencyUomId: item.getString('currencyUomId'),
                fxRate: item.getBigDecimal('fxRate'),
                statusId: item.getString('statusId'),
                missingReason: item.getString('missingReason'),
                sourceType: item.getString('sourceType'),
                sourceRef: item.getString('sourceRef')
        ]
    }

}
