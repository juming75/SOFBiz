#!/usr/bin/env node
/**
 * 多渠道协同 Task 4 冒烟：OFBiz 渠道库存分配桶 O1–O4。
 *
 * 必须显式提供凭据与写入许可（无内置默认值）：
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ALLOW_WRITES=1
 * 可选：
 *   SMOKE_PRODUCT_ID=CBL-001
 *   SMOKE_FACILITY_ID=CARPAI_FAC_CBL_FG（默认取有实物库存的成品仓；GW 镜像仓种子 ATP 为 0）
 *
 * 覆盖：
 *  - 参数校验：非法渠道码/数量/缺 requestId/商品不存在/幂等头不一致 => 422
 *  - 创建分配：201、物理 onHand/atp 不变、ALLOCATE 幂等重放 200 idempotentReplay=true、同键不同体 40901
 *  - 可分配不足：422/42244 且不产生新分配
 *  - 释放：部分释放 201、重放 200 不重复扣减、同键不同体 40901、超额 422/42245、关闭后释放 409/40909、跨渠道/不存在 404/40420
 *  - O4 渠道库存：onHand/atp/allocatedRemaining/otherAllocated/freeToAllocate/sellable 口径与 buffer
 *  - 并发：同 requestId 并发仅一次占用；不同 requestId 并发不超分配
 *  - 说明：分配/释放不改变物理库存；数据保留（分配批次最终 CLOSED），不删除历史
 */
const baseUrl = (process.env.OFBIZ_REST_URL || '').replace(/\/+$/, '')
const user = process.env.OFBIZ_REST_USER
const password = process.env.OFBIZ_REST_PASSWORD
const allowWrites = process.env.SMOKE_ALLOW_WRITES === '1'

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

function requireEnv() {
  const missing = []
  if (!baseUrl) missing.push('OFBIZ_REST_URL')
  if (!user) missing.push('OFBIZ_REST_USER')
  if (!password) missing.push('OFBIZ_REST_PASSWORD')
  if (!allowWrites) missing.push('SMOKE_ALLOW_WRITES=1')
  if (missing.length) {
    console.error(`缺少环境变量: ${missing.join(', ')}`)
    process.exit(2)
  }
}

let token = null
async function authToken() {
  const basic = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64')
  const response = await fetch(`${baseUrl}/auth/carpai/token`, {
    method: 'POST',
    headers: {
      Authorization: basic,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Language': 'zh-CN',
    },
  })
  const payload = await response.json().catch(() => null)
  token = payload?.access_token ?? payload?.data?.access_token ?? payload?.token ?? null
  if (!token) {
    throw new Error(`换取服务令牌失败: ${payload?.message || response.status}`)
  }
}

async function call(method, path, body, idempotencyKey, anonymous) {
  const headers = {
    Accept: 'application/json',
    'Accept-Language': 'zh-CN',
  }
  if (!anonymous) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => null)
  return { status: response.status, payload }
}

async function facilityStock(productId, facilityId) {
  const res = await call(
    'GET',
    `/carpai/inventory/${encodeURIComponent(productId)}?facilityId=${encodeURIComponent(facilityId)}`
  )
  const row = Array.isArray(res.payload?.data)
    ? res.payload.data.find((item) => item.facilityId === facilityId)
    : null
  return { onHand: Number(row?.onHand ?? 0), atp: Number(row?.availableToPromise ?? 0) }
}

async function channelInventory(channelCode, productId, query = '') {
  return call(
    'GET',
    `/carpai/channels/${encodeURIComponent(channelCode)}/inventory/${encodeURIComponent(productId)}${query}`
  )
}

function findFacilityRow(invRes, facilityId) {
  const rows = invRes.payload?.data?.facilities || []
  return rows.find((row) => row.facilityId === facilityId) || null
}

async function main() {
  requireEnv()
  await authToken()

  const productId = process.env.SMOKE_PRODUCT_ID || 'CBL-001'
  const facilityId =
    process.env.SMOKE_FACILITY_ID ||
    `CARPAI_FAC_${String(productId).split('-')[0].toUpperCase()}_FG`
  const suffix = Date.now().toString(36).toUpperCase().slice(-7)
  const channelCode = `CA${suffix}`
  const base = `/carpai/channels/${channelCode}`

  // ── 0) 未认证访问被拒 ──
  const unauth = await call('GET', `${base}/allocations`, undefined, undefined, true)
  check('auth.unauthorized.rejected', [401, 403].includes(unauth.status), { status: unauth.status })

  // ── 1) O4 基线：自由可分配口径 ──
  const beforePhysical = await facilityStock(productId, facilityId)
  const invBefore = await channelInventory(channelCode, productId)
  const rowBefore = findFacilityRow(invBefore, facilityId)
  check(
    'channelInventory.baseline.formulas',
    invBefore.status === 200 &&
      invBefore.payload?.code === 0 &&
      invBefore.payload?.data?.channelCode === channelCode &&
      invBefore.payload?.data?.inventoryModeHint === 'SHARED' &&
      rowBefore != null &&
      Math.abs(Number(rowBefore.onHand) - beforePhysical.onHand) < 1e-6 &&
      Math.abs(Number(rowBefore.atp) - beforePhysical.atp) < 1e-6 &&
      Number(rowBefore.allocatedRemaining) === 0 &&
      Math.abs(Number(rowBefore.freeToAllocate) - (Number(rowBefore.atp) - Number(rowBefore.otherAllocated))) < 1e-6 &&
      Math.abs(Number(rowBefore.sellable) - Math.max(0, Number(rowBefore.freeToAllocate))) < 1e-6,
    { invBefore: invBefore.payload, beforePhysical }
  )

  const freeBefore = Number(rowBefore?.freeToAllocate ?? 0)
  const otherBefore = Number(rowBefore?.otherAllocated ?? 0)
  const allocateQty = Math.min(5, Math.floor(freeBefore))
  if (allocateQty < 2) {
    check('baseline.freeToAllocate.enough', false, {
      message: '演示商品自由可分配不足 2，请重载 ext 种子或释放其他渠道分配后重试',
      freeBefore,
      productId,
      facilityId,
    })
    console.log(`\n结果: ${passed} passed, ${failed} failed`)
    process.exit(1)
  }

  // ── 2) O1 参数校验 ──
  const badQty = await call('POST', `${base}/allocations`, {
    requestId: `BADQTY-${suffix}`,
    productId,
    quantity: 0,
  })
  check(
    'create.invalidQuantity.42243',
    badQty.status === 422 && badQty.payload?.code === 42243,
    badQty.payload
  )
  const badChannel = await call('POST', '/carpai/channels/BAD!/allocations', {
    requestId: `BADCH-${suffix}`,
    productId,
    quantity: 1,
  })
  check(
    'create.invalidChannelCode.42243',
    badChannel.status === 422 && badChannel.payload?.code === 42243,
    badChannel.payload
  )
  const missingReq = await call('POST', `${base}/allocations`, { productId, quantity: 1 })
  check(
    'create.missingRequestId.42201',
    missingReq.status === 422 && missingReq.payload?.code === 42201,
    missingReq.payload
  )
  const badProduct = await call('POST', `${base}/allocations`, {
    requestId: `BADPROD-${suffix}`,
    productId: `NO-SUCH-${suffix}`,
    quantity: 1,
  })
  check(
    'create.productNotFound.42243',
    badProduct.status === 422 && badProduct.payload?.code === 42243,
    badProduct.payload
  )
  const mismatchKey = await call(
    'POST',
    `${base}/allocations`,
    { requestId: `KEYA-${suffix}`, productId, quantity: 1 },
    `KEYB-${suffix}`
  )
  check(
    'create.idempotencyHeaderMismatch.42202',
    mismatchKey.status === 422 && mismatchKey.payload?.code === 42202,
    mismatchKey.payload
  )

  // ── 3) O1 创建分配 + 重放 + 冲突 ──
  const requestId1 = `ALLOC-${suffix}-1`
  const createBody = {
    requestId: requestId1,
    productId,
    facilityId,
    quantity: allocateQty,
    note: 'Task4 smoke allocate',
  }
  const created = await call('POST', `${base}/allocations`, createBody, requestId1)
  const doc1 = created.payload?.data
  check(
    'create.201.allocateDocument',
    created.status === 201 &&
      created.payload?.code === 0 &&
      doc1?.channelCode === channelCode &&
      doc1?.productId === productId &&
      doc1?.facilityId === facilityId &&
      Number(doc1?.quantity) === allocateQty &&
      Number(doc1?.consumedQuantity) === 0 &&
      Number(doc1?.releasedQuantity) === 0 &&
      Number(doc1?.remainingQuantity) === allocateQty &&
      doc1?.statusId === 'ACTIVE' &&
      doc1?.idempotentReplay === false &&
      !!doc1?.allocationId,
    created
  )

  const physicalAfterCreate = await facilityStock(productId, facilityId)
  check(
    'create.physicalStockUnchanged',
    Math.abs(physicalAfterCreate.onHand - beforePhysical.onHand) < 1e-6 &&
      Math.abs(physicalAfterCreate.atp - beforePhysical.atp) < 1e-6,
    { beforePhysical, physicalAfterCreate }
  )

  const replayCreate = await call('POST', `${base}/allocations`, createBody, requestId1)
  check(
    'create.replay.200.idempotentReplay',
    replayCreate.status === 200 &&
      replayCreate.payload?.code === 0 &&
      replayCreate.payload?.data?.allocationId === doc1?.allocationId &&
      replayCreate.payload?.data?.idempotentReplay === true &&
      Number(replayCreate.payload?.data?.remainingQuantity) === allocateQty,
    replayCreate
  )

  const conflictCreate = await call('POST', `${base}/allocations`, {
    ...createBody,
    quantity: allocateQty + 1,
  })
  check(
    'create.sameRequestIdDifferentBody.40901',
    conflictCreate.status === 409 && conflictCreate.payload?.code === 40901,
    conflictCreate.payload
  )

  // ── 4) O2 查询列表 ──
  const listRes = await call(
    'GET',
    `${base}/allocations?productId=${encodeURIComponent(productId)}&facilityId=${encodeURIComponent(facilityId)}&statusId=ACTIVE`
  )
  const listed = (listRes.payload?.data?.items || []).find((item) => item.allocationId === doc1?.allocationId)
  check(
    'list.returnsAllocation',
    listRes.status === 200 &&
      listRes.payload?.code === 0 &&
      listRes.payload?.data?.total >= 1 &&
      listed != null &&
      Number(listed.remainingQuantity) === allocateQty &&
      listed.idempotentReplay === false,
    listRes.payload
  )

  // ── 5) O4 分配后口径：allocatedRemaining / freeToAllocate / sellable ──
  const invAfterAlloc = await channelInventory(channelCode, productId)
  const rowAfterAlloc = findFacilityRow(invAfterAlloc, facilityId)
  const expectedFreeAfterAlloc = freeBefore - allocateQty
  check(
    'channelInventory.afterAllocate.dedicatedFormulas',
    invAfterAlloc.status === 200 &&
      invAfterAlloc.payload?.data?.inventoryModeHint === 'DEDICATED' &&
      Math.abs(Number(rowAfterAlloc?.allocatedRemaining) - allocateQty) < 1e-6 &&
      Math.abs(Number(rowAfterAlloc?.otherAllocated) - otherBefore) < 1e-6 &&
      Math.abs(Number(rowAfterAlloc?.freeToAllocate) - expectedFreeAfterAlloc) < 1e-6 &&
      Math.abs(Number(rowAfterAlloc?.sellable) - allocateQty) < 1e-6,
    { invAfterAlloc: invAfterAlloc.payload, expectedFreeAfterAlloc }
  )

  // ── 6) 可分配不足 42244 ──
  const overAllocQty = Math.max(1, Number(rowAfterAlloc?.freeToAllocate ?? 0)) + 1
  const overAlloc = await call('POST', `${base}/allocations`, {
    requestId: `ALLOC-${suffix}-OVER`,
    productId,
    facilityId,
    quantity: overAllocQty,
  })
  check(
    'create.freeToAllocateInsufficient.42244',
    overAlloc.status === 422 && overAlloc.payload?.code === 42244,
    overAlloc.payload
  )
  const listAfterOver = await call('GET', `${base}/allocations?productId=${encodeURIComponent(productId)}`)
  const overCreated = (listAfterOver.payload?.data?.items || []).some(
    (item) => item.requestId === `ALLOC-${suffix}-OVER`
  )
  check('create.insufficient.noSideEffect', !overCreated, listAfterOver.payload)

  // ── 7) O3 释放：部分释放 / 重放 / 冲突 / 超额 / 全量关闭 ──
  const allocationId = doc1?.allocationId
  const releaseReq1 = `REL-${suffix}-1`
  const releasePartial = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: releaseReq1, quantity: 1, note: 'partial release' },
    releaseReq1
  )
  const releaseDoc1 = releasePartial.payload?.data
  check(
    'release.partial.201',
    releasePartial.status === 201 &&
      releasePartial.payload?.code === 0 &&
      Number(releaseDoc1?.releasedQuantity) === 1 &&
      Number(releaseDoc1?.remainingQuantity) === allocateQty - 1 &&
      releaseDoc1?.statusId === 'ACTIVE' &&
      releaseDoc1?.idempotentReplay === false,
    releasePartial
  )

  const releaseReplay = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: releaseReq1, quantity: 1, note: 'partial release' },
    releaseReq1
  )
  check(
    'release.replay.200.noDoubleRelease',
    releaseReplay.status === 200 &&
      releaseReplay.payload?.code === 0 &&
      releaseReplay.payload?.data?.idempotentReplay === true &&
      Number(releaseReplay.payload?.data?.releasedQuantity) === 1 &&
      Number(releaseReplay.payload?.data?.remainingQuantity) === allocateQty - 1,
    releaseReplay
  )

  const releaseConflict = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: releaseReq1, quantity: 2 }
  )
  check(
    'release.sameRequestIdDifferentBody.40901',
    releaseConflict.status === 409 && releaseConflict.payload?.code === 40901,
    releaseConflict.payload
  )

  const remainingNow = allocateQty - 1
  const releaseOver = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: `REL-${suffix}-OVER`, quantity: remainingNow + 1 }
  )
  check(
    'release.exceedsRemaining.42245',
    releaseOver.status === 422 && releaseOver.payload?.code === 42245,
    releaseOver.payload
  )
  const listAfterOverRelease = await call(
    'GET',
    `${base}/allocations?productId=${encodeURIComponent(productId)}`
  )
  const afterOverReleaseRow = (listAfterOverRelease.payload?.data?.items || []).find(
    (item) => item.allocationId === allocationId
  )
  check(
    'release.overRelease.noSideEffect',
    Number(afterOverReleaseRow?.releasedQuantity) === 1 &&
      Number(afterOverReleaseRow?.remainingQuantity) === remainingNow,
    afterOverReleaseRow
  )

  const releaseFull = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: `REL-${suffix}-FULL` }
  )
  check(
    'release.fullOmittedQuantity.closed',
    releaseFull.status === 201 &&
      releaseFull.payload?.code === 0 &&
      Number(releaseFull.payload?.data?.remainingQuantity) === 0 &&
      Number(releaseFull.payload?.data?.releasedQuantity) === allocateQty &&
      releaseFull.payload?.data?.statusId === 'CLOSED',
    releaseFull
  )

  const releaseClosed = await call(
    'POST',
    `${base}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: `REL-${suffix}-CLOSED`, quantity: 1 }
  )
  check(
    'release.closedAllocation.40909',
    releaseClosed.status === 409 && releaseClosed.payload?.code === 40909,
    releaseClosed.payload
  )

  const releaseWrongChannel = await call(
    'POST',
    `/carpai/channels/OTHER${suffix}/allocations/${encodeURIComponent(allocationId)}/release`,
    { requestId: `REL-${suffix}-XCH` }
  )
  check(
    'release.crossChannelOrMissing.40420',
    releaseWrongChannel.status === 404 && releaseWrongChannel.payload?.code === 40420,
    releaseWrongChannel.payload
  )
  const releaseMissing = await call(
    'POST',
    `${base}/allocations/999999999/release`,
    { requestId: `REL-${suffix}-NONE` }
  )
  check(
    'release.missingAllocation.40420',
    releaseMissing.status === 404 && releaseMissing.payload?.code === 40420,
    releaseMissing.payload
  )

  // 释放完成后自由可分配回到基线
  const invAfterRelease = await channelInventory(channelCode, productId)
  const rowAfterRelease = findFacilityRow(invAfterRelease, facilityId)
  check(
    'channelInventory.afterRelease.freeRestored',
    Math.abs(Number(rowAfterRelease?.allocatedRemaining) - 0) < 1e-6 &&
      Math.abs(Number(rowAfterRelease?.freeToAllocate) - freeBefore) < 1e-6 &&
      invAfterRelease.payload?.data?.inventoryModeHint === 'SHARED',
    { invAfterRelease: invAfterRelease.payload }
  )

  // ── 8) O4 buffer 与错误分支 ──
  const invBuffer = await channelInventory(
    channelCode,
    productId,
    `?facilityId=${encodeURIComponent(facilityId)}&buffer=1`
  )
  const rowBuffer = findFacilityRow(invBuffer, facilityId)
  check(
    'channelInventory.buffer.sellableFormula',
    invBuffer.status === 200 &&
      Math.abs(Number(rowBuffer?.freeToAllocate) - freeBefore) < 1e-6 &&
      Math.abs(Number(rowBuffer?.sellable) - Math.max(0, freeBefore - 1)) < 1e-6,
    invBuffer.payload
  )
  const invMissingProduct = await channelInventory(channelCode, `NO-SUCH-${suffix}`)
  check(
    'channelInventory.productNotFound.40401',
    invMissingProduct.status === 404 && invMissingProduct.payload?.code === 40401,
    invMissingProduct.payload
  )
  const invBadChannel = await channelInventory('BAD!', productId)
  check(
    'channelInventory.invalidChannel.42243',
    invBadChannel.status === 422 && invBadChannel.payload?.code === 42243,
    invBadChannel.payload
  )
  const invBadBuffer = await channelInventory(
    channelCode,
    productId,
    `?facilityId=${encodeURIComponent(facilityId)}&buffer=-1`
  )
  check(
    'channelInventory.negativeBuffer.42243',
    invBadBuffer.status === 422 && invBadBuffer.payload?.code === 42243,
    invBadBuffer.payload
  )

  // ── 9) 并发：同 requestId 仅一次占用 ──
  const sameReqId = `CONC-SAME-${suffix}`
  const sameBody = { requestId: sameReqId, productId, facilityId, quantity: 1 }
  const sameResults = await Promise.all([
    call('POST', `${base}/allocations`, sameBody, sameReqId),
    call('POST', `${base}/allocations`, sameBody, sameReqId),
  ])
  const sameOk = sameResults.filter((res) => res.payload?.code === 0)
  const sameIds = new Set(sameOk.map((res) => res.payload?.data?.allocationId))
  const sameStatuses = sameResults.map((res) => res.status).sort()
  check(
    'concurrency.sameRequestId.singleAllocation',
    sameOk.length === 2 &&
      sameIds.size === 1 &&
      sameStatuses.includes(200) &&
      sameStatuses.includes(201) &&
      sameOk.some((res) => res.payload?.data?.idempotentReplay === false) &&
      sameOk.some((res) => res.payload?.data?.idempotentReplay === true),
    sameResults.map((res) => ({ status: res.status, payload: res.payload }))
  )

  // 释放掉并发同键分配，恢复自由可分配
  const sameAllocationId = [...sameIds][0]
  if (sameAllocationId) {
    await call('POST', `${base}/allocations/${encodeURIComponent(sameAllocationId)}/release`, {
      requestId: `REL-SAME-${suffix}`,
    })
  }

  // ── 10) 并发：不同 requestId 不超分配 ──
  const invBeforeRace = await channelInventory(channelCode, productId)
  const rowBeforeRace = findFacilityRow(invBeforeRace, facilityId)
  const freeBeforeRace = Number(rowBeforeRace?.freeToAllocate ?? 0)
  const raceQty = Math.max(1, Math.floor(freeBeforeRace))
  if (freeBeforeRace < 1) {
    check('concurrency.differentRequestId.freeEnough', false, { freeBeforeRace })
  } else {
    const raceResults = await Promise.all([
      call('POST', `${base}/allocations`, {
        requestId: `CONC-A-${suffix}`,
        productId,
        facilityId,
        quantity: raceQty,
      }),
      call('POST', `${base}/allocations`, {
        requestId: `CONC-B-${suffix}`,
        productId,
        facilityId,
        quantity: raceQty,
      }),
    ])
    const raceSuccess = raceResults.filter((res) => res.payload?.code === 0 && res.status === 201)
    const raceInsufficient = raceResults.filter(
      (res) => res.status === 422 && res.payload?.code === 42244
    )
    const invAfterRace = await channelInventory(channelCode, productId)
    const rowAfterRace = findFacilityRow(invAfterRace, facilityId)
    const allocatedAfterRace = Number(rowAfterRace?.allocatedRemaining ?? -1)
    const freeAfterRace = Number(rowAfterRace?.freeToAllocate ?? -1)
    check(
      'concurrency.differentRequestId.noOverAllocation',
      raceSuccess.length === 1 &&
        raceInsufficient.length === 1 &&
        allocatedAfterRace <= raceQty + 1e-6 &&
        freeAfterRace >= -1e-6 &&
        Math.abs(freeAfterRace - (freeBeforeRace - raceQty)) < 1e-6,
      {
        raceQty,
        freeBeforeRace,
        allocatedAfterRace,
        freeAfterRace,
        results: raceResults.map((res) => ({ status: res.status, payload: res.payload })),
      }
    )
    const raceAllocationId = raceSuccess[0]?.payload?.data?.allocationId
    if (raceAllocationId) {
      await call('POST', `${base}/allocations/${encodeURIComponent(raceAllocationId)}/release`, {
        requestId: `REL-RACE-${suffix}`,
      })
    }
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
