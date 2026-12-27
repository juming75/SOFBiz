#!/usr/bin/env node
/**
 * 统一登录 Phase 3 冒烟：模块/路由级 role guard、跨店数据范围 403、认证审计抽样与拒绝留痕。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   STOREFRONT_BASE=http://localhost:8123
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD   （换取 OFBiz 服务 JWT，用于审计/账号抽样接口）
 *   SOFBIZ_IDENTIFIER=admin
 *   SOFBIZ_PASSWORD=<OFBiz 口令>
 *   SOFBIZ_SESSION_SECRET=<Storefront 统一会话签名密钥>
 *   MEDUSA_DATABASE_URL=<Medusa PostgreSQL 连接串>
 *   SMOKE_ALLOW_WRITES=1（必须显式开启：脚本会临时修改 provider_identity.user_metadata / store_profile / 创建并清理测试渠道）
 *
 * 覆盖：
 *  - 未认证访问 /admin/erp/authz/me 返回 401
 *  - 有效统一登录管理员：/admin/erp/authz/me 200、/admin/channels 200
 *  - 临时将 sofbiz provider_identity.user_metadata.roleTypeId 改为 BUYER：/admin/erp/* 与 /admin/channels* 读/写均 403/40303
 *  - 临时清空 user_metadata 角色字段：403/40303（缺失角色默认拒绝）
 *  - 被拒绝请求写入 ErpAdminAuditLog：action=authz.deny、target_type=admin_route、result=failure、status_code=403
 *  - 跨店数据范围：渠道 store_profile 归属 PartySmokeA，管理员 party=PartySmokeA 可读/可写；
 *    改为 PartySmokeB 后 GET listings / GET inventory / POST listings / PATCH channel / POST channels 均 403/40303
 *  - OFBiz /carpai/auth/audit-logs 抽样：存在成功/失败认证事件且 identifierMasked 已脱敏
 *  - OFBiz /carpai/auth/unified-accounts：仅返回脱敏邮箱与 sha256 哈希，不返回明文邮箱/密码
 *  - finally 始终恢复 provider_identity / store_profile 并清理测试渠道
 */
const crypto = require("crypto")
const { Client } = require("pg")

const MEDUSA_BASE = (process.env.MEDUSA_BASE || "http://localhost:9000").replace(/\/+$/, "")
const STOREFRONT_BASE = (process.env.STOREFRONT_BASE || "http://localhost:8123").replace(/\/+$/, "")
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || "").replace(/\/+$/, "")
const OFBIZ_REST_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_REST_PASSWORD = process.env.OFBIZ_REST_PASSWORD || ""
const SOFBIZ_IDENTIFIER = process.env.SOFBIZ_IDENTIFIER || ""
const SOFBIZ_PASSWORD = process.env.SOFBIZ_PASSWORD || ""
const SOFBIZ_SESSION_SECRET = process.env.SOFBIZ_SESSION_SECRET || ""
const MEDUSA_DATABASE_URL = process.env.MEDUSA_DATABASE_URL || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`PASS ${name}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 1000)}` : ""}`)
  }
}

function requireEnv() {
  const missing = []
  if (!OFBIZ_REST_URL) missing.push("OFBIZ_REST_URL")
  if (!OFBIZ_REST_USER) missing.push("OFBIZ_REST_USER")
  if (!OFBIZ_REST_PASSWORD) missing.push("OFBIZ_REST_PASSWORD")
  if (!SOFBIZ_IDENTIFIER) missing.push("SOFBIZ_IDENTIFIER")
  if (!SOFBIZ_PASSWORD) missing.push("SOFBIZ_PASSWORD")
  if (!SOFBIZ_SESSION_SECRET) missing.push("SOFBIZ_SESSION_SECRET")
  if (!MEDUSA_DATABASE_URL) missing.push("MEDUSA_DATABASE_URL")
  if (missing.length) {
    console.error(`缺少环境变量: ${missing.join(", ")}`)
    process.exit(2)
  }
}

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, options)
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  return { status: response.status, headers: response.headers, payload, raw: text }
}

function signUnifiedSession(payload) {
  const full = {
    uid: payload.uid,
    role: payload.role,
    partyId: payload.partyId ?? null,
    displayName: payload.displayName ?? null,
    ofbizToken: payload.ofbizToken ?? null,
    exp: Math.floor(Date.now() / 1000) + 3600,
  }
  const body = Buffer.from(JSON.stringify(full), "utf8").toString("base64url")
  const sig = crypto.createHmac("sha256", SOFBIZ_SESSION_SECRET).update(body).digest("base64url")
  return `${body}.${sig}`
}

async function ssoAdminToken() {
  const callbackUrl = `${MEDUSA_BASE}/app/login?auth_provider=sofbiz`
  const authStart = await jsonFetch(`${MEDUSA_BASE}/auth/user/sofbiz`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_url: callbackUrl }),
  })
  const location = authStart.payload?.location
  let state = ""
  try {
    const inner = new URL(new URL(location).searchParams.get("redirect") || "", "http://placeholder.local")
    state = inner.searchParams.get("state") || ""
  } catch {
    state = ""
  }
  if (!state) throw new Error(`sofbiz provider 未返回 state（status=${authStart.status}）`)

  const unifiedLogin = await jsonFetch(`${OFBIZ_REST_URL}/carpai/auth/unified-login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "zh-CN",
    },
    body: JSON.stringify({ identifier: SOFBIZ_IDENTIFIER, password: SOFBIZ_PASSWORD }),
  })
  const unifiedData = unifiedLogin.payload?.data
  if (unifiedLogin.status !== 200 || !unifiedData?.userLoginId) {
    throw new Error(`OFBiz unified-login 失败（status=${unifiedLogin.status}）`)
  }
  const sessionCookie = signUnifiedSession({
    uid: unifiedData.userLoginId,
    role: unifiedData.roleTypeId,
    partyId: unifiedData.partyId ?? null,
    displayName: unifiedData.displayName ?? unifiedData.userLoginId,
  })
  const handoffPath = `/auth/sso/medusa?state=${encodeURIComponent(state)}&callback=${encodeURIComponent(callbackUrl)}`
  const handoff = await jsonFetch(`${STOREFRONT_BASE}${handoffPath}`, {
    headers: { Cookie: `sofbiz_session=${sessionCookie}` },
    redirect: "manual",
  })
  const callbackLocation = handoff.headers.get("location") || ""
  let parsed = null
  try {
    parsed = new URL(callbackLocation)
  } catch {
    parsed = null
  }
  const code = parsed?.searchParams.get("code") || ""
  const callbackState = parsed?.searchParams.get("state") || ""
  if (!code) {
    throw new Error(`Storefront SSO 回跳失败（status=${handoff.status}，location=${callbackLocation.slice(0, 120)}）`)
  }
  const callbackRes = await jsonFetch(
    `${MEDUSA_BASE}/auth/user/sofbiz/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(callbackState)}`
  )
  const token = callbackRes.payload?.token
  if (typeof token !== "string" || !token) {
    throw new Error(`Medusa SSO callback 未返回 token（status=${callbackRes.status}）`)
  }
  return { token, unifiedData }
}

async function ofbizServiceToken() {
  const basic = `Basic ${Buffer.from(`${OFBIZ_REST_USER}:${OFBIZ_REST_PASSWORD}`).toString("base64")}`
  const res = await jsonFetch(`${OFBIZ_REST_URL}/auth/carpai/token`, {
    method: "POST",
    headers: {
      Authorization: basic,
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "zh-CN",
    },
    body: JSON.stringify({}),
  })
  const token = res.payload?.data?.access_token ?? res.payload?.access_token ?? res.payload?.token ?? null
  if (!token) throw new Error(`OFBiz 服务 JWT 签发失败（status=${res.status}）`)
  return token
}

function authHeaders(token, extra = {}) {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    ...extra,
  }
}

async function api(token, method, path, body) {
  return jsonFetch(`${MEDUSA_BASE}${path}`, {
    method,
    headers: token ? authHeaders(token) : { "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function readIdentity(db, entityId) {
  const res = await db.query(
    "SELECT id, user_metadata FROM provider_identity WHERE provider = 'sofbiz' AND entity_id = $1 LIMIT 1",
    [entityId]
  )
  return res.rows[0] || null
}

async function updateIdentityMetadata(db, id, metadata) {
  await db.query("UPDATE provider_identity SET user_metadata = $1::jsonb WHERE id = $2", [
    JSON.stringify(metadata),
    id,
  ])
}

async function countDenyAudits(token, actorId) {
  const res = await api(
    token,
    "GET",
    `/admin/erp/audit-logs?action=authz.deny&actor_id=${encodeURIComponent(actorId)}&limit=200`
  )
  if (res.status !== 200) return { status: res.status, count: null, items: [] }
  return { status: 200, count: res.payload?.count ?? 0, items: res.payload?.items ?? [] }
}

async function main() {
  requireEnv()
  if (!ALLOW_WRITES) {
    console.error("拒绝执行写入冒烟：请显式设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }

  const db = new Client({ connectionString: MEDUSA_DATABASE_URL })
  await db.connect()

  let identityRow = null
  let originalMetadata = null
  let profileRow = null
  let createdChannelId = null
  let channelCode = null
  let buyerProbeCode = null
  let crossCreateCode = null

  try {
    const auth = await ssoAdminToken()
    const token = auth.token
    const unifiedData = auth.unifiedData

    identityRow = await readIdentity(db, SOFBIZ_IDENTIFIER)
    check("providerIdentity.existsForUnifiedAccount", !!identityRow, { userLoginId: SOFBIZ_IDENTIFIER })
    if (!identityRow) return
    originalMetadata =
      identityRow.user_metadata && typeof identityRow.user_metadata === "object"
        ? { ...identityRow.user_metadata }
        : {}

    // 1) 未认证：交给 Medusa 内置 admin 认证返回 401
    const noAuthMe = await api(null, "GET", "/admin/erp/authz/me")
    check("authz.unauthenticated.me.401", noAuthMe.status === 401, {
      status: noAuthMe.status,
      payload: noAuthMe.payload,
    })
    const badTokenChannels = await api("invalid.jwt.token", "GET", "/admin/channels?limit=1")
    check(
      "authz.invalidToken.channels.401",
      badTokenChannels.status === 401,
      { status: badTokenChannels.status, payload: badTokenChannels.payload }
    )

    // 2) 有效角色：FACTORY/MERCHANT 可通过 /admin/erp/* 与 /admin/channels*
    const me = await api(token, "GET", "/admin/erp/authz/me")
    const meRole = me.payload?.roleTypeId
    check(
      "authz.validRole.me.200",
      me.status === 200 &&
        me.payload?.userLoginId === unifiedData.userLoginId &&
        ["FACTORY", "MERCHANT"].includes(meRole) &&
        me.payload?.capabilities?.["erp.access"] !== undefined &&
        me.payload?.capabilities?.["merchant.admin"] !== "deny",
      { status: me.status, payload: me.payload }
    )
    const actorId = me.payload?.actorId
    check("authz.validRole.actorId", typeof actorId === "string" && actorId.length > 0, me.payload)
    const channelsOk = await api(token, "GET", "/admin/channels?limit=1")
    check("authz.validRole.channels.list.200", channelsOk.status === 200, {
      status: channelsOk.status,
      payload: channelsOk.payload,
    })

    const auditBefore = await countDenyAudits(token, actorId)
    const denyBefore = auditBefore.status === 200 ? auditBefore.count : 0

    // 3) BUYER 角色：erp.access 与 merchant.admin 均拒绝（读/写均 403/40303）
    await updateIdentityMetadata(db, identityRow.id, {
      ...originalMetadata,
      userLoginId: SOFBIZ_IDENTIFIER,
      roleTypeId: "BUYER",
      partyId: originalMetadata.partyId ?? null,
    })
    const buyerMe = await api(token, "GET", "/admin/erp/authz/me")
    check(
      "authz.buyer.erp.me.403",
      buyerMe.status === 403 && buyerMe.payload?.code === 40303,
      { status: buyerMe.status, payload: buyerMe.payload }
    )
    const buyerChannels = await api(token, "GET", "/admin/channels?limit=1")
    check(
      "authz.buyer.channels.read.403",
      buyerChannels.status === 403 && buyerChannels.payload?.code === 40303,
      { status: buyerChannels.status, payload: buyerChannels.payload }
    )
    buyerProbeCode = `AZB${Date.now().toString(36).toUpperCase().slice(-7)}`
    const buyerCreate = await api(token, "POST", "/admin/channels", {
      code: buyerProbeCode,
      name: "冒烟-应被拒绝",
      platformType: "PARK_PLATFORM",
      adapterKey: "mock",
      inventoryMode: "DEDICATED",
      ofbizChannelCode: buyerProbeCode,
      config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: "success" },
    })
    check(
      "authz.buyer.channels.write.403",
      buyerCreate.status === 403 && buyerCreate.payload?.code === 40303,
      { status: buyerCreate.status, payload: buyerCreate.payload }
    )

    // 4) 缺失角色元数据：fail-closed 40303
    await updateIdentityMetadata(db, identityRow.id, {})
    const noRoleMe = await api(token, "GET", "/admin/erp/authz/me")
    check(
      "authz.missingRole.me.403",
      noRoleMe.status === 403 && noRoleMe.payload?.code === 40303,
      { status: noRoleMe.status, payload: noRoleMe.payload }
    )
    const noRoleChannels = await api(token, "GET", "/admin/channels?limit=1")
    check(
      "authz.missingRole.channels.403",
      noRoleChannels.status === 403 && noRoleChannels.payload?.code === 40303,
      { status: noRoleChannels.status, payload: noRoleChannels.payload }
    )

    // 恢复有效角色
    await updateIdentityMetadata(db, identityRow.id, originalMetadata)

    // 5) 拒绝留痕：authz.deny 审计增加，且包含路由模块/capability/失败原因
    const auditAfter = await countDenyAudits(token, actorId)
    check(
      "audit.authzDeny.recorded",
      auditAfter.status === 200 && auditAfter.count >= denyBefore + 5,
      { before: denyBefore, after: auditAfter.count, status: auditAfter.status }
    )
    const denyItems = auditAfter.items || []
    const hasBuyerDeny = denyItems.some(
      (item) =>
        item.action === "authz.deny" &&
        item.target_type === "admin_route" &&
        item.result === "failure" &&
        Number(item.status_code) === 403 &&
        item.detail?.capability === "erp.access" &&
        item.detail?.reason === "role_capability_denied"
    )
    check("audit.authzDeny.detail.buyerErp", hasBuyerDeny, denyItems.slice(0, 3))
    const hasMissingRoleDeny = denyItems.some(
      (item) =>
        item.action === "authz.deny" &&
        item.detail?.capability === "merchant.admin" &&
        item.detail?.reason === "missing_or_invalid_role"
    )
    check("audit.authzDeny.detail.missingRole", hasMissingRoleDeny, denyItems.slice(0, 3))

    // 6) 跨店数据范围 403（读、写、库存、创建渠道）
    const profileRes = await db.query(
      "SELECT id, ofbiz_party_id FROM store_profile ORDER BY created_at ASC LIMIT 1"
    )
    profileRow = profileRes.rows[0] || null
    check("scope.storeProfile.available", !!profileRow, profileRes.rows)
    if (profileRow) {
      const partyA = "PartySmokeA"
      const partyB = "PartySmokeB"
      await db.query("UPDATE store_profile SET ofbiz_party_id = $1 WHERE id = $2", [
        partyA,
        profileRow.id,
      ])
      const scopeMetadataA = {
        ...originalMetadata,
        userLoginId: SOFBIZ_IDENTIFIER,
        roleTypeId: meRole || originalMetadata.roleTypeId || "FACTORY",
        partyId: partyA,
      }
      await updateIdentityMetadata(db, identityRow.id, scopeMetadataA)

      channelCode = `AZS${Date.now().toString(36).toUpperCase().slice(-7)}`
      const created = await api(token, "POST", "/admin/channels", {
        code: channelCode,
        name: `冒烟-跨店范围-${channelCode}`,
        platformType: "PARK_PLATFORM",
        adapterKey: "mock",
        inventoryMode: "DEDICATED",
        ofbizChannelCode: channelCode,
        storeProfileId: profileRow.id,
        config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: "success" },
      })
      createdChannelId = created.payload?.channel?.id || null
      check(
        "scope.sameParty.createChannel.201",
        created.status === 201 && !!createdChannelId,
        { status: created.status, payload: created.payload }
      )

      if (createdChannelId) {
        const sameRead = await api(token, "GET", `/admin/channels/${createdChannelId}/listings`)
        check("scope.sameParty.readListings.200", sameRead.status === 200, {
          status: sameRead.status,
          payload: sameRead.payload,
        })
        const sameWrite = await api(token, "PATCH", `/admin/channels/${createdChannelId}`, {
          name: `冒烟-跨店范围-${channelCode}-A`,
        })
        check("scope.sameParty.updateChannel.200", sameWrite.status === 200, {
          status: sameWrite.status,
          payload: sameWrite.payload,
        })

        // 切换到另一主体：跨店读/写/库存均拒绝
        await updateIdentityMetadata(db, identityRow.id, { ...scopeMetadataA, partyId: partyB })
        const crossRead = await api(token, "GET", `/admin/channels/${createdChannelId}/listings`)
        check(
          "scope.crossParty.readListings.403",
          crossRead.status === 403 && crossRead.payload?.code === 40303,
          { status: crossRead.status, payload: crossRead.payload }
        )
        const crossUpdate = await api(token, "PATCH", `/admin/channels/${createdChannelId}`, {
          name: `冒烟-跨店范围-${channelCode}-B`,
        })
        check(
          "scope.crossParty.updateChannel.403",
          crossUpdate.status === 403 && crossUpdate.payload?.code === 40303,
          { status: crossUpdate.status, payload: crossUpdate.payload }
        )
        const crossInventory = await api(
          token,
          "GET",
          `/admin/channels/${createdChannelId}/inventory/CBL-001`
        )
        check(
          "scope.crossParty.readInventory.403",
          crossInventory.status === 403 && crossInventory.payload?.code === 40303,
          { status: crossInventory.status, payload: crossInventory.payload }
        )
        const crossListingCreate = await api(
          token,
          "POST",
          `/admin/channels/${createdChannelId}/listings`,
          { variantId: `variant_smoke_${channelCode}`, externalSku: `SKU-${channelCode}` }
        )
        check(
          "scope.crossParty.createListing.403",
          crossListingCreate.status === 403 && crossListingCreate.payload?.code === 40303,
          { status: crossListingCreate.status, payload: crossListingCreate.payload }
        )
        crossCreateCode = `AZC${Date.now().toString(36).toUpperCase().slice(-7)}`
        const crossChannelCreate = await api(token, "POST", "/admin/channels", {
          code: crossCreateCode,
          name: "冒烟-跨店绑定应以拒绝",
          platformType: "PARK_PLATFORM",
          adapterKey: "mock",
          inventoryMode: "DEDICATED",
          ofbizChannelCode: null,
          storeProfileId: profileRow.id,
          config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: "success" },
        })
        check(
          "scope.crossParty.createChannel.403",
          crossChannelCreate.status === 403 && crossChannelCreate.payload?.code === 40303,
          { status: crossChannelCreate.status, payload: crossChannelCreate.payload }
        )
      }
    }

    // 恢复 provider metadata 后确认管理员恢复可访问
    await updateIdentityMetadata(db, identityRow.id, originalMetadata)
    const restoredMe = await api(token, "GET", "/admin/erp/authz/me")
    check(
      "authz.restored.me.200",
      restoredMe.status === 200 && restoredMe.payload?.userLoginId === unifiedData.userLoginId,
      { status: restoredMe.status, payload: restoredMe.payload }
    )

    // 7) OFBiz 认证审计抽样：脱敏 + 成功事件存在
    const ofbizJwt = await ofbizServiceToken()
    const auditSample = await jsonFetch(`${OFBIZ_REST_URL}/carpai/auth/audit-logs?limit=40`, {
      headers: {
        Authorization: `Bearer ${ofbizJwt}`,
        Accept: "application/json",
        "Accept-Language": "zh-CN",
      },
    })
    const auditItems = auditSample.payload?.data?.items || []
    check(
      "ofbiz.auditLogs.sample.ok",
      auditSample.status === 200 &&
        auditSample.payload?.code === 0 &&
        Array.isArray(auditItems) &&
        auditItems.length > 0,
      { status: auditSample.status, payload: auditSample.payload }
    )
    const eventTypes = new Set(auditItems.map((item) => item.eventType))
    check(
      "ofbiz.auditLogs.events.includeLoginAndBind",
      eventTypes.has("LOGIN_SUCCESS") ||
        eventTypes.has("SSO_TICKET_ISSUED") ||
        eventTypes.has("IDENTITY_BOUND"),
      [...eventTypes]
    )
    const maskingOk = auditItems.every(
      (item) =>
        item.identifierMasked == null ||
        (typeof item.identifierMasked === "string" && item.identifierMasked.includes("*"))
    )
    check("ofbiz.auditLogs.identifierMasked", maskingOk, auditItems.slice(0, 3))
    const noSecretFields = auditItems.every(
      (item) =>
        !Object.prototype.hasOwnProperty.call(item, "password") &&
        !Object.prototype.hasOwnProperty.call(item, "email") &&
        !Object.prototype.hasOwnProperty.call(item, "token")
    )
    check("ofbiz.auditLogs.noPlaintextFields", noSecretFields, auditItems.slice(0, 2))

    // 8) OFBiz 历史账号清单：脱敏邮箱 + sha256 哈希，无明文敏感字段
    const accountsRes = await jsonFetch(`${OFBIZ_REST_URL}/carpai/auth/unified-accounts`, {
      headers: {
        Authorization: `Bearer ${ofbizJwt}`,
        Accept: "application/json",
        "Accept-Language": "zh-CN",
      },
    })
    const accounts = accountsRes.payload?.data?.accounts || []
    check(
      "ofbiz.unifiedAccounts.ok",
      accountsRes.status === 200 &&
        accountsRes.payload?.code === 0 &&
        Array.isArray(accounts) &&
        accounts.some((item) => item.userLoginId === SOFBIZ_IDENTIFIER),
      { status: accountsRes.status, payload: accountsRes.payload }
    )
    const allowedKeys = new Set([
      "userLoginId",
      "roleTypeId",
      "partyId",
      "enabled",
      "emailMasked",
      "emailHash",
      "medusaUserId",
    ])
    const accountShapeOk = accounts.every(
      (item) =>
        Object.keys(item).every((key) => allowedKeys.has(key)) &&
        (item.emailHash == null || /^[a-f0-9]{64}$/.test(item.emailHash)) &&
        (item.emailMasked == null || item.emailMasked.includes("*"))
    )
    check("ofbiz.unifiedAccounts.maskedAndHashedOnly", accountShapeOk, accounts.slice(0, 3))
  } finally {
    try {
      if (identityRow && originalMetadata) {
        await updateIdentityMetadata(db, identityRow.id, originalMetadata)
      }
    } catch (error) {
      console.error("恢复 provider_identity.user_metadata 失败:", error.message)
    }
    try {
      if (profileRow) {
        await db.query("UPDATE store_profile SET ofbiz_party_id = $1 WHERE id = $2", [
          profileRow.ofbiz_party_id ?? null,
          profileRow.id,
        ])
      }
    } catch (error) {
      console.error("恢复 store_profile.ofbiz_party_id 失败:", error.message)
    }
    try {
      if (createdChannelId) {
        await db.query("DELETE FROM channel_account WHERE id = $1", [createdChannelId])
      }
      for (const code of [channelCode, buyerProbeCode, crossCreateCode]) {
        if (code) {
          await db.query("DELETE FROM channel_account WHERE code = $1", [code])
        }
      }
    } catch (error) {
      console.error("清理测试渠道失败:", error.message)
    }
    await db.end()
  }

  console.log(`\n结果: ${passed} passed, ${failed} failed`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(", ")}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
