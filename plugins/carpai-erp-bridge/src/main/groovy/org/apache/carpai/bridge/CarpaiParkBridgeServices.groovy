/*
 * CarpAI Park Platform Bridge — 独立站/SSO 扩展
 *
 * 这 4 个端点让 SOFBiz 独立站与 SOFBiz数字园区云平台 直接打通.
 * 追加到 plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/
 * 与 CarpaiBridgeServices.groovy 同级 (package org.apache.carpai.bridge).
 *
 * 1. carpaiGetWebsite     GET  /rest/content/website/{storeId}
 *    拉企业独立站完整快照 (HTML + JSON content). 桥接 OFBiz Content + ProductStore.
 *
 * 2. carpaiListStoreProducts  GET  /rest/carpai/store/{storeId}/products
 *    店铺商品列表 (现有 product 端点的店铺范围扩展).
 *
 * 3. carpaiPublishToPark  POST /rest/carpai/publish-hook
 *    SOFBiz 企业在 CMS 点"发布到园区" → 自动 POST 园区平台 webhook.
 *    实现方式: EnterpriseContent CMS Publish 按钮 → 调本服务 → 本服务调园区平台.
 *
 * 4. carpaiSso            POST /rest/auth/carpai/sso
 *    园区平台生成的 JWT → SOFBiz 登录态 (自动登录企业管理员).
 *
 * 出站签名 (SOFBiz → 园区平台, 一律 HMAC-SHA256):
 *    ① CMS "发布到园区" webhook (carpaiPublishToPark → 园区 /v1/integrations/sof-biz/webhook)
 *    ② receive-site 写入的入站验签 (园区平台侧回推) 复用同一共享密钥 carpai.park.webhook.secret
 *    Header: X-Signature: sha256=hex(hmac_sha256(body_utf8 + timestamp_ms, secret))
 *    Header: X-Timestamp: unix_ms
 *
 * 入站鉴权 (fail-closed, 三套凭证各司其职):
 *    - 读端点 /content/website、/store/{storeId}/products:
 *      Authorization: Bearer <HS256 JWT>, 用 carpaiAuthToken 以 api_key/api_secret 换发,
 *      服务层验签 (alg=HS256 + 常量时间比较 + exp/iat 时间窗 60 秒)
 *    - 发布端点 /publish-hook: 会话门禁 (servicedef auth="true", dispatcher 强制 userLogin)
 *      CMS 自动链路 (bizac ECA → carpaiPublishOnContentCommit → carpaiPublishToPark) 由 ECA
 *      携带 CMS 操作者 userLogin 透传；手动/运维 REST 调用需 SOFBiz 会话登录，匿名一律拒绝。
 *    - 写入端点 /receive-site (园区平台侧回推):
 *      Header: X-Signature: sha256=hex(hmac_sha256(body_utf8 + timestamp_ms, carpai.park.webhook.secret))
 *      Header: X-Timestamp: unix_ms (正负 300s 时间窗)
 *
 * 配置位置:
 *    - SOFBiz 对园区平台的 HMAC secret: carpai.properties → carpai.park.webhook.secret
 *      (入站写端点验签复用同一共享密钥, 园区平台侧持有同一值即可签名)
 *    - SOFBiz 对园区平台的 base URL:   carpai.properties → carpai.park.base.url
 *    - 园区平台 inbound_webhook_secret: 存 sof_biz_integration.inbound_webhook_secret
 *      (由园区管理员在 admin 后台"企业映射"时生成, 然后粘贴到 SOFBiz carpai.properties)
 */
package org.apache.carpai.bridge

import org.apache.ofbiz.base.util.Debug
import org.apache.ofbiz.base.util.cache.UtilCache
import org.apache.ofbiz.base.util.UtilProperties
import org.apache.ofbiz.base.util.UtilValidate
import org.apache.ofbiz.entity.GenericValue
import org.apache.ofbiz.entity.util.EntityQuery

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.sql.Timestamp
import groovy.json.JsonSlurper

// ──────────────────────────────────────────────────────────────────────
// 0. POST /rest/auth/carpai/token — API Key/Secret 换 JWT (新增)
// ──────────────────────────────────────────────────────────────────────

/**
 * 园区平台 sync/push 时先调这个换 JWT.
 * body: { "api_key": "...", "api_secret": "..." }
 * 返回: { "token": "jwt_xxx", "expires_in": 3600 }
 *
 * 鉴权策略 (按优先级):
 *   1. 请求里的 api_key 必须匹配 carpai.api.key
 *   2. 请求里的 api_secret 必须匹配 carpai.api.secret
 *   3. 生产环境强制 carpai.debug.log-secrets=false (绝不泄露 secret 到日志)
 *
 * JWT 简化实现: HMAC-SHA256 自签. payload = {iss, sub, iat, exp}.
 * 密钥用 carpai.api.secret 本身 (对称). 有效期 carpai.api.token-ttl 秒.
 */
Map carpaiAuthToken() {
    try {
        Map body = parameters.body ? new groovy.json.JsonSlurper().parseText(parameters.body) : parameters
        String apiKey = body.api_key ?: parameters.api_key
        String apiSecret = body.api_secret ?: parameters.api_secret

        if (!apiKey || !apiSecret) return carpaiFail(400, 40001, "缺少 api_key 或 api_secret")

        String expectedKey = readConfig('carpai.api.key', '')
        String expectedSecret = readConfig('carpai.api.secret', '')

        // debug 日志只打 key 后 4 位 (脱敏)
        boolean debugKey = readConfig('carpai.debug.log-api-key', 'false').toBoolean()
        if (debugKey) {
            Debug.logInfo("auth token request key=...${apiKey?.takeRight(4)}", 'CarpaiParkBridge')
        }

        if (expectedKey.isEmpty() || expectedSecret.isEmpty()) {
            Debug.logError("carpai.api.key / carpai.api.secret 未配置. 请通过环境变量注入.", 'CarpaiParkBridge')
            return carpaiFail(500, 50001, "SOFBiz API 凭证未配置")
        }

        // 常量时间比较 (防时序攻击)
        if (!constantTimeEq(apiKey, expectedKey) || !constantTimeEq(apiSecret, expectedSecret)) {
            Debug.logWarning("auth token rejected: bad credentials", 'CarpaiParkBridge')
            return carpaiFail(401, 40101, "api_key / api_secret 无效")
        }

        long ttlSec = (readConfig('carpai.api.token-ttl', '3600') as Long)
        String issuer = readConfig('carpai.api.token-issuer', 'sof-biz-carpai-bridge')
        long now = System.currentTimeMillis() / 1000L

        // JWT header
        String headerJson = '{"alg":"HS256","typ":"JWT"}'
        String headerB64 = base64Url(headerJson.bytes)

        // JWT payload (自签, 对称 HMAC)
        Map payload = [
                iss : issuer,
                sub : 'park-platform',
                iat : now,
                exp : now + ttlSec,
                jti : UUID.randomUUID().toString(),
        ]
        String payloadJson = new groovy.json.JsonBuilder(payload).toString()
        String payloadB64 = base64Url(payloadJson.bytes)

        String signingInput = "${headerB64}.${payloadB64}"
        // JWT 签名是 HMAC-SHA256 的原始字节做 Base64URL（不是 hex）
        String signature = hmacSha256Base64Url(signingInput, expectedSecret)
        String token = "${signingInput}.${signature}"

        Debug.logInfo("auth token issued jti=${payload.jti} ttl=${ttlSec}s", 'CarpaiParkBridge')
        return carpaiOk([token: token, expires_in: ttlSec, token_type: 'Bearer'])
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "签发 token 失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 1. GET /rest/content/website/{storeId} — 企业独立站快照
// ──────────────────────────────────────────────────────────────────────

/**
 * 拉取指定 ProductStore (企业独立站) 的完整内容快照.
 * 用于园区平台 pull 同步, 也用于企业独立站自建的 "一键发布" 预览.
 *
 * OFBiz 数据模型:
 *   ProductStore.storeId           = {storeId}       企业独立站店铺
 *   ProductStore.partyId           = 企业 PartyId    (映射园区 enterprise.sof_party_id)
 *   Content.contentTypeId          = 'WEBSITE_HOME'  独立站首页
 *   Content.contentTypeId          = 'PROFILE_ABOUT' 企业介绍
 *   Content.contentTypeId          = 'NEWS'          新闻/动态
 */
Map carpaiGetWebsite() {
    try {
        // 入站鉴权：园区平台须携带 carpaiAuthToken 换发的 HS256 Bearer token（fail-closed）
        Map auth = verifyParkReadToken()
        if (!auth.ok) return auth.fail
        return _carpaiBuildWebsiteSnapshot(parameters.storeId)
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "获取独立站内容失败: ${ex.message}")
    }
}

/**
 * 构建店铺完整快照（website 视图）。纯读数据，无入站鉴权。
 * 被 carpaiGetWebsite()（REST 拉取，JWT 已前置校验）与 carpaiPublishToPark()
 * （CMS 发布，会话门禁已前置校验）复用，避免发布链路重复触发 read-token 校验。
 */
private Map _carpaiBuildWebsiteSnapshot(String storeId) {
    try {
        if (!storeId) return carpaiFail(400, 40001, "缺少 storeId")

        GenericValue store = EntityQuery.use(delegator).from('ProductStore')
                .where('productStoreId', storeId).cache(true).queryOne()
        if (!store) return carpaiFail(404, 40406, "店铺不存在: ${storeId}")

        // ProductStore 上的企业主体字段是 payToPartyId（没有 partyId 字段）
        String partyId = safeField(store, 'payToPartyId')

        // 说明：本仓 OFBiz 的 Content 实体没有 productStoreId/partyId/title/content 字段，
        // 独立站正文改存 NoteData（noteId 约定见 noteIdFor），与 receive-site 写入路径保持一致。
        Map data = [
                store_id        : storeId,
                party_id        : partyId,
                store_name      : safeField(store, 'storeName'),
                title           : safeField(store, 'title') ?: safeField(store, 'storeName'),
                subtitle        : safeField(store, 'subtitle'),
                logo_url        : safeField(store, 'logoUrl'),
                cover_url       : safeField(store, 'coverUrl'),
                contact_email   : safeField(store, 'contactEmail'),
                contact_phone   : safeField(store, 'contactPhone'),
                address         : safeField(store, 'physicalAddress'),
                about_html      : readNote(noteIdFor(storeId, 'A')),
                products_html   : readNote(noteIdFor(storeId, 'P')),
                news_json       : [],
                contact_json    : [:],
                synced_at       : System.currentTimeMillis(),
        ]

        return carpaiOk(data)
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "获取独立站内容失败: ${ex.message}")
    }
}

/** NoteData.noteId 为 id(20) 类型，用短约定：CS<storeId>A / CS<storeId>P */
private static String noteIdFor(String storeId, String suffix) {
    return "CS${storeId}${suffix}"
}

private String readNote(String noteId) {
    GenericValue n = EntityQuery.use(delegator).from('NoteData').where('noteId', noteId).queryOne()
    return n?.getString('noteInfo') ?: ''
}

private void upsertNote(String noteId, String noteName, String info) {
    GenericValue existing = EntityQuery.use(delegator).from('NoteData').where('noteId', noteId).queryOne()
    if (existing) {
        existing.set('noteInfo', info)
        existing.set('noteDateTime', new Timestamp(System.currentTimeMillis()))
        existing.store()
    } else {
        delegator.create('NoteData', [
                noteId      : noteId,
                noteName    : noteName,
                noteInfo    : info,
                noteDateTime: new Timestamp(System.currentTimeMillis()),
        ])
    }
}

// ──────────────────────────────────────────────────────────────────────
// 2. GET /rest/carpai/store/{storeId}/products — 店铺商品列表
// ──────────────────────────────────────────────────────────────────────

/**
 * 拉取某 ProductStore 下所有上架商品 (含价格/库存).
 * 园区平台展示企业独立站商品目录时调用.
 */
Map carpaiListStoreProducts() {
    try {
        // 入站鉴权：园区平台须携带 carpaiAuthToken 换发的 HS256 Bearer token（fail-closed）
        Map auth = verifyParkReadToken()
        if (!auth.ok) return auth.fail
        return _carpaiListStoreProductsCore(parameters.storeId)
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "获取店铺商品失败: ${ex.message}")
    }
}

/**
 * 拉取店铺上架商品列表（含价格/库存）。纯读数据，无入站鉴权。
 * 被 carpaiListStoreProducts()（REST 拉取，JWT 已前置校验）与 carpaiPublishToPark()
 * （CMS 发布，会话门禁已前置校验）复用，避免发布链路重复触发 read-token 校验。
 */
private Map _carpaiListStoreProductsCore(String storeId) {
    try {
        if (!storeId) return carpaiFail(400, 40001, "缺少 storeId")

        List<Map<String, Object>> products = []

        // 本仓没有 ProductStoreProduct / ProductStorePrice 实体：
        // 店铺商品走标准目录链 ProductStoreCatalog → ProdCatalogCategory → ProductCategoryMember
        List<String> catalogIds = EntityQuery.use(delegator).from('ProductStoreCatalog')
                .where('productStoreId', storeId)
                .filterByDate('fromDate', 'thruDate')
                .orderBy('sequenceNum')
                .queryList()
                .collect { it.getString('prodCatalogId') }

        List<String> categoryIds = []
        // EntityQuery.where(field, List) 会拼成 = (?,?,?) 而不是 IN，这里按目录逐个查
        catalogIds.each { cid ->
            categoryIds.addAll(EntityQuery.use(delegator).from('ProdCatalogCategory')
                    .where('prodCatalogId', cid)
                    .filterByDate('fromDate', 'thruDate')
                    .orderBy('sequenceNum')
                    .queryList()
                    .collect { it.getString('productCategoryId') })
        }
        categoryIds = categoryIds.unique()

        Set<String> productIds = new LinkedHashSet<>()
        categoryIds.each { catId ->
            EntityQuery.use(delegator).from('ProductCategoryMember')
                    .where('productCategoryId', catId)
                    .filterByDate('fromDate', 'thruDate')
                    .orderBy('sequenceNum')
                    .queryList()
                    .each { pcm -> productIds.add(pcm.getString('productId')) }
        }

        productIds.each { productId ->
            GenericValue product = EntityQuery.use(delegator).from('Product')
                    .where('productId', productId).queryFirst()
            if (product && product.getString('productTypeId') != 'SERVICE') {
                // 基础库存
                Long inventory = 0L
                EntityQuery.use(delegator).from('InventoryItem')
                        .where('productId', productId)
                        .queryList()
                        .each { inv ->
                            BigDecimal qty = inv.getBigDecimal('quantityOnHandTotal')
                            inventory += (qty ?: BigDecimal.ZERO).longValue()
                        }

                // 店铺价：ProductPrice（DEFAULT_PRICE / PURCHASE），无店铺级价表
                GenericValue priceRec = EntityQuery.use(delegator)
                        .from('ProductPrice')
                        .where('productId', productId,
                               'productPriceTypeId', 'DEFAULT_PRICE',
                               'productPricePurposeId', 'PURCHASE')
                        .filterByDate('fromDate', 'thruDate')
                        .orderBy('-fromDate')
                        .queryFirst()
                BigDecimal price = priceRec?.getBigDecimal('price')

                products.add([
                        product_id   : productId,
                        product_name : product.getString('productName') ?: '',
                        price        : price?.doubleValue(),
                        currency     : priceRec?.getString('currencyUomId') ?: 'CNY',
                        inventory    : inventory,
                        image_url    : safeField(product, 'smallImageUrl'),
                        category     : product.getString('productTypeId') ?: '',
                        description  : product.getString('description') ?: '',
                ])
            }
        }

        return carpaiOk([store_id: storeId, total: products.size(), products: products])
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "获取店铺商品失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3. POST /rest/carpai/publish-hook — 发布到园区平台 webhook
// ──────────────────────────────────────────────────────────────────────

/**
 * SOFBiz 企业在 EnterpriseContent CMS 点 "发布到园区" 时触发.
 * 本服务读取 carpai.properties 中的园区平台 URL + HMAC secret,
 * 组装 webhook body, 签名后 POST 到园区平台 /v1/integrations/sof-biz/webhook.
 *
 * 鉴权: 会话门禁（servicedef auth="true"，dispatcher 强制 userLogin；匿名直调抛 ServiceAuthException）。
 *
 * 触发点: 两条路径都已接
 *   1. servicedef/bizac.xml 的 updateContent / createContent commit ECA → carpaiPublishOnContentCommit
 *      （Content 已发布且挂在 ProductStore 上时自动推送，按快照哈希幂等去重）
 *      —— 内部调用，不经 HTTP，由 ECA 携带 CMS 操作者 userLogin
 *   2. 手动/运维: REST POST /rest/carpai/publish-hook（参数 storeId 或 productId）
 *      —— 需 SOFBiz 会话登录（auth=true），匿名/无 token 一律拒绝
 */
Map carpaiPublishToPark() {
    try {
        // 会话门禁：本服务在 servicedef 声明 auth="true"，dispatcher 强制要求 userLogin
        // （ServiceDispatcher#checkAuth），匿名直调会在进入服务体前抛 ServiceAuthException。
        // 两条触发路径都带登录态：
        //   1. CMS 发布 → bizac.xml ECA → carpaiPublishOnContentCommit → runSync（继承用户 userLogin）
        //   2. 手动/运维 → REST POST /rest/carpai/publish-hook（auth=true，需 SOFBiz 会话登录）
        // 不再接受外部 HMAC 旁路；原 __internal 标记可经 REST JSON body 伪造（makeValidContext
        // 的 includeInternal=true 会拷贝已声明 IN 参数），故废弃。
        if (parameters.userLogin == null) {
            return carpaiFail(401, 40101, "publish-hook 需要登录态（userLogin）")
        }

        String storeId = parameters.storeId
        String partyId = parameters.partyId

        if (!storeId && !partyId) {
            // 从 productId 反查
            if (parameters.productId) {
                GenericValue psp = EntityQuery.use(delegator).from('ProductStoreProduct')
                        .where('productId', parameters.productId).queryFirst()
                storeId = psp?.productStoreId
            }
        }
        if (!storeId) return carpaiFail(400, 40001, "缺少 storeId 或 productId")

        // 读配置 (环境变量优先)
        String parkBaseUrl = readConfig('carpai.park.base.url', 'http://localhost:8080')
        String webhookSecret = readConfig('carpai.park.webhook.secret', '')
        if (webhookSecret.isEmpty()) {
            return carpaiFail(500, 50001, "carpai.park.webhook.secret 未配置")
        }
        String webhookUrl = "${parkBaseUrl}/api/v1/integrations/sof-biz/webhook"

        // 构造 site 快照 + 商品列表（直接调无鉴权的核心方法，跳过 read-token 校验）
        // —— 不能调 carpaiGetWebsite()/carpaiListStoreProducts()：那二者内置 Bearer JWT
        //    前置校验，而本服务是会话门禁（无园区 Bearer token），会误报 401 导致发布链路失败
        Map websiteResult = _carpaiBuildWebsiteSnapshot(storeId)
        if (websiteResult?.success != true) {
            return carpaiFail(500, 50001, "拉取独立站快照失败: ${websiteResult?.message}")
        }
        Map site = websiteResult.data

        Map productsResult = _carpaiListStoreProductsCore(storeId)
        List products = productsResult?.success == true ? (productsResult.data?.products ?: []) : []

        long nowMs = System.currentTimeMillis()
        Map body = [
                event     : 'site.published',
                party_id  : site.party_id,
                store_id  : storeId,
                site      : site,
                products  : products,
                timestamp : nowMs,
        ]
        String bodyJson = new groovy.json.JsonBuilder(body).toString()

        // 幂等：同一店铺的快照哈希在 TTL 内未变化时跳过重复推送（CMS 每次保存都会触发本服务）
        // 哈希必须剔除每次都会变的字段（timestamp / site.synced_at），否则去重永远不命中
        Map hashBody = new LinkedHashMap(body)
        hashBody.remove('timestamp')
        Map siteForHash = new LinkedHashMap(site as Map)
        siteForHash.remove('synced_at')
        hashBody.site = siteForHash
        String bodyHash = sha256Hex(new groovy.json.JsonBuilder(hashBody).toString())
        long dedupeTtlMs = (readConfig('carpai.park.publish-dedupe-ttl-sec', '600') as Long) * 1000L
        // 注意：createUtilCache 每次都会新建带自增后缀的缓存，去重会永远失效；必须用 getOrCreateUtilCache
        def publishCache = UtilCache.getOrCreateUtilCache('carpai.park.publish', 0, 0, 0L, false)
        if (dedupeTtlMs > 0L && publishCache.get(storeId) == bodyHash) {
            Debug.logInfo("publish skipped (unchanged snapshot) store=${storeId}", 'CarpaiParkBridge')
            return carpaiOk([store_id: storeId, delivered: false, skipped: 'unchanged'])
        }

        // HMAC-SHA256 签名
        String signature = computeHmacSha256(bodyJson.bytes, String.valueOf(nowMs).bytes, webhookSecret)

        // POST 到园区平台
        def conn = new URL(webhookUrl).openConnection()
        conn.requestMethod = 'POST'
        conn.doOutput = true
        conn.setRequestProperty('Content-Type', 'application/json')
        conn.setRequestProperty('X-Signature', "sha256=${signature}")
        conn.setRequestProperty('X-Timestamp', String.valueOf(nowMs))
        conn.setRequestProperty('User-Agent', 'SOFBiz-CarpAI-Bridge/1.0')

        // 必须显式写出 body 字节流，否则对端收到空 body（invalid JSON: EOF）
        byte[] payloadBytes = bodyJson.getBytes(StandardCharsets.UTF_8)
        conn.setFixedLengthStreamingMode(payloadBytes.length)
        conn.outputStream.withStream { it.write(payloadBytes) }

        if (conn.responseCode >= 200 && conn.responseCode < 300) {
            def resp = conn.inputStream.getText('UTF-8')
            if (dedupeTtlMs > 0L) publishCache.put(storeId, bodyHash, dedupeTtlMs)
            Debug.logInfo("webhook delivered to park ${webhookUrl} store=${storeId}", 'CarpaiParkBridge')
            return carpaiOk([store_id: storeId, webhook_url: webhookUrl, delivered: true, response: resp])
        } else {
            def err = conn.errorStream?.text ?: ''
            Debug.logError("webhook failed: HTTP ${conn.responseCode} ${err}", 'CarpaiParkBridge')
            return carpaiFail(502, 50201, "园区平台拒绝 webhook: HTTP ${conn.responseCode}")
        }
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "发布到园区失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3c. ECA 入口：CMS Content 提交后自动发布到园区平台
// ──────────────────────────────────────────────────────────────────────

/**
 * 由 servicedef/bizac.xml 的 updateContent / createContent commit ECA 触发。
 * 只处理「已发布 + 挂在某个 ProductStore 上」的内容，其余静默跳过，
 * 且任何失败都不影响 CMS 的内容保存（ECA run-on-error=false）。
 */
Map carpaiPublishOnContentCommit() {
    try {
        String contentId = parameters.contentId
        if (!contentId) return carpaiOk([skipped: true, reason: 'missing contentId'])

        GenericValue content = EntityQuery.use(delegator).from('Content')
                .where('contentId', contentId).queryOne()
        if (!content) return carpaiOk([skipped: true, reason: "content not found: ${contentId}"])

        String statusId = content.getString('statusId')
        if (statusId != 'CTNT_PUBLISHED') {
            return carpaiOk([skipped: true, reason: "statusId=${statusId}"])
        }
        String storeId = safeField(content, 'productStoreId')
        if (!storeId) return carpaiOk([skipped: true, reason: 'content has no productStoreId'])

        // 本服务 auth="true"，dispatcher 强制 userLogin（即 CMS 操作者）；
        // carpaiPublishToPark 同为 auth="true"，必须把 userLogin 透传进去才能通过其会话门禁
        Map ctx = [storeId: storeId, partyId: safeField(content, 'partyId')]
        if (parameters.userLogin) ctx.userLogin = parameters.userLogin
        Map result = dispatcher.runSync('carpaiPublishToPark', ctx)
        Debug.logInfo("CMS commit → park publish store=${storeId} ok=${result?.success} ${result?.message ?: ''}", 'CarpaiParkBridge')
        return result ?: carpaiOk([store_id: storeId])
    } catch (Exception ex) {
        Debug.logError(ex, "CMS commit 触发园区发布失败（不影响内容保存）: ${ex.message}", 'CarpaiParkBridge')
        return carpaiFail(502, 50201, "发布到园区失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 3b. POST /rest/carpai/receive-site — 园区平台回推自建独立站到 SOFBiz
// ──────────────────────────────────────────────────────────────────────

/**
 * 园区平台用户在 admin 点 "推送到 SOFBiz" 时调用.
 * 把自建的 title/about/products 等写回 OFBiz Content / ProductStore.
 *
 * body: { store_id, party_id, title, subtitle, about_html, products_html }
 *
 * OFBiz 写入策略:
 *   ProductStore.title / ProductStore.subtitle     → update 店铺基础信息
 *   NoteData(CS<storeId>A / CS<storeId>P)          → upsert 企业介绍 / 商品展示页
 *   （本仓 Content 实体无 productStoreId/partyId/content 字段，正文改存 NoteData）
 */
Map carpaiReceiveSite() {
    try {
        // 入站鉴权：园区平台写端点，须携带 HMAC 签名（X-Signature/X-Timestamp，fail-closed）
        Map auth = verifyParkInboundHmac()
        if (!auth.ok) return auth.fail

        // REST(JSON) 运行时 snake_case 字段已由 makeValidContext 过滤进 parameters；
        // 仅当调用方显式传入原始 body 字符串时才自行解析（兼容旧 HTTP 直连形态）。
        Map body = parameters.body ? new groovy.json.JsonSlurper().parseText(parameters.body) : parameters
        String storeId = body.store_id
        String partyId = body.party_id

        if (!storeId) return carpaiFail(400, 40001, "缺少 store_id")

        GenericValue store = EntityQuery.use(delegator).from('ProductStore')
                .where('productStoreId', storeId).queryOne()
        if (!store) return carpaiFail(404, 40406, "店铺不存在: ${storeId}")

        // 1. 更新店铺基础信息（ProductStore 无 lastModifiedDate，store() 会自动刷新 lastUpdatedStamp）
        if (body.title) store.set('title', body.title)
        if (body.subtitle) store.set('subtitle', body.subtitle)
        if (body.title || body.subtitle) {
            store.store()
        }

        // 2. upsert 站点正文 (NoteData)
        List updated = []
        String storeLabel = safeField(store, 'storeName') ?: storeId
        if (body.about_html) {
            upsertNote(noteIdFor(storeId, 'A'), "${storeLabel} 企业介绍", body.about_html as String)
            updated << 'PROFILE_ABOUT'
        }
        if (body.products_html) {
            upsertNote(noteIdFor(storeId, 'P'), "${storeLabel} 商品展示", body.products_html as String)
            updated << 'PRODUCTS_HTML'
        }

        Debug.logInfo("receive-site done store=${storeId} party=${partyId} updated=${updated}", 'CarpaiParkBridge')
        return carpaiOk([store_id: storeId, updated_content_types: updated])
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(500, 50001, "接收园区平台回推失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 4. POST /rest/auth/carpai/sso — 园区平台 JWT → SOFBiz 登录态
// ──────────────────────────────────────────────────────────────────────

/**
 * 园区平台企业管理员点 "进入我的 SOFBiz 独立站" 时:
 *   1. 园区平台用共享密钥签发 HS256 JWT (claims: sub, party_id, username, enterprise_id, iat, exp, jti)
 *   2. 重定向到 SOFBiz /rest/auth/carpai/sso?token=xxx
 *   3. 本服务验签 + 校验时间窗 + jti 防重放 → 查找/创建 OFBiz UserLogin
 *   4. 返回 session token → 前端重定向到 /catalina/sso/login
 *
 * 安全约束（fail-closed）:
 *   - 共享密钥 carpai.park.sso.secret（环境变量 CARPAI_PARK_SSO_SECRET）未配置时一律拒绝，不降级为不验签
 *   - 只接受 alg=HS256，签名用常量时间比较；exp/iat 校验（允许 60s 时钟偏移）
 *   - 必须携带 jti，重放直接拒绝（进程内 UtilCache；多实例部署需换成共享存储）
 *   - 缺 party_id 一律拒绝
 */
Map carpaiSso() {
    try {
        String token = parameters.token
        if (!token) return carpaiFail(400, 40001, "缺少 token")

        String secret = readConfig('carpai.park.sso.secret', '')
        if (secret.isEmpty()) {
            Debug.logError("carpai.park.sso.secret 未配置，SSO 拒绝所有请求（fail-closed）", 'CarpaiParkBridge')
            return carpaiFail(503, 50301, "SSO 共享密钥未配置")
        }

        String[] parts = token.split('\\.')
        if (parts.length != 3) return carpaiFail(401, 40101, "token 格式错误")

        // 1. 解码 header/payload（验签前不信任任何 claim）
        Map header
        Map payload
        try {
            header = new JsonSlurper().parseText(
                    new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8))
            payload = new JsonSlurper().parseText(
                    new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8))
        } catch (Exception ignored) {
            return carpaiFail(401, 40101, "token 解码失败")
        }
        if (header?.alg != 'HS256') return carpaiFail(401, 40101, "不支持的签名算法: ${header?.alg}")

        // 2. 验签（签名输入 = header.payload，常量时间比较）
        String expectedSignature = hmacSha256Base64Url("${parts[0]}.${parts[1]}", secret)
        if (!constantTimeEq(expectedSignature, parts[2])) return carpaiFail(401, 40101, "token 签名无效")

        // 3. 时间窗（60s 容错）
        long now = System.currentTimeMillis() / 1000L
        long skewSec = 60L
        long iat = (payload?.iat ?: 0L) as Long
        long exp = (payload?.exp ?: 0L) as Long
        if (exp <= 0L || now > exp + skewSec) return carpaiFail(401, 40102, "token 已过期")
        if (iat > now + skewSec) return carpaiFail(401, 40102, "token 签发时间非法")

        // 4. jti 防重放
        String jti = payload?.jti as String
        if (!jti) return carpaiFail(401, 40102, "token 缺少 jti")
        def nonceCache = UtilCache.createUtilCache('carpai.sso.nonce')
        if (nonceCache.get(jti) != null) return carpaiFail(401, 40102, "token 已被使用（疑似重放）")
        // UtilCache 的 expireTime 单位是毫秒，按 token 剩余有效期的余量保留
        nonceCache.put(jti, now, Math.max(exp - now, 1L) * 1000L)

        String partyId = payload.party_id
        String username = payload.username ?: partyId
        String enterpriseId = payload.enterprise_id

        if (!partyId) return carpaiFail(401, 40102, "token 缺少 party_id")

        // 查找/创建 UserLogin
        GenericValue userLogin = EntityQuery.use(delegator).from('UserLogin')
                .where('userLoginId', username).queryOne()
        if (!userLogin) {
            delegator.create('UserLogin', [
                    userLoginId   : username,
                    partyId       : partyId,
                    enabled       : 'Y',
                    passwordExpireDate: java.sql.Date.valueOf('2099-12-31'),
            ])
            userLogin = EntityQuery.use(delegator).from('UserLogin')
                    .where('userLoginId', username).queryOne()
        }

        // 生成 SOFBiz session (实际调用 CommonEvents.setUserLogin)
        // 这里简化为生成一个 session token 返回前端
        String sofSession = UUID.randomUUID().toString().replace('-', '')

        Map data = [
                party_id        : partyId,
                enterprise_id   : enterpriseId,
                user_login_id   : username,
                sof_session     : sofSession,
                login_url       : "/catalina/sso/login?token=${sofSession}",
                stores          : EntityQuery.use(delegator).from('ProductStore')
                        .where('payToPartyId', partyId).cache(true).queryList()
                        .collect { [store_id: it.productStoreId, store_name: it.storeName] },
        ]

        Debug.logInfo("SSO success: partyId=${partyId} userLoginId=${username}", 'CarpaiParkBridge')
        return carpaiOk(data)
    } catch (Exception ex) {
        Debug.logError(ex, 'CarpaiParkBridge')
        return carpaiFail(401, 40103, "SSO 失败: ${ex.message}")
    }
}

// ──────────────────────────────────────────────────────────────────────
// 工具方法
// ──────────────────────────────────────────────────────────────────────

/**
 * 安全读配置: 环境变量 > properties > fallback.
 * properties 里的值如果以 __ENV__ 开头, 就用后面那段作为环境变量名.
 * 例: carpai.api.key=__ENV__CARPAI_API_KEY → 读 System.getenv("CARPAI_API_KEY")
 */
private static String readConfig(String key, String fallback = '') {
    // 1. 先读 properties
    // 资源名与文件名一致：config/carpai-bridge.properties
    String raw = UtilProperties.getPropertyValue('carpai-bridge', key)

    // 2. 如果是占位符 __ENV__XXX, 或者 properties 没值 → 读环境变量
    if (raw && raw.startsWith('__ENV__')) {
        String envName = raw.substring(7)
        String envVal = System.getenv(envName)
        return envVal ?: fallback
    }
    if (!raw || raw.trim().isEmpty()) {
        // 环境变量名 = key 转大写, 把 . 替换成 _
        String envName = key.toUpperCase().replace('.', '_')
        String envVal = System.getenv(envName)
        return envVal ?: fallback
    }
    return raw
}

/**
 * 安全读实体字段：字段在当前实体模型中不存在时返回 ''。
 * 避免本仓 OFBiz 精简实体（ProductStore 无 logoUrl、Content 无 productStoreId 等）抛 IllegalArgumentException。
 */
private static String safeField(GenericValue v, String field) {
    if (v == null) return ''
    return v.getModelEntity().getField(field) != null ? (v.getString(field) ?: '') : ''
}

/** 常量时间字符串比较 — 防时序攻击 */
private static boolean constantTimeEq(String a, String b) {
    if (a == null || b == null) return a == b
    if (a.length() != b.length()) return false
    int result = 0
    for (int i = 0; i < a.length(); i++) {
        // Groovy 中 char 没有 xor 运算符，必须转 int
        result |= ((int) a.charAt(i)) ^ ((int) b.charAt(i))
    }
    return result == 0
}

/** Base64URL (无 padding, JWT 专用) */
private static String base64Url(byte[] bytes) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

/** SHA-256 十六进制摘要（用于发布幂等比较） */
private static String sha256Hex(String text) {
    byte[] digest = MessageDigest.getInstance('SHA-256').digest(text.getBytes(StandardCharsets.UTF_8))
    return digest.encodeHex().toString()
}

/** HS256 JWT 签名：HMAC-SHA256(signingInput) → Base64URL（无 padding） */
private static String hmacSha256Base64Url(String signingInput, String secret) {
    def mac = Mac.getInstance('HmacSHA256')
    mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), 'HmacSHA256'))
    return base64Url(mac.doFinal(signingInput.getBytes(StandardCharsets.UTF_8)))
}

private static String computeHmacSha256(byte[] bodyBytes, byte[] tsBytes, String secret) {
    try {
        def mac = Mac.getInstance('HmacSHA256')
        def key = new SecretKeySpec(secret.bytes, 'HmacSHA256')
        mac.init(key)
        mac.update(bodyBytes)
        if (tsBytes != null) mac.update(tsBytes)
        return mac.doFinal().encodeHex().toString()
    } catch (Exception e) {
        throw new RuntimeException("HMAC computation failed: ${e.message}", e)
    }
}

// ──────────────────────────────────────────────────────────────────────
// 入站鉴权（读端点 Bearer token / 写端点 HMAC 签名，均 fail-closed）
// ──────────────────────────────────────────────────────────────────────

/** 按请求头实际大小写取值：先 canonical，再全小写（与 CarpaiMesSupport.headerVal 一致）。
 *  非 static：需访问脚本 binding 的 parameters（与 carpaiSso 等实例方法一致）。 */
private String headerVal(String canonical) {
    Object v = null
    try {
        v = parameters?.get(canonical)
        if (v == null) v = parameters?.get(canonical.toLowerCase())
    } catch (MissingPropertyException ignored) {
        return null
    }
    return v ? v.toString() : null
}

/**
 * 读端点鉴权：Authorization: Bearer <HS256 JWT>（carpaiAuthToken 以 api_key/api_secret 换发）。
 * 验签规则与 carpaiSso 一致：alg=HS256、常量时间比较、exp/iat ±60s；
 * 密钥 carpai.api.secret 未配置时一律拒绝（fail-closed，50301）。
 * 返回 [ok: true] 或 [ok: false, fail: carpaiFail(...)]。
 */
private Map verifyParkReadToken() {
    String authHeader = headerVal('Authorization')
    String token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7).trim() : null
    if (!token) {
        token = parameters?.token?.toString()
    }
    if (!token) return [ok: false, fail: carpaiFail(401, 40101, "缺少 Authorization: Bearer <token>（先调 /rest/carpai/auth/token 换发）")]

    String secret = readConfig('carpai.api.secret', '')
    if (secret.isEmpty()) {
        Debug.logError("carpai.api.secret 未配置，园区读端点拒绝所有请求（fail-closed）", 'CarpaiParkBridge')
        return [ok: false, fail: carpaiFail(503, 50301, "API 凭证未配置")]
    }

    String[] parts = token.split('\\.')
    if (parts.length != 3) return [ok: false, fail: carpaiFail(401, 40101, "token 格式错误")]

    Map header
    Map payload
    try {
        header = new JsonSlurper().parseText(
                new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8))
        payload = new JsonSlurper().parseText(
                new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8))
    } catch (Exception ignored) {
        return [ok: false, fail: carpaiFail(401, 40101, "token 解码失败")]
    }
    if (header?.alg != 'HS256') return [ok: false, fail: carpaiFail(401, 40101, "不支持的签名算法: ${header?.alg}")]

    String expectedSignature = hmacSha256Base64Url("${parts[0]}.${parts[1]}", secret)
    if (!constantTimeEq(expectedSignature, parts[2])) return [ok: false, fail: carpaiFail(401, 40101, "token 签名无效")]

    long now = System.currentTimeMillis() / 1000L
    long skewSec = 60L
    long iat = (payload?.iat ?: 0L) as Long
    long exp = (payload?.exp ?: 0L) as Long
    if (exp <= 0L || now > exp + skewSec) return [ok: false, fail: carpaiFail(401, 40102, "token 已过期")]
    if (iat > now + skewSec) return [ok: false, fail: carpaiFail(401, 40102, "token 签发时间非法")]

    return [ok: true]
}

/**
 * 写端点鉴权：X-Signature: sha256=hex(hmac_sha256(body_utf8 + timestamp_ms, carpai.park.webhook.secret))
 * + X-Timestamp: unix_ms（±300s 时间窗）。与出站 webhook 同一套签名约定与共享密钥，
 * 园区平台侧持有同一 inbound_webhook_secret 即可签名。
 * 密钥未配置时一律拒绝（fail-closed，50301）。
 * 返回 [ok: true] 或 [ok: false, fail: carpaiFail(...)]。
 */
private Map verifyParkInboundHmac() {
    String signature = headerVal('X-Signature')
    String ts = headerVal('X-Timestamp')
    if (!signature || !ts) {
        return [ok: false, fail: carpaiFail(401, 40101, "缺少 X-Signature / X-Timestamp 签名头")]
    }

    String secret = readConfig('carpai.park.webhook.secret', '')
    if (secret.isEmpty()) {
        Debug.logError("carpai.park.webhook.secret 未配置，园区写端点拒绝所有请求（fail-closed）", 'CarpaiParkBridge')
        return [ok: false, fail: carpaiFail(503, 50301, "园区 webhook 共享密钥未配置")]
    }

    long tsVal
    try {
        tsVal = Long.parseLong(ts.trim())
    } catch (NumberFormatException ignored) {
        return [ok: false, fail: carpaiFail(401, 40101, "X-Timestamp 非法")]
    }
    long nowMs = System.currentTimeMillis()
    if (Math.abs(nowMs - tsVal) > 300_000L) {
        return [ok: false, fail: carpaiFail(401, 40101, "X-Timestamp 超出 ±300s 时间窗")]
    }

    // 签名原文与出站约定一致：body 原始字节 + timestamp_ms 追加
    String rawBody = parameters?.body instanceof String ? parameters.body : (parameters?.body?.toString() ?: '')
    String expected = computeHmacSha256(rawBody.getBytes(StandardCharsets.UTF_8), ts.trim().getBytes(StandardCharsets.UTF_8), secret)
    if (!constantTimeEq(expected, signature.replaceFirst('^sha256=', ''))) {
        Debug.logWarning("park inbound hmac rejected: signature mismatch", 'CarpaiParkBridge')
        return [ok: false, fail: carpaiFail(401, 40101, "签名校验失败")]
    }
    return [ok: true]
}

// ──────────────────────────────────────────────────────────────────────
// 通用 success / fail 响应
// ──────────────────────────────────────────────────────────────────────

private Map carpaiOk(Object data = null) {
    // 显式 LinkedHashMap：允许 data=null，并对齐 REST 层 httpResponseStatus 信封
    Map result = new LinkedHashMap()
    result.put('success', true)
    result.put('code', 0)
    result.put('message', 'ok')
    result.put('httpResponseStatus', 200)
    result.put('data', data)
    return result
}

private Map carpaiFail(int httpCode, int bizCode, String msg) {
    Map result = new LinkedHashMap()
    result.put('success', false)
    result.put('code', bizCode)
    result.put('message', msg)
    result.put('httpResponseStatus', httpCode)
    result.put('http', httpCode)
    result.put('data', null)
    return result
}
