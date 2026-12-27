#!/usr/bin/env node
/**
 * 多渠道协同（Task 3）channel-hub 冒烟：渠道档案、Listing 校验、一键发布编排、
 * 幂等重放、失败/拒绝重试、旧版本跳过、Outbox 处理与死信查询、Webhook 验签与幂等。
 *
 * 环境变量（无内置凭据）：
 *   MEDUSA_BASE=http://localhost:9000
 *   MEDUSA_ADMIN_TOKEN=<管理员 JWT>                （可直接提供）
 *   或 MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD   （emailpass，收敛开启时会失败）
 *   或统一登录 SSO：
 *     STOREFRONT_BASE=http://localhost:8123
 *     OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *     SOFBIZ_IDENTIFIER=admin
 *     SOFBIZ_PASSWORD=<OFBiz 账号口令>
 *     SOFBIZ_SESSION_SECRET=<Storefront 统一会话签名密钥>
 *   可选：
 *     CHANNEL_PARK_WEBHOOK_SECRET 或 OFBIZ_WEBHOOK_SECRET（园区回调 HMAC 验签用例；
 *       未提供则 HMAC 用例标记 blocked，不伪造通过）
 *     SMOKE_ALLOW_WRITES=1（必须显式开启，避免误写生产）
 *
 * 说明：
 * - mock 适配器仅用于模拟园区平台成功/拒绝/失败，要求后端非生产或显式
 *   CHANNEL_MOCK_ALLOW_PRODUCTION=true（本地演示环境）；
 * - 园区平台真实接口（park 适配器 + CHANNEL_PARK_API_BASE）不可用时不伪造成功，
 *   由单测覆盖“不可达失败/2xx 映射”，冒烟输出 blocked 项；
 * - 每次运行使用唯一短码/外部 SKU，不删除历史数据（不提供删除 API）。
 */
const crypto = require('crypto')

const MEDUSA_BASE = (process.env.MEDUSA_BASE || 'http://localhost:9000').replace(/\/+$/, '')
const STOREFRONT_BASE = (process.env.STOREFRONT_BASE || 'http://localhost:8123').replace(/\/+$/, '')
const OFBIZ_REST_URL = (process.env.OFBIZ_REST_URL || '').replace(/\/+$/, '')
const SOFBIZ_IDENTIFIER = process.env.SOFBIZ_IDENTIFIER || ''
const SOFBIZ_PASSWORD = process.env.SOFBIZ_PASSWORD || ''
const SOFBIZ_SESSION_SECRET = process.env.SOFBIZ_SESSION_SECRET || ''
const WEBHOOK_SECRET =
  process.env.CHANNEL_PARK_WEBHOOK_SECRET || process.env.OFBIZ_WEBHOOK_SECRET || ''
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === '1'

let passed = 0
let failed = 0
let blocked = 0
const failures = []
const blockedItems = []

function check(name, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`PASS ${name}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 700)}` : ''}`)
  }
}

function markBlocked(name, reason) {
  blocked += 1
  blockedItems.push(`${name}: ${reason}`)
  console.log(`BLOCKED ${name} :: ${reason}`)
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
  const email = process.env.MEDUSA_ADMIN_EMAIL || ''
  const password = process.env.MEDUSA_ADMIN_PASSWORD || ''
  let emailpassReason = ''
  if (email && password) {
    const res = await jsonFetch(`${MEDUSA_BASE}/auth/user/emailpass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    if (res.status === 200 && res.payload?.token) return { token: res.payload.token, reason: null }
    emailpassReason = `emailpass 被拒（status=${res.status}）`
  }
  const sso = await ssoAdminToken()
  if (sso.token) return sso
  return {
    token: null,
    reason: [emailpassReason, sso.reason].filter(Boolean).join('；') || '未提供管理员凭据',
  }
}

const suffix = Date.now().toString(36).toUpperCase().slice(-7)
const CODE_SUCCESS = `MKB${suffix}`
const CODE_FAIL = `MKA${suffix}`
const CODE_REJECT = `MKC${suffix}`
const CODE_PARK = `PK${suffix}`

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

async function main() {
  if (!ALLOW_WRITES) {
    console.error('拒绝执行写入冒烟：请显式设置 SMOKE_ALLOW_WRITES=1')
    process.exit(2)
  }

  // 1) 未认证访问被拒
  const unauth = await jsonFetch(`${MEDUSA_BASE}/admin/channels`)
  check('auth.unauthorized.rejected', [401, 403].includes(unauth.status), { status: unauth.status })

  const auth = await getAdminToken()
  if (!auth.token) {
    console.error(`无法获取管理员令牌: ${auth.reason}`)
    process.exit(2)
  }
  const token = auth.token

  // 2) 准备渠道档案（mock 模拟园区成功/失败/拒绝；self-site 自营站）
  async function createChannel(payload) {
    const res = await api(token, 'POST', '/admin/channels', payload)
    if (res.status === 201 && res.payload?.channel?.id) return res.payload.channel
    if (res.status === 409 && res.payload?.code === 40908) {
      const list = await api(token, 'GET', '/admin/channels?limit=100')
      const found = (list.payload?.items || []).find((item) => item.code === payload.code)
      if (found) return found
    }
    throw new Error(`创建渠道 ${payload.code} 失败: ${res.status} ${res.raw.slice(0, 300)}`)
  }

  const mkSuccess = await createChannel({
    code: CODE_SUCCESS,
    name: `冒烟-园区模拟成功-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_SUCCESS,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success' },
  })
  check('channel.mock.success.created', !!mkSuccess.id && mkSuccess.adapter_key === 'mock', mkSuccess)

  const mkFail = await createChannel({
    code: CODE_FAIL,
    name: `冒烟-园区模拟失败-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_FAIL,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'failed' },
  })
  check('channel.mock.failed.created', !!mkFail.id, mkFail)

  const mkReject = await createChannel({
    code: CODE_REJECT,
    name: `冒烟-园区模拟拒绝-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'mock',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_REJECT,
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'rejected' },
  })
  check('channel.mock.rejected.created', !!mkReject.id, mkReject)

  const parkChannel = await createChannel({
    code: CODE_PARK,
    name: `冒烟-园区平台-${suffix}`,
    platformType: 'PARK_PLATFORM',
    adapterKey: 'park',
    inventoryMode: 'DEDICATED',
    ofbizChannelCode: CODE_PARK,
    credentialsRef: 'CHANNEL_PARK_',
    config: { autoPublishUpdates: false, stockBuffer: 0 },
  })

  // 3) Listing 校验失败（覆盖基础价）/ 成功（DRAFT -> READY）
  const invalidListing = await api(token, 'POST', `/admin/channels/${mkSuccess.id}/listings`, {
    productId: `p_${suffix}`,
    variantId: `v_invalid_${suffix}`,
    externalSku: `SKU-INVALID-${suffix}`,
    ofbizProductId: 'CTN-001',
    price: 9.9,
  })
  check(
    'listing.override.basePrice.rejected',
    invalidListing.status === 422 &&
      invalidListing.payload?.code === 42242 &&
      Array.isArray(invalidListing.payload?.errors) &&
      invalidListing.payload.errors.some((item) => item.field === 'price'),
    invalidListing.payload
  )

  async function createAndValidateListing(channel, tag, extra = {}) {
    const created = await api(token, 'POST', `/admin/channels/${channel.id}/listings`, {
      productId: `p_${tag}_${suffix}`,
      variantId: `v_${tag}_${suffix}`,
      externalSku: `SKU-${tag}-${suffix}`,
      ofbizProductId: 'CTN-001',
      titleOverride: `冒烟标题-${tag}`,
      ...extra,
    })
    if (created.status !== 201) {
      throw new Error(`创建 Listing ${tag} 失败: ${created.status} ${created.raw.slice(0, 300)}`)
    }
    const listing = created.payload.listing
    const validated = await api(
      token,
      'POST',
      `/admin/channels/${channel.id}/listings/${listing.id}/validate`
    )
    return { created, listing, validated }
  }

  const lSuccess = await createAndValidateListing(mkSuccess, 'ok')
  check(
    'listing.created.draftVersion1',
    lSuccess.created.status === 201 &&
      lSuccess.listing.status === 'DRAFT' &&
      lSuccess.listing.listing_version === 1,
    lSuccess.created.payload
  )
  check(
    'listing.validate.mock.ready',
    lSuccess.validated.status === 200 &&
      lSuccess.validated.payload?.valid === true &&
      lSuccess.validated.payload?.listing?.status === 'READY',
    lSuccess.validated.payload
  )
  const lFail = await createAndValidateListing(mkFail, 'fail')
  const lReject = await createAndValidateListing(mkReject, 'reject')
  check(
    'listing.prepare.failAndRejectReady',
    lFail.validated.payload?.listing?.status === 'READY' &&
      lReject.validated.payload?.listing?.status === 'READY'
  )

  // 4) A8 参数校验与无匹配 Listing（不 500）
  const missingScope = await api(token, 'POST', '/admin/channels/publish/jobs', { action: 'PUBLISH' })
  check(
    'publishJob.missingScope.42241',
    missingScope.status === 422 && missingScope.payload?.code === 42241,
    missingScope.payload
  )

  const noMatch = await api(token, 'POST', '/admin/channels/publish/jobs', {
    action: 'PUBLISH',
    variantIds: [`no-such-variant-${suffix}`],
    idempotencyKey: `SMOKE-${suffix}-NOMATCH`,
  })
  check(
    'publishJob.noMatchingListing.failedJobNot500',
    noMatch.status === 201 &&
      noMatch.payload?.job?.status === 'FAILED' &&
      typeof noMatch.payload?.job?.error_summary === 'string' &&
      noMatch.payload.job.error_summary.length > 0 &&
      (noMatch.payload?.tasks || []).length === 0,
    noMatch.payload
  )

  // 5) 混合发布批次：MKA 失败 + MKB 成功 => PARTIAL；幂等重放/冲突
  const mixedKey = `SMOKE-${suffix}-MIXED`
  const mixedBody = {
    action: 'PUBLISH',
    listingIds: [lFail.listing.id, lSuccess.listing.id],
    channelAccountIds: [mkFail.id, mkSuccess.id],
    idempotencyKey: mixedKey,
  }
  const mixed = await api(token, 'POST', '/admin/channels/publish/jobs', mixedBody)
  const mixedJob = mixed.payload?.job
  check(
    'publishJob.create.pendingTwoTasksWithOutbox',
    mixed.status === 201 &&
      mixedJob?.status === 'PENDING' &&
      mixed.params === undefined &&
      (mixed.payload?.tasks || []).length === 2 &&
      !!mixed.payload?.outboxId &&
      mixed.payload?.idempotentReplay === false,
    mixed.payload
  )

  const replay = await api(token, 'POST', '/admin/channels/publish/jobs', mixedBody)
  check(
    'publishJob.idempotentReplay.sameJob',
    replay.status === 200 &&
      replay.payload?.job?.id === mixedJob?.id &&
      replay.payload?.idempotentReplay === true &&
      (replay.payload?.tasks || []).length === 2,
    replay.payload
  )

  const conflict = await api(token, 'POST', '/admin/channels/publish/jobs', {
    ...mixedBody,
    listingIds: [lSuccess.listing.id],
  })
  check(
    'publishJob.sameKeyDifferentBody.40901',
    conflict.status === 409 && conflict.payload?.code === 40901,
    conflict.payload
  )

  const beforeProcess = await api(token, 'GET', `/admin/channels/${mkSuccess.id}/listings`)
  const beforeListing = (beforeProcess.payload?.items || []).find((x) => x.id === lSuccess.listing.id)
  check(
    'publishJob.notExecutedBeforeProcessor',
    beforeListing?.status === 'READY' && !beforeListing?.published_at,
    beforeListing
  )

  const process1 = await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const mixedResult = (process1.payload?.results || []).find((item) => item.detail?.jobId === mixedJob?.id)
  check(
    'outbox.process.mixed.partial',
    process1.status === 200 &&
      process1.payload?.done >= 1 &&
      mixedResult?.status === 'DONE' &&
      mixedResult?.detail?.status === 'PARTIAL',
    process1.payload
  )

  const jobAfter1 = await api(token, 'GET', `/admin/channels/publish/jobs/${mixedJob.id}`)
  const tasksAfter1 = jobAfter1.payload?.tasks || []
  const taskSuccess = tasksAfter1.find((t) => t.listing_id === lSuccess.listing.id)
  const taskFail = tasksAfter1.find((t) => t.listing_id === lFail.listing.id)
  check(
    'publishJob.partial.countsAndTaskStates',
    jobAfter1.status === 200 &&
      jobAfter1.payload?.job?.status === 'PARTIAL' &&
      jobAfter1.payload?.job?.succeeded_count === 1 &&
      jobAfter1.payload?.job?.failed_count === 1 &&
      taskSuccess?.status === 'SUCCEEDED' &&
      taskSuccess?.attempt_count === 1 &&
      taskFail?.status === 'FAILED' &&
      taskFail?.attempt_count === 1 &&
      String(taskFail?.last_error || '').includes('mock'),
    jobAfter1.payload
  )
  check(
    'publishTask.requestPayload.noSecrets',
    taskSuccess?.request_payload &&
      taskSuccess.request_payload.channelCode === CODE_SUCCESS &&
      !JSON.stringify(taskSuccess.request_payload).toLowerCase().includes('secret'),
    taskSuccess?.request_payload
  )

  const listSuccessAfter1 = await api(token, 'GET', `/admin/channels/${mkSuccess.id}/listings`)
  const listingSuccessRow = (listSuccessAfter1.payload?.items || []).find((x) => x.id === lSuccess.listing.id)
  const listFailAfter1 = await api(token, 'GET', `/admin/channels/${mkFail.id}/listings`)
  const listingFailRow = (listFailAfter1.payload?.items || []).find((x) => x.id === lFail.listing.id)
  check(
    'listing.success.onlineWithPublishedVersion',
    listingSuccessRow?.status === 'ONLINE' &&
      listingSuccessRow?.last_published_version === 1 &&
      String(listingSuccessRow?.external_product_id || '').startsWith('mock_') &&
      !!listingSuccessRow?.published_at,
    listingSuccessRow
  )
  check(
    'listing.failure.notOnlineKeepsError',
    listingFailRow?.status === 'READY' &&
      !!listingFailRow?.last_error &&
      !listingFailRow?.published_at,
    listingFailRow
  )

  const outboxList = await api(
    token,
    'GET',
    `/admin/channels/outbox?aggregateId=${encodeURIComponent(mixedJob.id)}`
  )
  const createdOutbox = (outboxList.payload?.items || []).find(
    (item) => item.event_type === 'publish.job.created'
  )
  check(
    'outbox.event.doneWithAttempts',
    createdOutbox?.status === 'DONE' && createdOutbox?.attempts === 1 && !!createdOutbox?.processed_at,
    createdOutbox
  )

  const processReplay = await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const replayMixed = (processReplay.payload?.results || []).find(
    (item) => item.outboxId === createdOutbox?.id
  )
  const jobAfterReplay = await api(token, 'GET', `/admin/channels/publish/jobs/${mixedJob.id}`)
  const taskSuccessAfterReplay = (jobAfterReplay.payload?.tasks || []).find(
    (t) => t.listing_id === lSuccess.listing.id
  )
  check(
    'outbox.process.replayNoDuplicateExecution',
    !replayMixed && taskSuccessAfterReplay?.attempt_count === 1,
    { replayMixed, task: taskSuccessAfterReplay }
  )

  // 6) 重试：仅失败任务重试，SUCCEEDED 任务不重跑
  const patchFailChannel = await api(token, 'PATCH', `/admin/channels/${mkFail.id}`, {
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success' },
  })
  check(
    'channel.patch.mockOutcome.success',
    patchFailChannel.status === 200 &&
      patchFailChannel.payload?.channel?.config?.mockPublish === 'success',
    patchFailChannel.payload
  )

  const retry1 = await api(token, 'POST', `/admin/channels/publish/jobs/${mixedJob.id}/retry`)
  check(
    'publishJob.retry.onlyFailedTask',
    retry1.status === 200 &&
      Array.isArray(retry1.payload?.retriedTaskIds) &&
      retry1.payload.retriedTaskIds.length === 1 &&
      retry1.payload.retriedTaskIds[0] === taskFail?.id &&
      retry1.payload?.job?.status === 'PENDING' &&
      !!retry1.payload?.outboxId,
    retry1.payload
  )

  const process2 = await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const retryResult = (process2.payload?.results || []).find(
    (item) => item.outboxId === retry1.payload?.outboxId
  )
  const jobAfter2 = await api(token, 'GET', `/admin/channels/publish/jobs/${mixedJob.id}`)
  const tasksAfter2 = jobAfter2.payload?.tasks || []
  const taskFailAfter = tasksAfter2.find((t) => t.listing_id === lFail.listing.id)
  const taskSuccessAfter = tasksAfter2.find((t) => t.listing_id === lSuccess.listing.id)
  check(
    'publishJob.retry.succeededAndSucceededTaskNotRerun',
    retryResult?.status === 'DONE' &&
      retryResult?.detail?.status === 'SUCCEEDED' &&
      jobAfter2.payload?.job?.status === 'SUCCEEDED' &&
      jobAfter2.payload?.job?.succeeded_count === 2 &&
      jobAfter2.payload?.job?.failed_count === 0 &&
      taskFailAfter?.status === 'SUCCEEDED' &&
      taskFailAfter?.attempt_count === 2 &&
      taskSuccessAfter?.attempt_count === 1,
    { retryResult, job: jobAfter2.payload?.job, tasks: tasksAfter2 }
  )

  const listFailAfter2 = await api(token, 'GET', `/admin/channels/${mkFail.id}/listings`)
  const listingFailAfter2 = (listFailAfter2.payload?.items || []).find((x) => x.id === lFail.listing.id)
  check(
    'listing.retry.online',
    listingFailAfter2?.status === 'ONLINE' && listingFailAfter2?.last_published_version === 1,
    listingFailAfter2
  )

  const retryAgain = await api(token, 'POST', `/admin/channels/publish/jobs/${mixedJob.id}/retry`)
  check(
    'publishJob.retry.nonRetryableStatus.40908',
    retryAgain.status === 409 && retryAgain.payload?.code === 40908,
    retryAgain.payload
  )

  // 7) 平台拒绝流程：REJECTED -> 修复 Listing 预检 -> 重试成功
  const rejectJob = await api(token, 'POST', '/admin/channels/publish/jobs', {
    action: 'PUBLISH',
    listingIds: [lReject.listing.id],
    channelAccountIds: [mkReject.id],
    idempotencyKey: `SMOKE-${suffix}-REJECT`,
  })
  await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const rejectAfter = await api(token, 'GET', `/admin/channels/publish/jobs/${rejectJob.payload?.job?.id}`)
  const rejectTask = (rejectAfter.payload?.tasks || [])[0]
  const rejectListListings = await api(token, 'GET', `/admin/channels/${mkReject.id}/listings`)
  const rejectListingRow = (rejectListListings.payload?.items || []).find(
    (x) => x.id === lReject.listing.id
  )
  check(
    'publish.rejected.jobFailedTaskRejectedListingRejected',
    rejectAfter.payload?.job?.status === 'FAILED' &&
      rejectTask?.status === 'REJECTED' &&
      rejectListingRow?.status === 'REJECTED' &&
      !!rejectListingRow?.last_error,
    { job: rejectAfter.payload?.job, task: rejectTask, listing: rejectListingRow }
  )

  const patchRejectChannel = await api(token, 'PATCH', `/admin/channels/${mkReject.id}`, {
    config: { autoPublishUpdates: false, stockBuffer: 0, mockPublish: 'success' },
  })
  check('channel.patch.rejectOutcome.fixed', patchRejectChannel.status === 200, patchRejectChannel.payload)
  const revalidate = await api(
    token,
    'POST',
    `/admin/channels/${mkReject.id}/listings/${lReject.listing.id}/validate`
  )
  check(
    'listing.revalidateAfterReject.ready',
    revalidate.status === 200 && revalidate.payload?.listing?.status === 'READY',
    revalidate.payload
  )
  const retryReject = await api(token, 'POST', `/admin/channels/publish/jobs/${rejectJob.payload?.job?.id}/retry`)
  await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const rejectJobAfterRetry = await api(
    token,
    'GET',
    `/admin/channels/publish/jobs/${rejectJob.payload?.job?.id}`
  )
  const rejectTaskAfter = (rejectJobAfterRetry.payload?.tasks || [])[0]
  const rejectListingAfter = (
    (await api(token, 'GET', `/admin/channels/${mkReject.id}/listings`)).payload?.items || []
  ).find((x) => x.id === lReject.listing.id)
  check(
    'publish.rejected.retryAfterFix.succeeded',
    retryReject.status === 200 &&
      rejectJobAfterRetry.payload?.job?.status === 'SUCCEEDED' &&
      rejectTaskAfter?.status === 'SUCCEEDED' &&
      rejectTaskAfter?.attempt_count === 2 &&
      rejectListingAfter?.status === 'ONLINE',
    {
      retry: retryReject.payload,
      job: rejectJobAfterRetry.payload?.job,
      task: rejectTaskAfter,
      listing: rejectListingAfter,
    }
  )

  // 8) 旧版本任务 SKIPPED；Listing 变更 Outbox（autoPublishUpdates=false 不自动推外部）
  const staleListing = await createAndValidateListing(mkSuccess, 'stale')
  const staleJob = await api(token, 'POST', '/admin/channels/publish/jobs', {
    action: 'PUBLISH',
    listingIds: [staleListing.listing.id],
    channelAccountIds: [mkSuccess.id],
    idempotencyKey: `SMOKE-${suffix}-STALE`,
  })
  const patchStale = await api(
    token,
    'PATCH',
    `/admin/channels/${mkSuccess.id}/listings/${staleListing.listing.id}`,
    { titleOverride: `冒烟标题-更新-${suffix}`, expectedVersion: 1 }
  )
  check(
    'listing.update.bumpsVersionAndOutbox',
    patchStale.status === 200 &&
      patchStale.payload?.listing?.listing_version === 2 &&
      !!patchStale.payload?.outboxId,
    patchStale.payload
  )
  await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
  const staleJobAfter = await api(token, 'GET', `/admin/channels/publish/jobs/${staleJob.payload?.job?.id}`)
  const staleTask = (staleJobAfter.payload?.tasks || [])[0]
  const staleListingRow = (
    (await api(token, 'GET', `/admin/channels/${mkSuccess.id}/listings`)).payload?.items || []
  ).find((x) => x.id === staleListing.listing.id)
  check(
    'publish.staleVersion.skippedNotOnline',
    staleTask?.status === 'SKIPPED' &&
      String(staleTask?.last_error || '').includes('版本') &&
      staleJobAfter.payload?.job?.status === 'FAILED' &&
      staleListingRow?.status === 'READY' &&
      !staleListingRow?.published_at,
    { job: staleJobAfter.payload?.job, task: staleTask, listing: staleListingRow }
  )
  const listingUpdatedOutbox = await api(
    token,
    'GET',
    `/admin/channels/outbox?aggregateId=${encodeURIComponent(staleListing.listing.id)}&eventType=listing.updated`
  )
  const lu = (listingUpdatedOutbox.payload?.items || [])[0]
  check(
    'outbox.listingUpdated.autoPublishDisabledDoneWithoutPush',
    lu?.status === 'DONE' &&
      lu?.attempts === 1 &&
      staleListingRow?.last_published_version == null &&
      staleListingRow?.listing_version === 2,
    { outbox: lu, listing: staleListingRow }
  )

  // 9) 自营站适配器真实发布
  const productsRes = await api(token, 'GET', '/admin/products?limit=100')
  const products = productsRes.payload?.products || []
  let selfSiteProduct = null
  for (const product of products) {
    const ofbizId = product?.metadata?.ofbiz_product_id
    const variant = (product?.variants || [])[0]
    if (ofbizId && variant?.id && (!variant.product_id || variant.product_id === product.id)) {
      selfSiteProduct = { productId: product.id, variantId: variant.id, ofbizProductId: String(ofbizId) }
      break
    }
  }
  if (!selfSiteProduct) {
    markBlocked('selfSite.publish', '未找到带 metadata.ofbiz_product_id 与变体的 Medusa 商品')
  } else {
    const storefrontChannel = await createChannel({
      code: 'STOREFRONT',
      name: '自营站（SOFBiz 独立站）',
      platformType: 'SELF_SITE',
      adapterKey: 'self-site',
      status: 'ACTIVE',
      inventoryMode: 'SHARED',
      ofbizChannelCode: 'STOREFRONT',
      config: { autoPublishUpdates: false, stockBuffer: 0 },
    })
    check('channel.storefront.selfSite.ready', !!storefrontChannel.id, storefrontChannel)
    const selfListing = await api(token, 'POST', `/admin/channels/${storefrontChannel.id}/listings`, {
      productId: selfSiteProduct.productId,
      variantId: selfSiteProduct.variantId,
      externalSku: `SMK-SELF-${suffix}`,
      ofbizProductId: selfSiteProduct.ofbizProductId,
    })
    if (selfListing.status === 409) {
      markBlocked('selfSite.publish', '该商品变体在当前 STOREFRONT 渠道已绑定 Listing（历史冒烟数据），本次跳过')
    } else {
      const selfListingId = selfListing.payload?.listing?.id
      const selfValidated = await api(
        token,
        'POST',
        `/admin/channels/${storefrontChannel.id}/listings/${selfListingId}/validate`
      )
      check(
        'selfSite.listing.validate.ready',
        selfValidated.status === 200 && selfValidated.payload?.listing?.status === 'READY',
        selfValidated.payload
      )
      const selfJob = await api(token, 'POST', '/admin/channels/publish/jobs', {
        action: 'PUBLISH',
        listingIds: [selfListingId],
        channelAccountIds: [storefrontChannel.id],
        idempotencyKey: `SMOKE-${suffix}-SELF`,
      })
      await api(token, 'POST', '/admin/channels/outbox/process', { limit: 20 })
      const selfJobAfter = await api(token, 'GET', `/admin/channels/publish/jobs/${selfJob.payload?.job?.id}`)
      const selfTaskAfter = (selfJobAfter.payload?.tasks || [])[0]
      const selfListingRow = (
        (await api(token, 'GET', `/admin/channels/${storefrontChannel.id}/listings`)).payload?.items || []
      ).find((x) => x.id === selfListingId)
      check(
        'selfSite.publish.jobSucceededListingOnline',
        selfJobAfter.payload?.job?.status === 'SUCCEEDED' &&
          selfTaskAfter?.status === 'SUCCEEDED' &&
          selfListingRow?.status === 'ONLINE' &&
          selfListingRow?.external_product_id === selfSiteProduct.productId &&
          !!selfListingRow?.published_at,
        { job: selfJobAfter.payload?.job, task: selfTaskAfter, listing: selfListingRow }
      )
    }
  }

  // 10) Webhook 验签与幂等（A12）
  const badChannel = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/NO_SUCH_${suffix}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId: 'evt_x', eventType: 'x' }),
  })
  check(
    'webhook.channelNotFound.40417',
    badChannel.status === 404 && badChannel.payload?.code === 40417,
    badChannel.payload
  )

  if (WEBHOOK_SECRET) {
    const hookBody = JSON.stringify({
      eventId: `evt_${suffix}`,
      eventType: 'listing.reviewed',
      externalProductId: `park_prod_${suffix}`,
    })
    const badSig = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_PARK}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-park-signature': 'deadbeef' },
      body: hookBody,
    })
    check(
      'webhook.invalidSignature.40101',
      badSig.status === 401 && badSig.payload?.code === 40101,
      badSig.payload
    )
    const ignoredAudit = await api(
      token,
      'GET',
      `/admin/channels/webhooks?channelCode=${CODE_PARK}&status=IGNORED`
    )
    const ignoredRow = (ignoredAudit.payload?.items || []).find((item) => item.signature_valid === false)
    check(
      'webhook.invalidSignature.auditedIgnoredNoBusinessEffect',
      ignoredAudit.status === 200 &&
        !!ignoredRow &&
        String(ignoredRow.event_id || '').startsWith('invalid:'),
      ignoredAudit.payload
    )

    const goodSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(hookBody).digest('hex')
    const firstHook = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_PARK}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-park-signature': goodSig },
      body: hookBody,
    })
    check(
      'webhook.validSignature.processed',
      firstHook.status === 200 &&
        firstHook.payload?.ignored === false &&
        firstHook.payload?.duplicate === false &&
        firstHook.payload?.status === 'PROCESSED' &&
        firstHook.payload?.eventId === `evt_${suffix}`,
      firstHook.payload
    )
    const duplicateHook = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_PARK}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-park-signature': goodSig },
      body: hookBody,
    })
    check(
      'webhook.duplicateEvent.ignored200',
      duplicateHook.status === 200 &&
        duplicateHook.payload?.ignored === true &&
        duplicateHook.payload?.duplicate === true &&
        duplicateHook.payload?.eventId === `evt_${suffix}`,
      duplicateHook.payload
    )
    const inboxList = await api(
      token,
      'GET',
      `/admin/channels/webhooks?channelCode=${CODE_PARK}&eventId=evt_${suffix}`
    )
    check(
      'webhook.inbox.singleRowProcessed',
      inboxList.status === 200 &&
        inboxList.payload?.count === 1 &&
        inboxList.payload?.items?.[0]?.status === 'PROCESSED' &&
        inboxList.payload?.items?.[0]?.signature_valid === true,
      inboxList.payload
    )

    const tamperedBody = JSON.stringify({
      eventId: `evt_tampered_${suffix}`,
      eventType: 'listing.reviewed',
      externalProductId: 'tampered',
    })
    const tampered = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_PARK}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-park-signature': goodSig },
      body: tamperedBody,
    })
    check(
      'webhook.tamperedBody.40101',
      tampered.status === 401 && tampered.payload?.code === 40101,
      tampered.payload
    )
  } else {
    markBlocked('webhook.hmac.invalidSignature', '未提供 CHANNEL_PARK_WEBHOOK_SECRET / OFBIZ_WEBHOOK_SECRET')
    markBlocked('webhook.hmac.validSignatureAndDuplicate', '未提供园区回调共享密钥')
    const mockHookBody = JSON.stringify({ eventId: `evt_mock_${suffix}`, eventType: 'mock.event' })
    const mockFirst = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_SUCCESS}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: mockHookBody,
    })
    const mockDup = await jsonFetch(`${MEDUSA_BASE}/hooks/channels/${CODE_SUCCESS}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: mockHookBody,
    })
    check(
      'webhook.mock.firstAndDuplicate',
      mockFirst.status === 200 &&
        mockFirst.payload?.ignored === false &&
        mockDup.status === 200 &&
        mockDup.payload?.ignored === true,
      { first: mockFirst.payload, duplicate: mockDup.payload }
    )
  }

  // 园区真实接口（可选）：仅当后端配置了 CHANNEL_PARK_API_BASE 才可验证；本地默认 blocked
  if (!process.env.CHANNEL_PARK_API_BASE) {
    markBlocked(
      'park.realAdapter',
      '园区平台真实接口未配置（后端缺少 CHANNEL_PARK_API_BASE）；mock 模拟结果不等同于真实对接'
    )
  } else {
    console.log('INFO park.realAdapter 后端已配置 CHANNEL_PARK_API_BASE，真实发布需使用园区凭据单独验收')
  }

  // 11) Outbox 死信可查询
  const deadQuery = await api(token, 'GET', '/admin/channels/outbox?status=DEAD&limit=10')
  check(
    'outbox.deadLetter.queryable',
    deadQuery.status === 200 && Array.isArray(deadQuery.payload?.items),
    deadQuery.payload
  )

  console.log(`\n结果: ${passed} passed, ${failed} failed, ${blocked} blocked`)
  if (blockedItems.length) {
    console.log('blocked 项：')
    for (const item of blockedItems) console.log(`  - ${item}`)
  }
  if (failed > 0) {
    console.log(`失败项: ${failures.join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
