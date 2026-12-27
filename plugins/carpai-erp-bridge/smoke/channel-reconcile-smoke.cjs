#!/usr/bin/env node
/**
 * 多渠道协同 Task 6：库存推送状态、只读三方对账与并发/短缺回归冒烟。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   MEDUSA_ADMIN_TOKEN=<管理员 JWT>（可选，或走统一登录 SSO）
 *   STOREFRONT_BASE=http://localhost:8123
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   SOFBIZ_IDENTIFIER=admin
 *   SOFBIZ_PASSWORD=<OFBiz 口令>
 *   SOFBIZ_SESSION_SECRET=<Storefront 统一会话签名密钥>
 *   SMOKE_ALLOW_WRITES=1
 *
 * 覆盖：
 *  - 库存推送：DEDICATED 可售=分配余量-缓冲；成功版本单调；数量回退写 stock.qty.rollback 审计
 *  - A16 fresh 快照保存可售快照（platform_reported_qty/last_reported_at）
 *  - 对账平衡数据集差异 0，平台订单不可用明确 blocked（不伪造平台结果）
 *  - 推送失败保持 FAILED（不伪造 SYNCED、版本不递增），恢复后重试成功版本为 1
 *  - 重复 Webhook：幂等返回且 attempts 递增，对账分类 DUPLICATE_WEBHOOK
 *  - 并发 DEDICATED 订单 + 分配释放：不超分配、不产生负余量，conversion/shortage 与流水一致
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
const blockedNotes = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`PASS ${name}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 1000)}` : ''}`)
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
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Language': 'zh-CN' },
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
  if (!code) return { token: null, reason: `Storefront SSO 回跳失败（status=${handoff.status}）` }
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
  return ssoAdminToken()
}

let ofbizJwt = null
async function getOfbizToken() {
  if (ofbizJwt) return ofbizJwt
  const basic =
    'Basic ' +
    Buffer.from(`${process.env.OFBIZ_REST_USER || ''}:${process.env.OFBIZ_REST_PASSWORD || ''}`).toString('base64')
  const res = await jsonFetch(`${OFBIZ_REST_URL}/auth/carpai/token`, {
    method: 'POST',
    headers: { Authorization: basic, 'Content-Type': 'application/json', 'Accept-Language': 'zh-CN' },
    body: '{}',
  })
  ofbizJwt = res.payload?.access_token ?? res.payload?.data?.access_token ?? res.payload?.token ?? null
  if (!ofbizJwt) throw new Error(`OFBiz 服务令牌获取失败（status=${res.status}）`)
  return ofbizJwt
}

async function ofbizCall(method, path, body, idempotencyKey) {
  const token = await getOfbizToken()
  const headers = {
    Accept: 'application/json',
    'Accept-Language': 'zh-CN',
    Authorization: `Bearer ${token}`,
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  return jsonFetch(`${OFBIZ_REST_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function api(token, method, path, body, extraHeaders = {}) {
  return jsonFetch(`${MEDUSA_BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createChannel(token, payload) {
  const res = await api(token, 'POST', '/admin/channels', payload)
  if ((res.status === 201 || res.status === 200) && res.payload?.channel?.id) return res.payload.channel
  throw new Error(`创建渠道 ${payload.code} 失败: ${res.status} ${res.raw.slice(0, 300)}`)
}

function orderBody(channelOrderId, channelCode, productId, quantity) {
  const unitPrice = '3.50'
  const total = (Number(unitPrice) * quantity).toFixed(2)
  return {
    channelOrderId,
    storeId: '9000',
    channelCode,
    inventoryMode: 'DEDICATED',
    customer: { partyId: 'DemoCustCompany', email: 'buyer@example.com', name: '渠道对账冒烟' },
    currencyUomId: 'CNY',
    lines: [
      {
        lineId: 'li_1',
        productId,
        quantity,
        unitPrice,
        uomId: 'UOM_PIECE',
        discountAmount: '0.00',
      },
    ],
    totals: { subtotal: total, discount: '0.00', shipping: '0.00', tax: '0.00', grandTotal: total },
    shippingAddress: {
      contactName: '冒烟',
      address1: '示例路 1 号',
      city: '上海',
      province: '上海',
      postalCode: '200000',
      country: 'CN',
      phone: '13800000000',
    },
    placedAt: new Date().toISOString(),
    note: 'Task 6 reconcile smoke',
  }
}

const suffix = Date.now().toString(36).toUpperCase().slice(-7)
const CODE_MAIN = `REC${suffix}`
const CODE_FAIL = `RFL${suffix}`
const CODE_CONC = `RCC${suffix}`
const PRODUCT_ID = process.env.SMOKE_PRODUCT_ID || 'CBL-001'
const FACILITY_ID = process.env.SMOKE_FACILITY_ID || 'CARPAI_FAC_CBL_FG'

async function createAllocation(token, channelId, requestId, quantity) {
  const res = await api(token, 'POST', `/admin/channels/${channelId}/inventory/allocations`, {
    requestId,
    productId: PRODUCT_ID,
    quantity,
    facilityId: FACILITY_ID,
    note: 'Task 6 reconcile smoke',
  })
  return res
}

async function reconcile(token, channelId, productId = PRODUCT_ID) {
  return api(
    token,
    'GET',
    `/admin/channels/${channelId}/reconcile?productId=${encodeURIComponent(productId)}`
  )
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

  // ── 1. 主渠道：平衡数据集、库存同步、回退审计、重复回调 ──
  const mainChannel = await createChannel(token, {
    code: CODE_MAIN,
    name: `冒烟-对账主渠道-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_MAIN,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success', mockStock: 'success' },
  })
  const allocMainRes = await createAllocation(token, mainChannel.id, `req_rec_${suffix}`, 10)
  const allocMain = allocMainRes.payload?.allocation
  check(
    'setup.main.allocation.created',
    allocMainRes.status === 201 && !!allocMain?.allocationId && Number(allocMain.quantity) === 10,
    allocMainRes
  )

  const variantMain = `var_rec_${suffix}`
  const push1 = await api(token, 'POST', `/admin/channels/${mainChannel.id}/stock-sync`, {
    variantId: variantMain,
    productId: PRODUCT_ID,
    facilityId: FACILITY_ID,
    buffer: 1,
  })
  check(
    'stock.push.dedicated.buffer.success',
    push1.status === 200 &&
      push1.payload?.stockSync?.status === 'SYNCED' &&
      Number(push1.payload?.stockSync?.lastPushedQty) === 9 &&
      Number(push1.payload?.stockSync?.lastPushedVersion) === 1 &&
      push1.payload?.push?.requestedQty === 9 &&
      push1.payload?.push?.mode === 'DEDICATED' &&
      push1.payload?.push?.rollback === false,
    push1
  )

  const listedStates = await api(
    token,
    'GET',
    `/admin/channels/${mainChannel.id}/stock-sync?status=SYNCED`
  )
  check(
    'stock.state.list.synced',
    listedStates.status === 200 &&
      (listedStates.payload?.items || []).some(
        (item) => item.variantId === variantMain && item.status === 'SYNCED' && Number(item.lastPushedVersion) === 1
      ),
    listedStates
  )

  const pushRollback = await api(token, 'POST', `/admin/channels/${mainChannel.id}/stock-sync`, {
    variantId: variantMain,
    productId: PRODUCT_ID,
    facilityId: FACILITY_ID,
    buffer: 4,
  })
  const rollbackState = pushRollback.payload?.stockSync
  check(
    'stock.push.rollback.newVersion.audited',
    pushRollback.status === 200 &&
      rollbackState?.status === 'SYNCED' &&
      Number(rollbackState?.lastPushedQty) === 6 &&
      Number(rollbackState?.lastPushedVersion) === 2 &&
      pushRollback.payload?.push?.rollback === true &&
      rollbackState?.lastError === null,
    pushRollback
  )
  const rollbackAudit = await api(
    token,
    'GET',
    `/admin/erp/audit-logs?action=stock.qty.rollback&target_id=${encodeURIComponent(rollbackState?.id || '')}&limit=10`
  )
  check(
    'stock.rollback.audit.recorded',
    rollbackAudit.status === 200 &&
      (rollbackAudit.payload?.items || []).some(
        (item) => item.action === 'stock.qty.rollback' && item.target_id === rollbackState?.id
      ),
    rollbackAudit
  )

  // A16 fresh 保存可售快照（未建 Listing 时键为 product:<productId>）
  const invFresh = await api(
    token,
    'GET',
    `/admin/channels/${mainChannel.id}/inventory/${encodeURIComponent(PRODUCT_ID)}?facilityId=${encodeURIComponent(FACILITY_ID)}&buffer=1`
  )
  check(
    'inventory.a16.fresh.snapshot',
    invFresh.status === 200 &&
      invFresh.payload?.source === 'fresh' &&
      invFresh.payload?.stale === false &&
      invFresh.payload?.sellable === 9 &&
      typeof invFresh.payload?.snapshotAt === 'string',
    invFresh
  )
  const snapshotStates = await api(token, 'GET', `/admin/channels/${mainChannel.id}/stock-sync`)
  const productSnapshot = (snapshotStates.payload?.items || []).find(
    (item) => item.variantId === `product:${PRODUCT_ID}`
  )
  check(
    'inventory.a16.snapshot.persisted',
    !!productSnapshot &&
      Number(productSnapshot.platformReportedQty) === 9 &&
      !!productSnapshot.lastReportedAt,
    snapshotStates
  )

  const balanced = await reconcile(token, mainChannel.id)
  check(
    'reconcile.balanced.zeroDiff.platformBlocked',
    balanced.status === 200 &&
      balanced.payload?.balanced === true &&
      (balanced.payload?.diffs || []).length === 0 &&
      balanced.payload?.platformBlocked === true &&
      (balanced.payload?.blocked || []).some((item) => item.source === 'platform_orders') &&
      balanced.payload?.platform?.status === 'blocked' &&
      Number(balanced.payload?.summary?.allocationCount) >= 1,
    balanced
  )

  // DEDICATED 订单入账后重新对账仍平衡（分配流水 vs 销售扣减一致）
  const channelOrderId = `RC${suffix}${Date.now().toString(36).slice(-2).toUpperCase()}`.slice(0, 20)
  const orderBody1 = orderBody(channelOrderId, CODE_MAIN, PRODUCT_ID, 2)
  const createdOrder = await ofbizCall('POST', '/carpai/orders', orderBody1, channelOrderId)
  const orderDoc = createdOrder.payload?.data
  const deductionDoc = orderDoc?.inventoryDeduction
  check(
    'order.dedicated.created',
    createdOrder.status === 201 &&
      createdOrder.payload?.code === 0 &&
      deductionDoc?.statusId === 'DEDUCTION_COMPLETED' &&
      Number(deductionDoc?.totalDeducted) === 2 &&
      deductionDoc?.channelAllocation?.channelCode === CODE_MAIN &&
      Number(deductionDoc?.channelAllocation?.consumedTotal) === 2,
    createdOrder
  )

  const balancedAfterOrder = await reconcile(token, mainChannel.id)
  check(
    'reconcile.balanced.afterDedicatedOrder',
    balancedAfterOrder.status === 200 &&
      balancedAfterOrder.payload?.balanced === true &&
      (balancedAfterOrder.payload?.diffs || []).length === 0 &&
      Number(balancedAfterOrder.payload?.summary?.deductionCount) >= 1 &&
      Number(balancedAfterOrder.payload?.summary?.entryCount) >= 2,
    balancedAfterOrder
  )

  // 重复 Webhook：第二次幂等返回 + attempts 递增 + 对账识别 DUPLICATE_WEBHOOK
  const hookBody = JSON.stringify({
    eventId: `evt_dup_${suffix}`,
    eventType: 'order.created',
    orderId: orderDoc?.ofbizOrderId || 'unknown',
  })
  const hook1 = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_MAIN}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: hookBody,
  })
  const hook2 = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_MAIN}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: hookBody,
  })
  check(
    'webhook.duplicate.idempotent.attempts',
    hook1.status === 200 &&
      hook2.status === 200 &&
      hook2.payload?.duplicate === true &&
      hook2.payload?.ignored === true &&
      Number(hook2.payload?.attempts) === 2,
    { hook1, hook2 }
  )

  const duplicated = await reconcile(token, mainChannel.id)
  check(
    'reconcile.classify.DUPLICATE_WEBHOOK',
    duplicated.status === 200 &&
      duplicated.payload?.balanced === false &&
      (duplicated.payload?.diffs || []).some((item) => item.diffType === 'DUPLICATE_WEBHOOK') &&
      Number(duplicated.payload?.summary?.diffByType?.DUPLICATE_WEBHOOK) >= 1,
    duplicated
  )

  // ── 2. 推送失败渠道：FAILED 不伪造 SYNCED、版本不递增、恢复后重试 ──
  const failChannel = await createChannel(token, {
    code: CODE_FAIL,
    name: `冒烟-推送失败渠道-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_FAIL,
    config: {
      autoPublishUpdates: false,
      stockBuffer: 0,
      mockPublish: 'success',
      mockStock: 'failed',
      mockError: '模拟库存推送失败',
    },
  })
  const allocFailRes = await createAllocation(token, failChannel.id, `req_fail_${suffix}`, 3)
  check(
    'setup.fail.allocation.created',
    allocFailRes.status === 201 && Number(allocFailRes.payload?.allocation?.quantity) === 3,
    allocFailRes
  )
  const variantFail = `var_fail_${suffix}`
  const pushFail = await api(token, 'POST', `/admin/channels/${failChannel.id}/stock-sync`, {
    variantId: variantFail,
    productId: PRODUCT_ID,
    facilityId: FACILITY_ID,
    buffer: 0,
  })
  check(
    'stock.push.failure.staysFailed.noSynced',
    pushFail.status === 502 &&
      pushFail.payload?.code === 50203 &&
      pushFail.payload?.stockSync?.status === 'FAILED' &&
      Number(pushFail.payload?.stockSync?.lastPushedVersion) === 0 &&
      pushFail.payload?.stockSync?.lastPushedQty === null &&
      !!pushFail.payload?.stockSync?.lastError,
    pushFail
  )
  const failReconcile = await reconcile(token, failChannel.id)
  check(
    'reconcile.classify.STOCK_PUSH_LAG.failed',
    failReconcile.status === 200 &&
      (failReconcile.payload?.diffs || []).some(
        (item) => item.diffType === 'STOCK_PUSH_LAG' && item.variantId === variantFail
      ) &&
      failReconcile.payload?.platform?.status === 'blocked',
    failReconcile
  )
  const patchFail = await api(token, 'PATCH', `/admin/channels/${failChannel.id}`, {
    config: {
      autoPublishUpdates: false,
      stockBuffer: 0,
      mockPublish: 'success',
      mockStock: 'success',
    },
  })
  check('setup.fail.channel.recovered', patchFail.status === 200, patchFail)
  const retryPush = await api(token, 'POST', `/admin/channels/${failChannel.id}/stock-sync`, {
    variantId: variantFail,
    productId: PRODUCT_ID,
    facilityId: FACILITY_ID,
    buffer: 0,
  })
  check(
    'stock.push.retry.success.versionMonotonic',
    retryPush.status === 200 &&
      retryPush.payload?.stockSync?.status === 'SYNCED' &&
      Number(retryPush.payload?.stockSync?.lastPushedQty) === 3 &&
      Number(retryPush.payload?.stockSync?.lastPushedVersion) === 1 &&
      retryPush.payload?.push?.rollback === false,
    retryPush
  )

  // ── 3. 并发 DEDICATED 订单 + 分配释放（分配 4：两单各 2 + 释放 1） ──
  const concChannel = await createChannel(token, {
    code: CODE_CONC,
    name: `冒烟-并发对账渠道-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_CONC,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success', mockStock: 'success' },
  })
  const allocConcRes = await createAllocation(token, concChannel.id, `req_conc_${suffix}`, 4)
  const allocConc = allocConcRes.payload?.allocation
  check(
    'setup.conc.allocation.created',
    allocConcRes.status === 201 && Number(allocConc?.quantity) === 4,
    allocConcRes
  )
  const concOrder1 = orderBody(`CC${suffix}1`, CODE_CONC, PRODUCT_ID, 2)
  const concOrder2 = orderBody(`CC${suffix}2`, CODE_CONC, PRODUCT_ID, 2)
  const [concRes1, concRes2, concRelease] = await Promise.all([
    ofbizCall('POST', '/carpai/orders', concOrder1, concOrder1.channelOrderId),
    ofbizCall('POST', '/carpai/orders', concOrder2, concOrder2.channelOrderId),
    ofbizCall(
      'POST',
      `/carpai/channels/${CODE_CONC}/allocations/${allocConc?.allocationId}/release`,
      { requestId: `rel_conc_${suffix}`, quantity: 1, note: 'concurrent release' }
    ),
  ])
  const concDeductions = [concRes1, concRes2].map((res) => res.payload?.data?.inventoryDeduction)
  const concExpected = [concDeductions[0], concDeductions[1]].every(
    (ded, index) => {
      const res = index === 0 ? concRes1 : concRes2
      const requested = 2
      const deducted = Number(ded?.totalDeducted ?? 0)
      const shortage = Number(ded?.totalShortage ?? 0)
      return (
        res.status === 201 &&
        res.payload?.code === 0 &&
        deducted + shortage === requested &&
        (shortage > 0 ? ded?.statusId === 'DEDUCTION_SHORTAGE' : ded?.statusId === 'DEDUCTION_COMPLETED')
      )
    }
  )
  const releaseOk =
    (concRelease.status === 201 || concRelease.status === 200) ||
    ([409, 422].includes(concRelease.status) &&
      [40909, 42245].includes(concRelease.payload?.code))
  check(
    'conc.ordersAndRelease.responded',
    concExpected && releaseOk,
    { concRes1, concRes2, concRelease }
  )

  const allocListConc = await api(
    token,
    'GET',
    `/admin/channels/${concChannel.id}/inventory/allocations?productId=${encodeURIComponent(PRODUCT_ID)}&facilityId=${encodeURIComponent(FACILITY_ID)}&limit=50`
  )
  const finalAlloc = (allocListConc.payload?.items || []).find(
    (item) => item.allocationId === allocConc?.allocationId
  )
  const consumed = Number(finalAlloc?.consumedQuantity ?? -1)
  const released = Number(finalAlloc?.releasedQuantity ?? -1)
  const remaining = Number(finalAlloc?.remainingQuantity ?? -1)
  const totalDeducted = concDeductions.reduce((sum, ded) => sum + Number(ded?.totalDeducted ?? 0), 0)
  check(
    'conc.allocation.invariant.noOversell',
    !!finalAlloc &&
      consumed + released <= 4 &&
      Math.abs(remaining - (4 - consumed - released)) < 1e-6 &&
      remaining >= 0 &&
      Math.abs(totalDeducted - consumed) < 1e-6 &&
      (remaining > 0 ? finalAlloc.statusId === 'ACTIVE' : finalAlloc.statusId === 'CLOSED'),
    { finalAlloc, totalDeducted, deducted: concDeductions }
  )

  const concReconcile = await reconcile(token, concChannel.id)
  check(
    'conc.reconcile.balanced',
    concReconcile.status === 200 &&
      concReconcile.payload?.balanced === true &&
      (concReconcile.payload?.diffs || []).length === 0 &&
      Number(concReconcile.payload?.summary?.deductionCount) >= 1,
    concReconcile
  )

  blockedNotes.push('平台订单侧数据（园区平台/自营站订单 API）未配置：reconcile 输出 platform.status=blocked，不伪造平台结果')
  console.log(`\n结果: ${passed} passed, ${failed} failed, ${blockedNotes.length} blocked`)
  for (const note of blockedNotes) console.log(`BLOCKED ${note}`)
  console.log(`说明: 本次已真实创建渠道 ${CODE_MAIN}/${CODE_FAIL}/${CODE_CONC}，保留分配/流水/审计供复核`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
