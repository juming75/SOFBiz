/*
 * CarpAI MES 集成共享工具（静态方法，供 CarpaiMesServices.groovy 脚本调用）。
 *
 * 契约依据：docs/mes-contract-extracted.txt（OFBiz ↔ MES 接口契约 v1.0）
 *   - 签名：signing_string = METHOD \n PATH \n X-Timestamp \n X-Nonce \n SHA256(body)
 *           signature = BASE64(HMAC_SHA256(secret, signing_string))（标准 Base64）
 *   - SHA256(body)：小写 hex；body 为空时对空串取摘要
 *   - 时间窗 ±300s（unix 秒）；Nonce 进程内 UtilCache 防重放（TTL 600s）
 *   - 入站 PATH 以 /rest/carpai/mes/v1 为前缀（物理路径），映射见 contracts/mappings/mes-integration.md
 *   - 出站 PATH 以 carpai.mes.endpoint（需含 /api/v1）的 path 部分为前缀
 */
package org.apache.carpai.bridge

import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.base.util.cache.UtilCache
import org.apache.ofbiz.entity.GenericValue

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.sql.Timestamp

class CarpaiMesSupport {

    static final String MODULE = 'CarpaiMesServices'
    static final String PATH_PREFIX = '/rest/carpai/mes/v1'
    static final long TIME_WINDOW_SECONDS = 300L
    static final String NONCE_CACHE_NAME = 'carpai.mes.nonce'

    static final Set<String> INSPECTION_TYPES = ['IQC', 'IPQC', 'OQC', 'FCT'] as Set
    static final Set<String> QUALITY_RESULTS = ['PASS', 'FAIL', 'REWORK'] as Set
    static final Set<String> WEBHOOK_EVENT_TYPES = [
            'wo.completion.reported', 'wo.time.reported', 'quality.result.captured',
            'material.consumed', 'wo.status.changed', 'sn.traced'] as Set
    static final Set<String> MES_WO_STATUSES = [
            'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD', 'SCRAPPED'] as Set
    static final Set<String> REPORT_TYPES = ['COMPLETION', 'TIME', 'QUALITY', 'CONSUMPTION'] as Set

    // WorkEffort.currentStatusId(WEPR_*) → MES 侧工单状态（归档 mesStatus / 回传映射）
    static final Map MES_STATUS_BY_WEPR = [
            'WEPR_PLANNING'   : 'RELEASED',
            'WEPR_IN_PROGRESS': 'IN_PROGRESS',
            'WEPR_COMPLETE'   : 'COMPLETED',
            'WEPR_ON_HOLD'    : 'ON_HOLD',
            'WEPR_CANCELLED'  : 'SCRAPPED',
    ]
    // WorkEffort.currentStatusId(WEPR_*) → 契约 §7 的 OFBiz statusId 词表（下发报文 statusId）
    static final Map CONTRACT_STATUS_BY_WEPR = [
            'WEPR_PLANNING'   : 'PRODUCTION_PLAN_DUE',
            'WEPR_IN_PROGRESS': 'PRODUCTION_IN_PROCESS',
            'WEPR_COMPLETE'   : 'PRODUCTION_DONE',
            'WEPR_ON_HOLD'    : 'PRODUCTION_HOLD',
            'WEPR_CANCELLED'  : 'PRODUCTION_SCRAP',
    ]

    private CarpaiMesSupport() {
    }

    /** 安全读配置：环境变量 > properties > fallback；__ENV__XXX 占位符走环境变量。 */
    static String readConfig(String key, String fallback = '') {
        String raw = UtilProperties.getPropertyValue('carpai-bridge', key)
        if (raw && raw.startsWith('__ENV__')) {
            String envVal = System.getenv(raw.substring(7))
            return envVal ?: fallback
        }
        if (!raw || raw.trim().isEmpty()) {
            String envVal = System.getenv(key.toUpperCase().replace('.', '_'))
            return envVal ?: fallback
        }
        return raw
    }

    /** 常量时间字符串比较（防时序攻击）。 */
    static boolean constantTimeEq(String a, String b) {
        if (a == null || b == null) return a == b
        if (a.length() != b.length()) return false
        int result = 0
        for (int i = 0; i < a.length(); i++) {
            result |= ((int) a.charAt(i)) ^ ((int) b.charAt(i))
        }
        return result == 0
    }

    /** SHA-256 小写 hex 摘要。 */
    static String sha256Hex(String text) {
        byte[] digest = MessageDigest.getInstance('SHA-256').digest((text ?: '').getBytes(StandardCharsets.UTF_8))
        return digest.encodeHex().toString()
    }

    /** HMAC-SHA256 → 标准 Base64（契约 §2.2）。 */
    static String hmacSha256Base64(String secret, String data) {
        Mac mac = Mac.getInstance('HmacSHA256')
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
        return Base64.getEncoder().encodeToString(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)))
    }

    /** 按请求头实际大小写取值：先 canonical，再全小写。 */
    static String headerVal(Map parameters, String canonical) {
        String v = parameters?.get(canonical)
        if (v == null) v = parameters?.get(canonical.toLowerCase())
        return v ?: null
    }

    /**
     * MES-TENANT-1 凭据解析（两段式）：
     *   ① X-Api-Key 命中 CarpaiMesCredential（ACTIVE）→ [partyId, secret, source=TENANT, credential]；
     *   ② 未命中且凭据表无任何 ACTIVE 行 → 回落实例级 carpai.mes.api.key/secret（source=INSTANCE，兼容期）；
     *   ③ 未命中但凭据表存在 ACTIVE 行 → 全局 Key 失效（fail-safe 迁移，防旧 Key 静默通行）。
     * 异常（如凭据表未建）按 [ok:false, reason: CREDENTIAL_STORE_ERROR] 由脚本映射 500；不静默回落，防绕过。
     */
    static Map resolveCredential(delegator, String apiKey) {
        try {
            def activeExists = org.apache.ofbiz.entity.util.EntityQuery.use(delegator)
                    .from('CarpaiMesCredential').where('statusId', 'ACTIVE').queryFirst()
            def credential = org.apache.ofbiz.entity.util.EntityQuery.use(delegator)
                    .from('CarpaiMesCredential').where('apiKey', apiKey, 'statusId', 'ACTIVE').queryOne()
            if (credential != null) {
                String secret = credential.getString('apiSecret')
                if (!secret) {
                    return [ok: false, reason: 'CREDENTIALS_MISSING']
                }
                return [ok: true, partyId: credential.getString('partyId'), secret: secret,
                        source: 'TENANT', credential: credential]
            }
            if (activeExists != null) {
                // 租户凭据模式已启用：实例级 Key 不再匹配（40107，message 提示切换）
                return [ok: false, reason: 'API_KEY_MISMATCH', tenantModeEnabled: true]
            }
            String instanceKey = readConfig('carpai.mes.api.key')
            String instanceSecret = readConfig('carpai.mes.api.secret')
            if (!instanceKey || !instanceSecret) {
                Debug.logError('carpai.mes.api.key / carpai.mes.api.secret 未配置，MES 请求被拒绝（fail-closed）', MODULE)
                return [ok: false, reason: 'CREDENTIALS_MISSING']
            }
            if (!constantTimeEq(apiKey, instanceKey)) {
                return [ok: false, reason: 'API_KEY_MISMATCH']
            }
            return [ok: true, partyId: null, secret: instanceSecret, source: 'INSTANCE', credential: null]
        } catch (Exception e) {
            // 凭据表不可用（未建表/DB 故障）：fail-closed，不得静默回落实例级绕过租户隔离
            Debug.logError(e, 'CarpaiMesSupport#resolveCredential 凭据表查询异常，MES 请求被拒绝', MODULE)
            return [ok: false, reason: 'CREDENTIAL_STORE_ERROR']
        }
    }

    /**
     * 入站鉴权（租户凭据/实例级 + HMAC 签名 + 时间窗 + Nonce 防重放）。
     * 返回 [ok: true, apiKey, partyId, source, credential] 或 [ok: false, reason, ...]；
     * reason 由脚本映射为 40107（CREDENTIAL_STORE_ERROR 映射 500/50001）。
     */
    static Map verifyInboundAuth(delegator, Map parameters, String method, String path) {
        String apiKey = headerVal(parameters, 'X-Api-Key')
        String signature = headerVal(parameters, 'X-Signature')
        String ts = headerVal(parameters, 'X-Timestamp')
        String nonce = headerVal(parameters, 'X-Nonce')
        if (!apiKey || !signature || !ts || !nonce) {
            return [ok: false, reason: 'MISSING_AUTH_HEADERS']
        }
        Map credential = resolveCredential(delegator, apiKey)
        if (!credential.ok) {
            return credential
        }
        String expectedSecret = credential.secret as String
        long tsVal
        try {
            tsVal = Long.parseLong(ts.trim())
        } catch (NumberFormatException e) {
            return [ok: false, reason: 'BAD_TIMESTAMP']
        }
        long now = System.currentTimeMillis() / 1000L
        if (Math.abs(now - tsVal) > TIME_WINDOW_SECONDS) {
            return [ok: false, reason: 'TIMESTAMP_OUT_OF_WINDOW']
        }
        String rawBody = (parameters?.get('body') instanceof String) ? parameters.get('body') : (parameters?.get('body')?.toString() ?: '')
        String signingString = method + '\n' + path + '\n' + ts.trim() + '\n' + nonce + '\n' + sha256Hex(rawBody)
        String expectedSig = hmacSha256Base64(expectedSecret, signingString)
        if (!constantTimeEq(signature, expectedSig)) {
            return [ok: false, reason: 'SIGNATURE_MISMATCH']
        }
        // Nonce 防重放：签名通过后才登记（TTL 覆盖 2 倍时间窗）
        UtilCache nonceCache = UtilCache.getOrCreateUtilCache(NONCE_CACHE_NAME, 600000, 600000, 0L, false)
        String nonceKey = apiKey + ':' + nonce
        synchronized (nonceCache) {
            if (nonceCache.get(nonceKey) != null) {
                return [ok: false, reason: 'NONCE_REPLAY']
            }
            nonceCache.put(nonceKey, System.currentTimeMillis().toString())
        }
        return [ok: true, apiKey: apiKey, partyId: credential.partyId,
                source: credential.source, credential: credential.credential]
    }

    /** ISO-8601 时间（2027-01-04T17:20:00+08:00）或日期（2027-01-02，按东八区零点）→ Timestamp。 */
    static Timestamp parseMesTimestamp(String value) {
        if (!value) return null
        String v = value.trim()
        try {
            return Timestamp.from(OffsetDateTime.parse(v).toInstant())
        } catch (Exception ignore) {
            // 继续按日期解析
        }
        try {
            return Timestamp.from(LocalDate.parse(v).atStartOfDay(ZoneOffset.ofHours(8)).toInstant())
        } catch (Exception ignore) {
            throw new IllegalArgumentException("无法解析时间（应为 ISO-8601）: ${value}")
        }
    }

    /** Timestamp → 契约 ISO-8601 东八区字符串。 */
    static String formatMesTimestamp(Timestamp ts) {
        if (ts == null) return null
        return OffsetDateTime.ofInstant(ts.toInstant(), ZoneOffset.ofHours(8))
                .format(java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME)
    }

    static String weprToMesStatus(String statusId) {
        return MES_STATUS_BY_WEPR.getOrDefault(statusId, 'RELEASED')
    }

    static String weprToContractStatus(String statusId) {
        return CONTRACT_STATUS_BY_WEPR.getOrDefault(statusId, 'PRODUCTION_PLAN_DUE')
    }

    static BigDecimal toBigDecimal(Object value) {
        if (value == null) return null
        if (value instanceof BigDecimal) return (BigDecimal) value
        if (value instanceof Number) return new BigDecimal(value.toString())
        String s = value.toString().trim()
        if (s.isEmpty()) return null
        return new BigDecimal(s)
    }

    /**
     * 出站调用 MES REST（契约 §3）：对 (endpoint 的 path 前缀 + path) 做 HMAC 签名。
     * tenantCredential 非空（MES-TENANT-1）：用租户凭据行的 endpoint/apiKey/apiSecret 出站；
     * 为空则回落实例级配置（现状行为）。endpoint/凭证缺失 → [ok:false, failClosed:true]（50205）。
     */
    static Map callMesApi(String method, String path, Object bodyObj, String idempotencyKey,
                          GenericValue tenantCredential = null) {
        String endpoint = tenantCredential?.getString('endpoint') ?: readConfig('carpai.mes.endpoint')
        if (!endpoint) {
            return [ok: false, failClosed: true, reason: 'ENDPOINT_MISSING']
        }
        String apiKey = tenantCredential?.getString('apiKey') ?: readConfig('carpai.mes.api.key')
        String secret = tenantCredential?.getString('apiSecret') ?: readConfig('carpai.mes.api.secret')
        if (!apiKey || !secret) {
            return [ok: false, failClosed: true, reason: 'CREDENTIALS_MISSING']
        }
        String bodyJson = bodyObj == null ? '' : JsonOutput.toJson(bodyObj)
        URI base = new URI(endpoint)
        String basePath = base.getPath() ?: ''
        String signPath = basePath + path
        String urlStr = endpoint.replaceAll('/+$', '') + path
        String ts = String.valueOf(System.currentTimeMillis().intdiv(1000L))
        String nonce = UUID.randomUUID().toString()
        String signingString = method + '\n' + signPath + '\n' + ts + '\n' + nonce + '\n' + sha256Hex(bodyJson)
        String signature = hmacSha256Base64(secret, signingString)
        HttpURLConnection conn = null
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection()
            conn.setRequestMethod(method)
            conn.setConnectTimeout(5000)
            conn.setReadTimeout(8000)
            conn.setRequestProperty('Content-Type', 'application/json; charset=utf-8')
            conn.setRequestProperty('Accept', 'application/json')
            conn.setRequestProperty('X-Api-Key', apiKey)
            conn.setRequestProperty('X-Timestamp', ts)
            conn.setRequestProperty('X-Nonce', nonce)
            conn.setRequestProperty('X-Signature', signature)
            if (idempotencyKey) {
                conn.setRequestProperty('Idempotency-Key', idempotencyKey)
            }
            if (bodyJson) {
                conn.setDoOutput(true)
                conn.getOutputStream().withCloseable { OutputStream os ->
                    os.write(bodyJson.getBytes(StandardCharsets.UTF_8))
                    os.flush()
                }
            }
            int status = conn.getResponseCode()
            InputStream stream = status < 400 ? conn.getInputStream() : conn.getErrorStream()
            String responseText = ''
            if (stream != null) {
                responseText = stream.getText(StandardCharsets.UTF_8.name())
            }
            Object parsed = responseText ? new JsonSlurper().parseText(responseText) : null
            return [ok: true, httpStatus: status, body: (parsed instanceof Map) ? parsed : [:], raw: responseText]
        } catch (Exception e) {
            Debug.logError("调用 MES 失败 ${urlStr}: ${e.message}", MODULE)
            return [ok: false, reason: 'IO_ERROR', raw: e.message]
        } finally {
            conn?.disconnect()
        }
    }
}
