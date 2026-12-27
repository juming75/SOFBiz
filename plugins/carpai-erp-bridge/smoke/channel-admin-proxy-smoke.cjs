#!/usr/bin/env node
/**
 * 多渠道协同 Task 4/5 Medusa Admin 代理（A13-A16）冒烟。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   MEDUSA_ADMIN_TOKEN=<管理员 JWT>（可选，或走统一登录 SSO）
 *   STOREFRONT_BASE=http://localhost:8123
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   SOFBIZ_IDENTIFIER=admin
 *   SOFBIZ_PASSWORD=<OFBiz 口令>
 *   SOFBIZ_SESSION_SECRET=<Storefront 统一会话签名密钥>
 *   SMOKE_ALLOW_WRITES=1（必须显式开启）
 *
 * 覆盖：
 *  - 未认证访问 A13 被拒
 *  - 渠道未映射 ofbizChannelCode：A13/A16 返回 422/42241
 *  - A13 创建分配 201、幂等重放 200、Idempotency-Key 与 requestId 不一致 42202
 *  - A14 列表包含新建分配
 *  - A16 渠道库存快照（DEDICATED + buffer 可售、source=fresh、stale=false）
 *  - A15 超额释放 42245、部分释放 201、重放 200、释放余量后 CLOSED、关闭后再释放 40909、不存在 40420
 *  - 审计日志可查 channel.allocation.create/release 与 channel.inventory.read
 */
const crypto = require('crypto')

const MEDUSA_BASE = (process.env.MEDUSA_BASE || 'http://localhost:9000').replace(/\/+$/, '')
const STOREFRONT_BASE = (process.env.STOREFRONT_BASE || 'http://localhost:8123').replace(/\/+$/, '')
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || '').replace(/\/+$/, '')
const SOFBIZ_IDENTIFIER = process.env.SOFBIZ_IDENTIFIER || ''
const SOFBIZ_PASSWORD = process.env.SOFBIZ_PASSWORD || ''
const SOFBIZ_SESSION_SECRET = process.env.SOFBIZ_SESSION_SECRET || ''
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === '1'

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
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 900)}` : ''}`)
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
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', SOFBIZ_SESSION_SECRET).update(body).digest('base64url')
  return `${body}.${sig}`
}

async function ssoAdminToken() {
  const missing = []
  if (!OFBIZ_REST_URL) missing.push('OFBIZ_REST_URL')
  if (!SOFBIZ_IDENTIFIER) missing.push('SOFBIZ_IDENTIFIER')
  if (!SOFBIZ_PASSWORD) missing.push('SOFBIZ_PASSWORD')
  if (!SOFBIZ_SESSION_SECRET) missing.push('SOFBIZ_SESSION_SECRET')
  if (missing.length) return { token: null, reason: `SSO 环境变量缺失: ${missing.join(', ')}` }

  const callbackUrl = `${MEDUSA_BASE}/app/login?auth_provider=sofbiz`
  const authStart = await jsonFetch(`${MEDUSA_BASE}/auth/user/sofbiz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_url: callbackUrl }),
  })
  const location = authStart.payload?.location
  let state = ''
  try {
    const inner = new URL(new URL(location).searchParams.get('redirect') || '', 'http://placeholder.local')
    state = inner.searchParams.get('state') || ''
  } catch {
    state = ''
  }
  if (!state) return { token: null, reason: `sofbiz provider 未返回 state（status=${authStart.status}）` }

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
  if (unifiedLogin.status !== 200 || !unifiedData?.userLoginId) {
    return { token: null, reason: `OFBiz unified-login 失败（status=${unifiedLogin.status}）` }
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
    redirect: 'manual',
  })
  const callbackLocation = handoff.headers.get('location') || ''
  let parsed = null
  try {
    parsed = new URL(callbackLocation)
  } catch {
    parsed = null
  }
  const code = parsed?.searchParams.get('code') || ''
  const callbackState = parsed?.searchParams.get('state') || ''
  if (!code) {
    return {
      token: null,
      reason: `Storefront SSO 回跳失败（status=${handoff.status}，location=${callbackLocation.slice(0, 120)}）`,
    }
  }
  const callbackRes = await jsonFetch(
    `${MEDUSA_BASE}/auth/user/sofbiz/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(callbackState)}`
  )
  const token = callbackRes.payload?.token
  if (typeof token !== 'string' || !token) {
    return { token: null, reason: `Medusa SSO callback 未返回 token（status=${callbackRes.status}）` }
  }
  return { token, reason: null }
}

async function getAdminToken() {
  if (process.env.MEDUSA_ADMIN_TOKEN) return { token: process.env.MEDUSA_ADMIN_TOKEN, reason: null }
  const sso = await ssoAdminToken()
  if (sso.token) return sso
  return { token: null, reason: sso.reason || '未提供管理员凭据' }
}

const suffix = Date.now().toString(36).toUpperCase().slice(-7)
const CODE_OK = `ADM${suffix}`
const CODE_NOMAP = `NOB${suffix}`
const PRODUCT_ID = process.env.SMOKE_PRODUCT_ID || 'CBL-001'
const FACILITY_ID = process.env.SMOKE_FACILITY_ID || 'CARPAI_FAC_CBL_FG'

function authHeaders(token, extra = {}) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...extra,
  }
}

async function api(token, method, path, body, extraHeaders = {}) {
  return jsonFetch(`${MEDUSA_BASE}${path}`, {
    method,
    headers: authHeaders(token, extraHeaders),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createChannel(token, payload) {
  const res = await api(token, 'POST', '/admin/channels', payload)
  if (res.status === 201 && res.payload?.channel?.id) return res.payload.channel
  if (res.status === 409 && res.payload?.code === 40908) {
    const list = await api(token, 'GET', '/admin/channels?limit=100')
    const found = (list.payload?.items || []).find((item) => item.code === payload.code)
    if (found) return found
  }
  throw new Error(`创建渠道 ${payload.code} 失败: ${res.status} ${res.raw.slice(0, 300)}`)
}

async function main() {
  if (!ALLOW_WRITES) {
    console.error('拒绝执行写入冒烟：请显式设置 SMOKE_ALLOW_WRITES=1')
    process.exit(2)
  }

  const auth = await getAdminToken()
  if (!auth.token) {
    console.error(`无法获取管理员令牌: ${auth.reason}`)
    process.exit(2)
  }
  const token = auth.token

  const chOk = await createChannel(token, {
    code: CODE_OK,
    name: `冒烟-渠道代理-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_OK,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success' },
  })
  check('channel.mapped.created', !!chOk.id && chOk.ofbiz_channel_code === CODE_OK, chOk)

  const chNoMap = await createChannel(token, {
    code: CODE_NOMAP,
    name: `冒烟-未映射渠道码-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success' },
  })
  check('channel.unmapped.created', !!chNoMap.id && !chNoMap.ofbiz_channel_code, chNoMap)

  const unauth = await jsonFetch(
    `${MEDUSA_BASE}/admin/channels/${chOk.id}/inventory/allocations`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: PRODUCT_ID, quantity: 1 }),
    }
  )
  check('auth.unauthorized.rejected', [401, 403].includes(unauth.status), { status: unauth.status })

  const noMapCreate = await api(token, 'POST', `/admin/channels/${chNoMap.id}/inventory/allocations`, {
    requestId: `req_nomap_${suffix}`,
    productId: PRODUCT_ID,
    quantity: 1,
    facilityId: FACILITY_ID,
  })
  check(
    'proxy.unmapped.create.42241',
    noMapCreate.status === 422 && noMapCreate.payload?.code === 42241,
    noMapCreate
  )

  const noMapInventory = await api(
    token,
    'GET',
    `/admin/channels/${chNoMap.id}/inventory/${encodeURIComponent(PRODUCT_ID)}`
  )
  check(
    'proxy.unmapped.inventory.42241',
    noMapInventory.status === 422 && noMapInventory.payload?.code === 42241,
    noMapInventory
  )

  const mismatchKey = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations`,
    { requestId: `req_body_${suffix}`, productId: PRODUCT_ID, quantity: 2, facilityId: FACILITY_ID },
    { 'Idempotency-Key': `req_header_${suffix}` }
  )
  check(
    'proxy.a13.idempotency.mismatch.42202',
    mismatchKey.status === 422 && mismatchKey.payload?.code === 42202,
    mismatchKey
  )

  const requestId = `req_alloc_${suffix}`
  const allocBody = {
    requestId,
    productId: PRODUCT_ID,
    quantity: 5,
    facilityId: FACILITY_ID,
    note: 'admin proxy smoke',
  }
  const created = await api(token, 'POST', `/admin/channels/${chOk.id}/inventory/allocations`, allocBody)
  const allocation = created.payload?.allocation
  const allocationId = allocation?.allocationId
  check(
    'proxy.a13.create.201',
    created.status === 201 &&
      !!allocationId &&
      allocation.channelCode === CODE_OK &&
      allocation.productId === PRODUCT_ID &&
      allocation.facilityId === FACILITY_ID &&
      Number(allocation.quantity) === 5 &&
      Number(allocation.remainingQuantity) === 5 &&
      allocation.statusId === 'ACTIVE' &&
      allocation.idempotentReplay === false,
    created
  )

  const replay = await api(token, 'POST', `/admin/channels/${chOk.id}/inventory/allocations`, allocBody)
  check(
    'proxy.a13.replay.200',
    replay.status === 200 &&
      replay.payload?.allocation?.allocationId === allocationId &&
      replay.payload?.allocation?.idempotentReplay === true,
    replay
  )

  const listed = await api(
    token,
    'GET',
    `/admin/channels/${chOk.id}/inventory/allocations?productId=${encodeURIComponent(PRODUCT_ID)}&facilityId=${encodeURIComponent(FACILITY_ID)}&limit=50`
  )
  const listItems = listed.payload?.items || []
  check(
    'proxy.a14.list.containsAllocation',
    listed.status === 200 &&
      Number(listed.payload?.total) >= 1 &&
      listItems.some((item) => item.allocationId === allocationId && Number(item.remainingQuantity) === 5),
    listed
  )

  const inventory = await api(
    token,
    'GET',
    `/admin/channels/${chOk.id}/inventory/${encodeURIComponent(PRODUCT_ID)}?facilityId=${encodeURIComponent(FACILITY_ID)}&buffer=1`
  )
  const invFacility = (inventory.payload?.facilities || []).find((row) => row.facilityId === FACILITY_ID)
  check(
    'proxy.a16.inventory.snapshot',
    inventory.status === 200 &&
      inventory.payload?.source === 'fresh' &&
      inventory.payload?.stale === false &&
      typeof inventory.payload?.snapshotAt === 'string' &&
      !Number.isNaN(Date.parse(inventory.payload.snapshotAt)) &&
      inventory.payload?.channel?.ofbizChannelCode === CODE_OK &&
      invFacility &&
      Number(invFacility.allocatedRemaining) === 5 &&
      Number(invFacility.sellable) === 4 &&
      Number(invFacility.onHand) >= 5,
    inventory
  )

  const overRelease = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/${allocationId}/release`,
    { requestId: `req_over_${suffix}`, quantity: 99 }
  )
  check(
    'proxy.a15.overRelease.42245',
    overRelease.status === 422 && overRelease.payload?.code === 42245,
    overRelease
  )

  const releaseKey = `req_rel1_${suffix}`
  const releaseBody = { requestId: releaseKey, quantity: 2, note: 'admin proxy release' }
  const released = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/${allocationId}/release`,
    releaseBody
  )
  check(
    'proxy.a15.partialRelease.201',
    released.status === 201 &&
      Number(released.payload?.allocation?.releasedQuantity) === 2 &&
      Number(released.payload?.allocation?.remainingQuantity) === 3 &&
      released.payload?.allocation?.statusId === 'ACTIVE',
    released
  )

  const releaseReplay = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/${allocationId}/release`,
    releaseBody
  )
  check(
    'proxy.a15.releaseReplay.200',
    releaseReplay.status === 200 &&
      Number(releaseReplay.payload?.allocation?.remainingQuantity) === 3 &&
      releaseReplay.payload?.allocation?.idempotentReplay === true,
    releaseReplay
  )

  const releasedAll = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/${allocationId}/release`,
    { requestId: `req_rel2_${suffix}`, note: 'release all remaining' }
  )
  check(
    'proxy.a15.releaseAll.closed',
    releasedAll.status === 201 &&
      Number(releasedAll.payload?.allocation?.releasedQuantity) === 5 &&
      Number(releasedAll.payload?.allocation?.remainingQuantity) === 0 &&
      releasedAll.payload?.allocation?.statusId === 'CLOSED',
    releasedAll
  )

  const releaseClosed = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/${allocationId}/release`,
    { requestId: `req_rel3_${suffix}` }
  )
  check(
    'proxy.a15.releaseClosed.40909',
    releaseClosed.status === 409 && releaseClosed.payload?.code === 40909,
    releaseClosed
  )

  const releaseMissing = await api(
    token,
    'POST',
    `/admin/channels/${chOk.id}/inventory/allocations/NO-SUCH-ALLOC/release`,
    { requestId: `req_rel4_${suffix}` }
  )
  check(
    'proxy.a15.notFound.40420',
    releaseMissing.status === 404 && releaseMissing.payload?.code === 40420,
    releaseMissing
  )

  const auditCreate = await api(
    token,
    'GET',
    `/admin/erp/audit-logs?action=channel.allocation.create&target_id=${encodeURIComponent(allocationId)}&limit=10`
  )
  const auditCreateItems = auditCreate.payload?.items || []
  check(
    'audit.allocation.create.recorded',
    auditCreate.status === 200 &&
      auditCreateItems.some(
        (item) => item.action === 'channel.allocation.create' && item.target_id === allocationId
      ),
    auditCreate
  )

  const auditRelease = await api(
    token,
    'GET',
    `/admin/erp/audit-logs?action=channel.allocation.release&target_id=${encodeURIComponent(allocationId)}&limit=10`
  )
  check(
    'audit.allocation.release.recorded',
    auditRelease.status === 200 &&
      (auditRelease.payload?.items || []).some(
        (item) => item.action === 'channel.allocation.release' && item.target_id === allocationId
      ),
    auditRelease
  )

  const auditInventory = await api(
    token,
    'GET',
    `/admin/erp/audit-logs?action=channel.inventory.read&target_id=${encodeURIComponent(chOk.id)}&limit=10`
  )
  check(
    'audit.inventory.read.recorded',
    auditInventory.status === 200 &&
      (auditInventory.payload?.items || []).some(
        (item) => item.action === 'channel.inventory.read' && item.target_id === chOk.id
      ),
    auditInventory
  )

  console.log(`\n结果: ${passed} passed, ${failed} failed`)
  console.log(`说明: 本次已真实创建渠道 ${CODE_OK}/${CODE_NOMAP} 与分配 ${allocationId}（释放后 CLOSED，不删除历史数据）`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
