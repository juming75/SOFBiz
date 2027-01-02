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

import static org.junit.jupiter.api.Assertions.assertThrows

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.base.util.UtilValidate
import org.apache.ofbiz.entity.util.EntityQuery
import org.apache.ofbiz.service.ServiceAuthException
import org.apache.ofbiz.testtools.JunitJupiterTest
import org.apache.ofbiz.testtools.JupiterTestHelper
import org.junit.jupiter.api.Test

/**
 * 园区桥 4 个端点的入站鉴权回归（安全缺口修复验收）：
 * 1) 读端点 /content/website、/store/{storeId}/products：缺 Bearer token / 坏签名 / 过期 / 篡改 /
 *    合法 token 200 / secret 未配置 503；
 * 2) 写入端点 /receive-site（园区平台侧回推）：缺签名头 / 坏签名 / 时间窗外 / 合法签名放行 /
 *    secret 未配置 503；
 * 3) 发布端点 /publish-hook（carpaiPublishToPark）：会话门禁（servicedef auth="true"）——
 *    匿名直调由 dispatcher 抛 ServiceAuthException（进不了服务体）；携带合法 userLogin 放行
 *    （webhook 指向死端口，鉴权通过后的投递失败即证明已过会话门禁）；
 * 4) 内部通道：ECA（carpaiPublishOnContentCommit → runSync 透传 userLogin）免 REST 鉴权不受影响。
 * 测试凭证由 setPropertyValueInMemory 注入，不依赖本地 carpai-bridge.properties；
 * 测试事务由 Jupiter 容器统一回滚。
 */
@JunitJupiterTest
class CarpaiParkAuthTests implements JupiterTestHelper {

    private static final String API_SECRET = 'ut_park_api_secret_0987654321'
    private static final String STORE_ID = 'UT_PARK_STORE'

    private static boolean configReady = false

    // 说明：carpai.park.webhook.secret 在 carpai-bridge.properties 中是 __ENV__CARPAI_PARK_WEBHOOK_SECRET
    // 占位符，readConfig 对占位符会跳过内存 Properties 直接读同名环境变量——
    // setPropertyValueInMemory 覆盖占位符不生效，UT 密钥只能经环境变量注入（见测试启动说明），
    // 因此这里不再注入，读取侧用例直接断言 fail-closed 行为。

    // ── 静态工具方法（base64Url / hs256 / hmac / makeToken）──────────────

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    // GString 实参需显式转 byte[]，否则匹配不到 base64Url(byte[]) 重载
    private static String base64Url(String text) {
        return base64Url(text.getBytes(java.nio.charset.StandardCharsets.UTF_8))
    }

    private static String hs256(String signingInput, String secret) {
        Mac mac = Mac.getInstance('HmacSHA256')
        mac.init(new SecretKeySpec(secret.getBytes(java.nio.charset.StandardCharsets.UTF_8), 'HmacSHA256'))
        return base64Url(mac.doFinal(signingInput.getBytes(java.nio.charset.StandardCharsets.UTF_8)))
    }

    /** 构造与 carpaiAuthToken 同构的 HS256 JWT（exp 可偏移，用于过期用例） */
    private static String makeToken(String secret, long expOffsetSec = 3600L, String alg = 'HS256') {
        long now = System.currentTimeMillis() / 1000L
        Map payload = [iss : 'ut-test', sub: 'park-platform', iat: now, exp: now + expOffsetSec,
                       jti : UUID.randomUUID().toString()]
        String headerB64 = base64Url(('{"alg":"' + alg + '","typ":"JWT"}').getBytes(java.nio.charset.StandardCharsets.UTF_8))
        String payloadB64 = base64Url(new groovy.json.JsonBuilder(payload).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8))
        return "${headerB64}.${payloadB64}.${hs256(\"${headerB64}.${payloadB64}\", secret)}"
    }

    private static String hmacHex(String body, String ts, String secret) {
        Mac mac = Mac.getInstance('HmacSHA256')
        mac.init(new SecretKeySpec(secret.getBytes(java.nio.charset.StandardCharsets.UTF_8), 'HmacSHA256'))
        mac.update(body.getBytes(java.nio.charset.StandardCharsets.UTF_8))
        mac.update(ts.getBytes(java.nio.charset.StandardCharsets.UTF_8))
        return mac.doFinal().encodeHex().toString()
    }

    // ── 实例辅助方法 ────────────────────────────────────────────────────

    /** 写端点共享密钥仅在测试进程以环境变量注入时可用（生产/CI 由启动配置注入） */
    private static boolean webhookSecretAvailable() {
        String raw = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.park.webhook.secret', '')?.trim()
        if (!raw) {
            return false
        }
        if (raw.startsWith('__ENV__')) {
            return UtilValidate.isNotEmpty(System.getenv(raw.substring(7)))
        }
        return true
    }

    private void ensureConfig() {
        if (configReady) {
            return
        }
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.key', 'ut_park_api_key')
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.api.secret', API_SECRET)
        // 发布幂等缓存关掉，避免用例间互相干扰
        UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.publish-dedupe-ttl-sec', '0')
        configReady = true
    }

    private void ensureStore() {
        if (EntityQuery.use(getDelegator())
                .from('ProductStore').where('productStoreId', STORE_ID).queryOne() == null) {
            // payToPartyId 有外键到 Party，先保障主体存在
            if (EntityQuery.use(getDelegator())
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
        String forgedPayload = base64Url('{"sub":"park-platform","exp":99999999999}'.getBytes(java.nio.charset.StandardCharsets.UTF_8))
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

    @Test
    void receiveSiteRequiresHmacSignature() {
        ensureStore()
        String ts = String.valueOf(System.currentTimeMillis())

        // 1. 缺签名头 → 401
        Map r1 = runService('carpaiReceiveSite', [store_id: STORE_ID, body: '{}'])
        assert r1.success == false && r1.httpResponseStatus == 401 && r1.code == 40101: "缺签名应 401: ${r1}"

        // 写端点共享密钥经 __ENV__ 占位符注入时，内存覆盖不生效；secret 不可用只能验到 fail-closed。
        // 坏签名/过期时间窗/合法签名用例需要真实密钥参与签名，否则只验 fail-closed（见类头说明）
        if (!webhookSecretAvailable()) {
            String body = '{"store_id":"' + STORE_ID + '"}'
            Map r0 = runService('carpaiReceiveSite', [
                    store_id    : STORE_ID, body: body,
                    'X-Signature': 'sha256=whatever', 'X-Timestamp': ts])
            assert r0.success == false && r0.httpResponseStatus == 503 && r0.code == 50301:
                    "webhook secret 未注入应 fail-closed 503: ${r0}"
            return
        }
        String effectiveSecret = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.park.webhook.secret', '').trim()

        // 2. 错误签名 → 401
        Map r2 = runService('carpaiReceiveSite', [
                store_id    : STORE_ID, body: '{"store_id":"' + STORE_ID + '"}',
                'X-Signature': 'sha256=' + hmacHex('{"store_id":"' + STORE_ID + '"}', ts, 'wrong_secret_1234567890'),
                'X-Timestamp': ts])
        assert r2.success == false && r2.httpResponseStatus == 401: "坏签名应 401: ${r2}"

        // 3. 时间窗外 → 401
        String oldTs = String.valueOf(System.currentTimeMillis() - 600_000L)
        String body = '{"store_id":"' + STORE_ID + '"}'
        Map r3 = runService('carpaiReceiveSite', [
                store_id    : STORE_ID, body: body,
                'X-Signature': 'sha256=' + hmacHex(body, oldTs, effectiveSecret),
                'X-Timestamp': oldTs])
        assert r3.success == false && r3.httpResponseStatus == 401: "过期时间戳应 401: ${r3}"

        // 4. 合法签名 → 放行（receive-site 走完整写入链路，200）
        Map r4 = runService('carpaiReceiveSite', [
                store_id    : STORE_ID, body: body,
                'X-Signature': 'sha256=' + hmacHex(body, ts, effectiveSecret),
                'X-Timestamp': ts])
        assert r4.success == true && r4.httpResponseStatus == 200: "合法签名应 200: ${r4.message}"
    }

    // ── 发布端点：会话门禁（auth="true"）────────────────────────────────
    // carpaiPublishToPark 已改为会话门禁（不再是 HMAC）。匿名直调由 dispatcher 在进入
    // 服务体前抛 ServiceAuthException；携带合法 userLogin 时放行（webhook 指向死端口，
    // 投递失败本身即证明已过会话门禁、进入投递链路）。

    @Test
    void publishHookEnforcesSessionGate() {
        ensureStore()

        // 1. 匿名直调（无 userLogin）→ auth ECA 守卫 + dispatcher 在进入服务体前抛 ServiceAuthException
        assertThrows(ServiceAuthException) {
            getDispatcher().runSync('carpaiPublishToPark', [storeId: STORE_ID])
        }

        // 2. 旧攻击向量复现：仿冒 __internal=true 想免签（__internal 已废弃、非声明参数）
        //    匿名时仍被会话门禁拦截（ServiceAuthException）——可伪造旁路已封死
        assertThrows(ServiceAuthException) {
            getDispatcher().runSync('carpaiPublishToPark', [storeId: STORE_ID, __internal: true])
        }

        // 3. 携带合法 userLogin → 放行进入投递链路；webhook 指向死端口(127.0.0.1:9)连接被拒，
        //    由服务体 catch 兜底为 500「发布到园区失败」。关键断言：非 401（未被会话门禁拦截），
        //    即鉴权已通过、快照已构建、已走到出站投递（webhook secret 未注入时先被 503 fail-closed
        //    拦截，同样证明已过会话门禁）。
        String backup = UtilProperties.getPropertyValue('carpai-bridge', 'carpai.park.base.url')
        try {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.base.url', 'http://127.0.0.1:9')
            Map r = runService('carpaiPublishToPark', [storeId: STORE_ID, userLogin: getUserLogin('admin')])
            assert r.success == false && r.httpResponseStatus != 401 && (r.code ?: 0) != 40101:
                    "带登录态应放行进入投递链路(死端口→投递失败)，而非被会话门禁拦截(401): ${r}"
        } finally {
            UtilProperties.setPropertyValueInMemory('carpai-bridge', 'carpai.park.base.url', backup)
        }
    }

    @Test
    void internalEcaChannelForwardsSessionToPublish() {
        // ECA 内部通道（carpaiPublishOnContentCommit → runSync 透传 userLogin → carpaiPublishToPark）。
        // carpaiPublishToPark 现为会话门禁（auth="true"）：ECA 必须把登录态透传进去才能通过，
        // 无 contentId 时应在业务校验处返回 skipped，而非被会话门禁拦截。
        // carpaiPublishOnContentCommit 本身也是 auth="true"，dispatcher 直调需带登录态。
        Map r = runService('carpaiPublishOnContentCommit', [userLogin: getUserLogin('admin')])
        assert r.success == true && r.data?.skipped == true: "内部 ECA 通道不应被鉴权拦截: ${r}"
    }
}
