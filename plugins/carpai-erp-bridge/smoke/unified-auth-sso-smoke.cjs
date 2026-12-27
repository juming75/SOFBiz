#!/usr/bin/env node
/**
 * 统一登录 Phase 2 收敛冒烟：Medusa Admin SSO（sofbiz redirect provider）全链路。
 *
 * 前置（本地演示环境）：
 *   1. Medusa backend 已启用 SOFBIZ_MEDUSA_LOGIN_CONVERGE=true，且 .env 配置
 *      SOFBIZ_UNIFIED_LOGIN_URL / OFBIZ_REST_URL / OFBIZ_REST_USER / OFBIZ_REST_PASSWORD；
 *   2. 管理员已绑定 OFBiz 账号（POST /admin/erp/sso/bind { userLoginId }）；
 *   3. Storefront 已配置 SOFBIZ_SESSION_SECRET / OFBIZ_REST_USER / OFBIZ_REST_PASSWORD。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   STOREFRONT_BASE=http://localhost:8123
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   SOFBIZ_IDENTIFIER=admin          （OFBiz 统一账号，需具备 FACTORY/MERCHANT 角色）
 *   SOFBIZ_PASSWORD=<OFBiz 账号口令>
 *   SOFBIZ_SESSION_SECRET=<Storefront 统一会话签名密钥>
 *   EXPECT_CONVERGE=1                （默认 1：断言 emailpass 独立登录已收敛关闭）
 *
 * 覆盖：
 *  - /auth/user/providers 仅列 sofbiz（redirect flow），emailpass 已隐藏
 *  - /auth/user/emailpass 独立登录接口被拒（收敛开关生效）
 *  - provider authenticate 生成 state + 跳转 Storefront 统一登录；非法 callback_url 被白名单拒绝
 *  - Storefront /auth/sso/medusa：未登录 307 到 /login?redirect=；BUYER 角色被拒；非法 callback 被拒
 *  - 统一会话 → OFBiz 补签一次性换票 → Medusa callback 换票成功签发管理员 JWT（actor_id=已绑定管理员）
 *  - 换票单次消费：同 code 重放失败
 *  - POST /auth/session 建立 Cookie 会话，带 connect.sid 访问 /admin/users/me 返回同一管理员
 *  - POST /admin/erp/sso/bind 幂等重绑返回 200 / idempotentReplay=true
 */
const crypto = require('crypto')

const MEDUSA_BASE = (process.env.MEDUSA_BASE || 'http://localhost:9000').replace(/\/+$/, '')
const STOREFRONT_BASE = (process.env.STOREFRONT_BASE || 'http://localhost:8123').replace(/\/+$/, '')
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || '').replace(/\/+$/, '')
const OFBIZ_REST_USER = process.env.OFBIZ_REST_USER
const OFBIZ_REST_PASSWORD = process.env.OFBIZ_REST_PASSWORD
const SOFBIZ_IDENTIFIER = process.env.SOFBIZ_IDENTIFIER
const SOFBIZ_PASSWORD = process.env.SOFBIZ_PASSWORD
const SOFBIZ_SESSION_SECRET = process.env.SOFBIZ_SESSION_SECRET
const EXPECT_CONVERGE = (process.env.EXPECT_CONVERGE || '1') === '1'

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
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 600)}` : ''}`)
  }
}

function requireEnv() {
  const missing = []
  if (!OFBIZ_REST_URL) missing.push('OFBIZ_REST_URL')
  if (!OFBIZ_REST_USER) missing.push('OFBIZ_REST_USER')
  if (!OFBIZ_REST_PASSWORD) missing.push('OFBIZ_REST_PASSWORD')
  if (!SOFBIZ_IDENTIFIER) missing.push('SOFBIZ_IDENTIFIER')
  if (!SOFBIZ_PASSWORD) missing.push('SOFBIZ_PASSWORD')
  if (!SOFBIZ_SESSION_SECRET) missing.push('SOFBIZ_SESSION_SECRET')
  if (missing.length) {
    console.error(`缺少环境变量: ${missing.join(', ')}`)
    process.exit(2)
  }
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
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', SOFBIZ_SESSION_SECRET).update(body).digest('base64url')
  return `${body}.${sig}`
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

function providerList(payload) {
  if (Array.isArray(payload)) return payload
  if (Array.isArray(payload?.providers)) return payload.providers
  if (Array.isArray(payload?.data)) return payload.data
  return []
}

function providerId(provider) {
  return provider?.id ?? provider?.provider ?? provider?.identifier ?? ''
}

function decodeJwt(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return null
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

async function main() {
  requireEnv()

  // 1) providers 列表：收敛状态下仅 sofbiz（redirect flow）
  const providersRes = await jsonFetch(`${MEDUSA_BASE}/auth/user/providers`)
  const providers = providerList(providersRes.payload)
  const ids = providers.map(providerId)
  const sofbizProvider = providers.find((item) => providerId(item) === 'sofbiz')
  check('providers.sofbiz.registered', !!sofbizProvider, providersRes.payload)
  if (sofbizProvider) {
    check(
      'providers.sofbiz.flow.redirect',
      String(sofbizProvider.flow || '').toLowerCase() === 'redirect',
      sofbizProvider
    )
  }
  if (EXPECT_CONVERGE) {
    check('providers.emailpass.hidden', !ids.includes('emailpass'), ids)
    const emailpassBlocked = await jsonFetch(`${MEDUSA_BASE}/auth/user/emailpass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'converge-probe@invalid.local', password: 'not-a-real-password' }),
    })
    check(
      'auth.emailpass.blockedWhenConverged',
      emailpassBlocked.status === 400 ||
        emailpassBlocked.status === 403 ||
        emailpassBlocked.status === 404,
      { status: emailpassBlocked.status, payload: emailpassBlocked.payload }
    )
  }

  // 2) provider authenticate：callback_url 白名单 + 跳转 Storefront 统一登录
  const callbackUrl = `${MEDUSA_BASE}/app/login?auth_provider=sofbiz`
  const rejected = await jsonFetch(`${MEDUSA_BASE}/auth/user/sofbiz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_url: 'http://evil.example/app/login?auth_provider=sofbiz' }),
  })
  check(
    'authenticate.callback.allowlistRejectsEvil',
    rejected.status >= 400 || !rejected.payload?.location,
    { status: rejected.status, payload: rejected.payload }
  )

  const authStart = await jsonFetch(`${MEDUSA_BASE}/auth/user/sofbiz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_url: callbackUrl }),
  })
  const location = authStart.payload?.location
  let handoffUrl = null
  let handoffState = ''
  let handoffCallback = ''
  try {
    handoffUrl = new URL(location)
    const inner = new URL(handoffUrl.searchParams.get('redirect') || '', 'http://placeholder.local')
    handoffState = inner.searchParams.get('state') || ''
    handoffCallback = inner.searchParams.get('callback') || ''
  } catch {
    handoffUrl = null
  }
  check(
    'authenticate.redirectsToStorefrontUnifiedLogin',
    authStart.status === 200 &&
      !!handoffUrl &&
      handoffUrl.origin === new URL(STOREFRONT_BASE).origin &&
      handoffUrl.pathname === '/login' &&
      handoffUrl.searchParams.get('redirect')?.startsWith('/auth/sso/medusa?') === true &&
      handoffState.length >= 16 &&
      handoffCallback === callbackUrl,
    { status: authStart.status, location, payload: authStart.payload }
  )

  // 3) Storefront 转交路由：未登录 → 跳统一登录；BUYER → 拒绝；非法 callback → 拒绝
  const handoffPath = `/auth/sso/medusa?state=${encodeURIComponent(handoffState)}&callback=${encodeURIComponent(handoffCallback)}`
  const noSession = await jsonFetch(`${STOREFRONT_BASE}${handoffPath}`, { redirect: 'manual' })
  const noSessionLocation = noSession.headers.get('location') || ''
  check(
    'handoff.unauthenticated.redirectsToLogin',
    [302, 303, 307, 308].includes(noSession.status) &&
      noSessionLocation.includes('/login') &&
      noSessionLocation.includes('redirect='),
    { status: noSession.status, location: noSessionLocation }
  )

  const buyerCookie = signUnifiedSession({ uid: 'smoke_buyer', role: 'BUYER' })
  const buyerHandoff = await jsonFetch(`${STOREFRONT_BASE}${handoffPath}`, {
    headers: { Cookie: `sofbiz_session=${buyerCookie}` },
    redirect: 'manual',
  })
  check(
    'handoff.buyer.denied',
    [302, 303, 307, 308].includes(buyerHandoff.status) &&
      (buyerHandoff.headers.get('location') || '').includes('/login?error='),
    { status: buyerHandoff.status, location: buyerHandoff.headers.get('location') }
  )

  const fakeSession = signUnifiedSession({ uid: 'smoke_merchant', role: 'MERCHANT' })
  const evilHandoffPath = `/auth/sso/medusa?state=${encodeURIComponent(handoffState)}&callback=${encodeURIComponent('http://evil.example/app/login')}`
  const evilHandoff = await jsonFetch(`${STOREFRONT_BASE}${evilHandoffPath}`, {
    headers: { Cookie: `sofbiz_session=${fakeSession}` },
    redirect: 'manual',
  })
  check(
    'handoff.evilCallback.denied',
    [302, 303, 307, 308].includes(evilHandoff.status) &&
      (evilHandoff.headers.get('location') || '').includes('/login?error='),
    { status: evilHandoff.status, location: evilHandoff.headers.get('location') }
  )

  // 4) 真实统一账号登录（OFBiz unified-login）→ 签发统一会话 → 补签换票 → 回跳 Medusa
  const unifiedLogin = await jsonFetch(`${OFBIZ_REST_URL}/carpai/auth/unified-login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Language': 'zh-CN',
    },
    body: JSON.stringify({ identifier: SOFBIZ_IDENTIFIER, password: SOFBIZ_PASSWORD }),
  })
  const unifiedData = unifiedLogin.payload?.data
  check(
    'ofbiz.unifiedLogin.ok',
    unifiedLogin.status === 200 &&
      unifiedLogin.payload?.code === 0 &&
      !!unifiedData?.userLoginId &&
      ['FACTORY', 'MERCHANT'].includes(unifiedData?.roleTypeId),
    { status: unifiedLogin.status, payload: unifiedLogin.payload }
  )

  const sessionCookie = signUnifiedSession({
    uid: unifiedData.userLoginId,
    role: unifiedData.roleTypeId,
    partyId: unifiedData.partyId ?? null,
    displayName: unifiedData.displayName ?? unifiedData.userLoginId,
  })
  const handoff = await jsonFetch(`${STOREFRONT_BASE}${handoffPath}`, {
    headers: { Cookie: `sofbiz_session=${sessionCookie}` },
    redirect: 'manual',
  })
  const medusaCallbackLocation = handoff.headers.get('location') || ''
  let callbackUrlParsed = null
  try {
    callbackUrlParsed = new URL(medusaCallbackLocation)
  } catch {
    callbackUrlParsed = null
  }
  const ticketCode = callbackUrlParsed?.searchParams.get('code') || ''
  const callbackState = callbackUrlParsed?.searchParams.get('state') || ''
  check(
    'handoff.issuesTicketAndRedirectsToMedusaCallback',
    [302, 303, 307, 308].includes(handoff.status) &&
      !!callbackUrlParsed &&
      callbackUrlParsed.origin === new URL(MEDUSA_BASE).origin &&
      callbackUrlParsed.pathname === '/app/login' &&
      callbackUrlParsed.searchParams.get('auth_provider') === 'sofbiz' &&
      ticketCode.length > 0 &&
      callbackState === handoffState,
    { status: handoff.status, location: medusaCallbackLocation, body: handoff.raw?.slice(0, 300) }
  )

  // 5) Medusa callback：换票成功签发管理员 JWT
  const callbackRes = await jsonFetch(
    `${MEDUSA_BASE}/auth/user/sofbiz/callback?code=${encodeURIComponent(ticketCode)}&state=${encodeURIComponent(callbackState)}`
  )
  const token = callbackRes.payload?.token
  const claims = decodeJwt(token)
  check(
    'medusa.callback.returnsAdminToken',
    callbackRes.status === 200 && typeof token === 'string' && claims?.actor_type === 'user' && !!claims?.actor_id,
    { status: callbackRes.status, payload: callbackRes.payload, claims }
  )

  // 6) 换票单次消费：同 code 重放失败
  const replayCallback = await jsonFetch(
    `${MEDUSA_BASE}/auth/user/sofbiz/callback?code=${encodeURIComponent(ticketCode)}&state=${encodeURIComponent(callbackState)}`
  )
  check(
    'medusa.callback.ticketSingleUseReplayRejected',
    replayCallback.status >= 400 || !replayCallback.payload?.token,
    { status: replayCallback.status, payload: replayCallback.payload }
  )

  // 7) 会话建立：POST /auth/session 生成 connect.sid Cookie，可访问 /admin/users/me
  if (typeof token === 'string') {
    const sessionRes = await fetch(`${MEDUSA_BASE}/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
    const setCookie = sessionRes.headers.get('set-cookie') || ''
    const sidCookie = setCookie.split(';')[0]
    check(
      'session.cookie.established',
      [200, 201].includes(sessionRes.status) && sidCookie.startsWith('connect.sid='),
      { status: sessionRes.status, setCookie: setCookie.slice(0, 120) }
    )
    const meRes = await jsonFetch(`${MEDUSA_BASE}/admin/users/me`, {
      headers: { Cookie: sidCookie },
    })
    check(
      'session.cookie.canAccessAdminUsersMe',
      meRes.status === 200 && meRes.payload?.user?.id === claims?.actor_id,
      { status: meRes.status, payload: meRes.payload, expectedUserId: claims?.actor_id }
    )

    // 8) 绑定接口幂等重绑
    const rebind = await jsonFetch(`${MEDUSA_BASE}/admin/erp/sso/bind`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userLoginId: unifiedData.userLoginId }),
    })
    check(
      'bind.endpoint.idempotentRebind',
      rebind.status === 200 &&
        rebind.payload?.bound === true &&
        rebind.payload?.idempotentReplay === true &&
        rebind.payload?.userLoginId === unifiedData.userLoginId,
      { status: rebind.status, payload: rebind.payload }
    )
  }

  console.log(`\n结果: ${passed} passed, ${failed} failed`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
