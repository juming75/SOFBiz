/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
package org.apache.carpai.bridge.test

import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import java.nio.charset.StandardCharsets

/**
 * 园区桥 4 个端点的入站鉴权回归（安全缺口修复验收）：
 * 1) 读端点 /content/website、/store/{storeId}/products：缺 Bearer token / 坏签名 / 过期 / 篡改 /
 *    合法 token 200 / secret 未配置 503；
 * 2) 写端点 /publish-hook、/receive-site：缺签名头 / 坏签名 / 时间窗外 / 合法签名放行 /
 *    secret 未配置 503；
 * 3) 内部通道：__internal 标记（ECA → carpaiPublishOnContentCommit 链路）免签不受影响。
 * 测试凭证由 setPropertyValueInMemory 注入，不依赖本地 carpai-bridge.properties；
 * 测试事务由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiParkAuthTests implements JupiterTestHelper {

    private static final String API_SECRET = 'ut_park_api_secret_0987654321'
    private static final String WEBHOOK_SECRET = 'ut_park_webhook_secret_0987654321'
    private static final String STORE_ID = 'UT_PARK_STORE'

    private static boolean configReady = false

    private void ensureConfig() {
        if (configReady) return
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.key', 'ut_park_api_key')
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.secret', API_SECRET)
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.webhook.secret', WEBHOOK_SECRET)
        // 发布幂等缓存关掉，避免用例间互相干扰
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.publish-dedupe-ttl-sec', '0')
        configReady = true
    }

    private void ensureStore() {
        if (org.apache.ofbiz.entity.util.EntityQuery.use(getDelegator())
                .from('ProductStore').where('productStoreId', STORE_ID).queryOne() == null) {
            // payToPartyId 有外键到 Party，先保障主体存在
            if (org.apache.ofbiz.entity.util.EntityQuery.use(getDelegator())
                    .from('Party').where('partyId', 'UT_PARK_PARTY').queryOne() == null) {
                getDelegator().create('Party', [partyId: 'UT_PARK_PARTY', partyTypeId: 'PARTY_GROUP'])
            }
            getDelegator().create('ProductStore', [
                    productStoreId: STORE_ID,
                    storeName     : 'UT 园区鉴权店铺',
                    payToPartyId  : 'UT_PARK_PARTY',
            ])
        }
    }

    private Map runService(String name, Map fields) {
        ensureConfig()
        return getDispatcher().runSync(name, new HashMap(fields))
    }

    // ── 读端点：HS256 Bearer token ──────────────────────────────────────

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    private static String hs256(String signingInput, String secret) {
        def mac = Mac.getInstance('HmacSHA256')
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
        return base64Url(mac.doFinal(signingInput.getBytes(StandardCharsets.UTF_8)))
    }

    /** 构造与 carpaiAuthToken 同构的 HS256 JWT（exp 可偏移，用于过期用例） */
    private static String makeToken(String secret, long expOffsetSec = 3600L, String alg = 'HS256') {
        long now = System.currentTimeMillis() / 1000L
        Map payload = [iss: 'ut-test', sub: 'park-platform', iat: now, exp: now + expOffsetSec,
                       jti: UUID.randomUUID().toString()]
        String headerB64 = base64Url(('{"alg":"' + alg + '","typ":"JWT"}').getBytes(StandardCharsets.UTF_8))
        String payloadB64 = base64Url(new groovy.json.JsonBuilder(payload).toString().getBytes(StandardCharsets.UTF_8))
        return "${headerB64}.${payloadB64}.${hs256("${headerB64}.${payloadB64}", secret)}"
    }

    @Test
    void readEndpointsRequireBearerToken() {
        ensureStore()

        // 1. 无 Authorization 头 → 401
        Map r1 = runService('carpaiGetWebsite', [storeId: STORE_ID])
        assert r1.success == false && r1.httpResponseStatus == 401 && r1.code == 40101: "无 token 应 401: ${r1}"

        // 2. 错误签名 → 401
        Map r2 = runService('carpaiListStoreProducts',
                [storeId: STORE_ID, Authorization: "Bearer ${makeToken('wrong_secret_1234567890')}"])
        assert r2.success == false && r2.httpResponseStatus == 401 && r2.code == 40101: "坏签名应 401: ${r2}"

        // 3. 过期 token → 401/40102
        Map r3 = runService('carpaiGetWebsite',
                [storeId: STORE_ID, Authorization: "Bearer ${makeToken(API_SECRET, -120L)}"])
        assert r3.success == false && r3.httpResponseStatus == 401 && r3.code == 40102: "过期 token 应 40102: ${r3}"

        // 4. 非 HS256 算法 → 401
        Map r4 = runService('carpaiGetWebsite',
                [storeId: STORE_ID, Authorization: "Bearer ${makeToken(API_SECRET, 3600L, 'none')}"])
        assert r4.success == false && r4.httpResponseStatus == 401: "非 HS256 应拒绝: ${r4}"

        // 5. 篡改 payload（签名不匹配）→ 401
        String valid = makeToken(API_SECRET)
        String[] parts = valid.split('\\.')
        String forgedPayload = base64Url('{"sub":"park-platform","exp":99999999999}'.getBytes(StandardCharsets.UTF_8))
        Map r5 = runService('carpaiGetWebsite',
                [storeId: STORE_ID, Authorization: "Bearer ${parts[0]}.${forgedPayload}.${parts[2]}"])
        assert r5.success == false && r5.httpResponseStatus == 401: "篡改 payload 应拒绝: ${r5}"

        // 6. 合法 token → 200
        Map r6 = runService('carpaiGetWebsite', [storeId: STORE_ID, Authorization: "Bearer ${makeToken(API_SECRET)}"])
        assert r6.success == true && r6.httpResponseStatus == 200: "合法 token 应 200: ${r6.message}"

        // 7. 小写 authorization 头（REST 层实际大小写不定）同样放行
        Map r7 = runService('carpaiListStoreProducts',
                [storeId: STORE_ID, authorization: "Bearer ${makeToken(API_SECRET)}"])
        assert r7.success == true: "小写头应放行: ${r7.message}"
    }

    @Test
    void readEndpointsFailClosedWhenSecretMissing() {
        ensureStore()
        ensureConfig()
        String backup = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.api.secret')
        try {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.secret', '')
            // readConfig 对空值会回退环境变量 CARPAI_API_SECRET；测试进程未设置该变量
            Map r = runService('carpaiGetWebsite',
                    [storeId: STORE_ID, Authorization: "Bearer ${makeToken(API_SECRET)}"])
            assert r.success == false && r.httpResponseStatus == 503 && r.code == 50301: "secret 未配置应 503: ${r}"
        } finally {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.secret', backup)
        }
    }

    // ── 写端点：HMAC 签名 ──────────────────────────────────────────────

    private static String hmacHex(String body, String ts, String secret) {
        def mac = Mac.getInstance('HmacSHA256')
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
        mac.update(body.getBytes(StandardCharsets.UTF_8))
        mac.update(ts.getBytes(StandardCharsets.UTF_8))
        return mac.doFinal().encodeHex().toString()
    }

    @Test
    void writeEndpointsRequireHmacSignature() {
        ensureStore()
        String ts = String.valueOf(System.currentTimeMillis())

        // 1. 缺签名头 → 401
        Map r1 = runService('carpaiReceiveSite', [store_id: STORE_ID, body: '{}'])
        assert r1.success == false && r1.httpResponseStatus == 401 && r1.code == 40101: "缺签名应 401: ${r1}"

        // 2. 错误签名 → 401
        Map r2 = runService('carpaiReceiveSite', [
                store_id: STORE_ID, body: '{"store_id":"' + STORE_ID + '"}',
                'X-Signature': 'sha256=' + hmacHex('{"store_id":"' + STORE_ID + '"}', ts, 'wrong_secret_1234567890'),
                'X-Timestamp': ts])
        assert r2.success == false && r2.httpResponseStatus == 401: "坏签名应 401: ${r2}"

        // 3. 时间窗外 → 401
        String oldTs = String.valueOf(System.currentTimeMillis() - 600_000L)
        String body = '{"store_id":"' + STORE_ID + '"}'
        Map r3 = runService('carpaiReceiveSite', [
                store_id: STORE_ID, body: body,
                'X-Signature': 'sha256=' + hmacHex(body, oldTs, WEBHOOK_SECRET),
                'X-Timestamp': oldTs])
        assert r3.success == false && r3.httpResponseStatus == 401: "过期时间戳应 401: ${r3}"

        // 4. 合法签名 → 放行（receive-site 走完整写入链路，200）
        Map r4 = runService('carpaiReceiveSite', [
                store_id: STORE_ID, body: body,
                'X-Signature': 'sha256=' + hmacHex(body, ts, WEBHOOK_SECRET),
                'X-Timestamp': ts])
        assert r4.success == true && r4.httpResponseStatus == 200: "合法签名应 200: ${r4.message}"

        // 5. publish-hook 缺签名 → 401（不发真实 webhook，鉴权先失败）
        Map r5 = runService('carpaiPublishToPark', [storeId: STORE_ID])
        assert r5.success == false && r5.httpResponseStatus == 401: "publish-hook 缺签名应 401: ${r5}"

        // 6. publish-hook 坏签名 → 401
        Map r6 = runService('carpaiPublishToPark', [
                storeId: STORE_ID,
                'X-Signature': 'sha256=deadbeef', 'X-Timestamp': ts])
        assert r6.success == false && r6.httpResponseStatus == 401: "publish-hook 坏签名应 401: ${r6}"
    }

    @Test
    void writeEndpointsFailClosedWhenSecretMissing() {
        ensureConfig()
        String backup = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.park.webhook.secret')
        try {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.webhook.secret', '')
            String ts = String.valueOf(System.currentTimeMillis())
            Map r = runService('carpaiReceiveSite', [
                    store_id: STORE_ID, body: '{}',
                    'X-Signature': 'sha256=whatever', 'X-Timestamp': ts])
            assert r.success == false && r.httpResponseStatus == 503 && r.code == 50301: "secret 未配置应 503: ${r}"
        } finally {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.webhook.secret', backup)
        }
    }

    @Test
    void internalEcaChannelBypassesInboundSignature() {
        // ECA 内部通道（carpaiPublishOnContentCommit → carpaiPublishToPark，__internal=true）
        // 不做入站验签：无 contentId 时应在业务校验处返回，而非 401。
        // carpaiPublishOnContentCommit 是 auth="true" 服务，dispatcher 直调需带登录态。
        Map r = runService('carpaiPublishOnContentCommit', [userLogin: getUserLogin('admin')])
        assert r.success == true && r.data?.skipped == true: "内部 ECA 通道不应被鉴权拦截: ${r}"
    }
}