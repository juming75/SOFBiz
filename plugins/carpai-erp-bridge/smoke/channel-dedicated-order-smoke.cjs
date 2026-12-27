#!/usr/bin/env node
/**
 * 多渠道协同 Task 5 冒烟：DEDICATED 订单按渠道分配消耗（FEFO）、短缺不回退、重放幂等、并发与 SHARED 兼容。
 *
 * 必须显式提供凭据与写入许可（无内置默认值）：
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ALLOW_WRITES=1
 * 可选：
 *   SMOKE_PRODUCT_ID=CBL-001
 *   SMOKE_FACILITY_ID=CARPAI_FAC_CBL_FG
 *
 * 覆盖：
 *  - 参数校验：非法 channelCode 42243、DEDICATED 缺 channelCode 42243、非法 inventoryMode 42201
 *  - 无分配下单：DEDICATED 不扣任何无分配库存，仅登记短缺（不跨仓回退）
 *  - FEFO 多批次消耗：A1(2)+A2(3) 下单 4 => 消耗 A1 2(CLOSED) + A2 2(剩 1)，明细/流水/分配/订单属性一致
 *  - 短缺部分消耗：剩 1 下单 3 => 扣 1、缺 2、库存未跨仓回退，物理余额仍 > 0
 *  - 订单重放：200 idempotentReplay=true，不重复消耗；同 channelOrderId 不同 inventoryMode 40901
 *  - 并发 DEDICATED 订单：总请求 4 > 分配 3 => 总消耗恰为 3、总短缺 1、无超卖/负库存
 *  - SHARED 兼容：不写 channelAllocation、不触碰分配桶
 *  - 说明：真实消耗演示商品库存（不回补），演示余额需重载 ext 种子恢复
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
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail).slice(0, 1000)}` : ''}`)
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

async function call(method, path, body) {
  const headers = {
    Accept: 'application/json',
    'Accept-Language': 'zh-CN',
    Authorization: `Bearer ${token}`,
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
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

function orderBody(channelOrderId, productId, quantity, extras = {}) {
  const total = (10 * quantity).toFixed(2)
  return {
    channelOrderId,
    storeId: '9000',
    customer: { partyId: 'DemoCustCompany', email: 'buyer@example.com', name: 'DEDICATED 消耗冒烟' },
    currencyUomId: 'CNY',
    lines: [
      {
        lineId: 'li_1',
        productId,
        quantity,
        unitPrice: '10.00',
        uomId: 'UOM_PIECE',
        discountAmount: '0.00',
      },
    ],
    totals: {
      subtotal: total,
      discount: '0.00',
      shipping: '0.00',
      tax: '0.00',
      grandTotal: total,
    },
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
    note: 'Task5 dedicated-order smoke',
    ...extras,
  }
}

async function createOrder(channelOrderId, productId, quantity, extras) {
  return call('POST', '/carpai/orders', orderBody(channelOrderId, productId, quantity, extras))
}

function allocationMap(doc) {
  const map = {}
  for (const row of doc?.allocations || []) map[row.allocationId] = Number(row.consumedQuantity)
  return map
}

async function main() {
  requireEnv()
  await authToken()

  const productId = process.env.SMOKE_PRODUCT_ID || 'CBL-001'
  const facilityId =
    process.env.SMOKE_FACILITY_ID ||
    `CARPAI_FAC_${String(productId).split('-')[0].toUpperCase()}_FG`
  const suffix = Date.now().toString(36).toUpperCase().slice(-7)
  const channelCode = `OD${suffix}`
  const base = `/carpai/channels/${channelCode}`

  // ── 1) 参数校验 ──
  const badChannel = await createOrder(`BAD-CH-${suffix}`, productId, 1, {
    channelCode: 'bad code!',
  })
  check(
    'order.invalidChannelCode.42243',
    badChannel.status === 422 && badChannel.payload?.code === 42243,
    badChannel.payload
  )
  const missingChannel = await createOrder(`NO-CH-${suffix}`, productId, 1, {
    inventoryMode: 'DEDICATED',
  })
  check(
    'order.dedicatedWithoutChannel.42243',
    missingChannel.status === 422 && missingChannel.payload?.code === 42243,
    missingChannel.payload
  )
  const badMode = await createOrder(`BAD-MODE-${suffix}`, productId, 1, {
    channelCode,
    inventoryMode: 'WEIRD',
  })
  check(
    'order.invalidInventoryMode.42201',
    badMode.status === 422 && badMode.payload?.code === 42201,
    badMode.payload
  )

  // ── 2) 无分配下单：不回退无分配库存 ──
  const onHandBeforeNoAlloc = (await facilityStock(productId, facilityId)).onHand
  const noAllocOrder = await createOrder(`NOALLOC-${suffix}`, productId, 1, {
    channelCode,
    inventoryMode: 'DEDICATED',
  })
  const noAllocDeduction = noAllocOrder.payload?.data?.inventoryDeduction
  const onHandAfterNoAlloc = (await facilityStock(productId, facilityId)).onHand
  check(
    'dedicated.noAllocation.noFallbackShortage',
    noAllocOrder.status === 201 &&
      noAllocOrder.payload?.code === 0 &&
      noAllocDeduction?.statusId === 'DEDUCTION_SHORTAGE' &&
      Number(noAllocDeduction?.totalDeducted) === 0 &&
      Number(noAllocDeduction?.totalShortage) === 1 &&
      noAllocDeduction?.channelAllocation?.channelCode === channelCode &&
      noAllocDeduction?.channelAllocation?.inventoryMode === 'DEDICATED' &&
      Number(noAllocDeduction?.channelAllocation?.consumedTotal) === 0 &&
      Number(noAllocDeduction?.channelAllocation?.shortageQuantity) === 1 &&
      Array.isArray(noAllocDeduction?.channelAllocation?.allocations) &&
      noAllocDeduction.channelAllocation.allocations.length === 0 &&
      Math.abs(onHandAfterNoAlloc - onHandBeforeNoAlloc) < 1e-6,
    { response: noAllocOrder.payload, onHandBeforeNoAlloc, onHandAfterNoAlloc }
  )

  // ── 3) FEFO 多批次消耗 ──
  const invRes = await call('GET', `${base}/inventory/${encodeURIComponent(productId)}`)
  const invRow = (invRes.payload?.data?.facilities || []).find((row) => row.facilityId === facilityId)
  const freeNow = Number(invRow?.freeToAllocate ?? 0)
  if (freeNow < 9) {
    check('baseline.freeToAllocate.enough', false, { freeNow, productId, facilityId })
    console.log(`\n结果: ${passed} passed, ${failed} failed`)
    process.exit(1)
  }

  const alloc1 = await call('POST', `${base}/allocations`, {
    requestId: `A1-${suffix}`,
    productId,
    facilityId,
    quantity: 2,
  })
  const alloc2 = await call('POST', `${base}/allocations`, {
    requestId: `A2-${suffix}`,
    productId,
    facilityId,
    quantity: 3,
  })
  const allocId1 = alloc1.payload?.data?.allocationId
  const allocId2 = alloc2.payload?.data?.allocationId
  check(
    'setup.allocations.created',
    alloc1.status === 201 && alloc2.status === 201 && !!allocId1 && !!allocId2,
    { alloc1: alloc1.payload, alloc2: alloc2.payload }
  )

  const onHandBeforeOrder1 = (await facilityStock(productId, facilityId)).onHand
  const orderId1 = `FEFO-${suffix}`
  const orderBody1 = orderBody(orderId1, productId, 4, {
    channelCode,
    inventoryMode: 'DEDICATED',
  })
  const order1 = await call('POST', '/carpai/orders', orderBody1)
  const deduction1 = order1.payload?.data?.inventoryDeduction
  const allocSummary1 = deduction1?.channelAllocation
  const consumedMap1 = allocationMap(allocSummary1)
  const onHandAfterOrder1 = (await facilityStock(productId, facilityId)).onHand
  check(
    'dedicated.fefo.consumesAcrossBatches',
    order1.status === 201 &&
      order1.payload?.code === 0 &&
      deduction1?.statusId === 'DEDUCTION_COMPLETED' &&
      Number(deduction1?.totalRequested) === 4 &&
      Number(deduction1?.totalDeducted) === 4 &&
      Number(deduction1?.totalShortage) === 0 &&
      allocSummary1?.channelCode === channelCode &&
      allocSummary1?.inventoryMode === 'DEDICATED' &&
      Number(allocSummary1?.consumedTotal) === 4 &&
      Number(allocSummary1?.shortageQuantity) === 0 &&
      consumedMap1[allocId1] === 2 &&
      consumedMap1[allocId2] === 2 &&
      Math.abs(onHandAfterOrder1 - (onHandBeforeOrder1 - 4)) < 1e-6,
    { response: order1.payload, consumedMap1, onHandBeforeOrder1, onHandAfterOrder1 }
  )

  const listAfter1 = await call('GET', `${base}/allocations?productId=${encodeURIComponent(productId)}`)
  const rowsAfter1 = listAfter1.payload?.data?.items || []
  const row1After1 = rowsAfter1.find((row) => row.allocationId === allocId1)
  const row2After1 = rowsAfter1.find((row) => row.allocationId === allocId2)
  check(
    'dedicated.allocations.consumedAndClosed',
    row1After1?.statusId === 'CLOSED' &&
      Number(row1After1?.consumedQuantity) === 2 &&
      Number(row1After1?.remainingQuantity) === 0 &&
      row2After1?.statusId === 'ACTIVE' &&
      Number(row2After1?.consumedQuantity) === 2 &&
      Number(row2After1?.remainingQuantity) === 1,
    { row1After1, row2After1 }
  )

  const invAfterOrder1 = await call('GET', `${base}/inventory/${encodeURIComponent(productId)}`)
  const invRowAfter1 = (invAfterOrder1.payload?.data?.facilities || []).find(
    (row) => row.facilityId === facilityId
  )
  check(
    'dedicated.channelInventory.remainingMatchesLedger',
    invAfterOrder1.payload?.data?.inventoryModeHint === 'DEDICATED' &&
      Math.abs(Number(invRowAfter1?.allocatedRemaining) - 1) < 1e-6 &&
      Math.abs(Number(invRowAfter1?.sellable) - 1) < 1e-6,
    invAfterOrder1.payload
  )

  // 订单重放：不重复扣减/消耗
  const replayOrder1 = await call('POST', '/carpai/orders', orderBody1)
  const replayDeduction1 = replayOrder1.payload?.data?.inventoryDeduction
  const onHandAfterReplay1 = (await facilityStock(productId, facilityId)).onHand
  const listAfterReplay = await call('GET', `${base}/allocations?productId=${encodeURIComponent(productId)}`)
  const row2AfterReplay = (listAfterReplay.payload?.data?.items || []).find(
    (row) => row.allocationId === allocId2
  )
  check(
    'order.replay.idempotentNoDoubleConsume',
    replayOrder1.status === 200 &&
      replayOrder1.payload?.code === 0 &&
      replayDeduction1?.idempotentReplay === true &&
      replayDeduction1?.deductionId === deduction1?.deductionId &&
      Number(replayDeduction1?.channelAllocation?.consumedTotal) === 4 &&
      allocationMap(replayDeduction1?.channelAllocation)[allocId2] === 2 &&
      Math.abs(onHandAfterReplay1 - onHandAfterOrder1) < 1e-6 &&
      Number(row2AfterReplay?.consumedQuantity) === 2,
    { replay: replayOrder1.payload, onHandAfterOrder1, onHandAfterReplay1, row2AfterReplay }
  )

  const conflictMode = await createOrder(orderId1, productId, 4, {
    channelCode,
    inventoryMode: 'SHARED',
  })
  check(
    'order.sameChannelOrderIdDifferentMode.40901',
    conflictMode.status === 409 && conflictMode.payload?.code === 40901,
    conflictMode.payload
  )

  // ── 4) 部分消耗 + 短缺：不跨仓回退 ──
  const onHandBeforeOrder2 = (await facilityStock(productId, facilityId)).onHand
  const order2 = await createOrder(`SHORT-${suffix}`, productId, 3, {
    channelCode,
    inventoryMode: 'DEDICATED',
  })
  const deduction2 = order2.payload?.data?.inventoryDeduction
  const summary2 = deduction2?.channelAllocation
  const onHandAfterOrder2 = (await facilityStock(productId, facilityId)).onHand
  check(
    'dedicated.shortage.partialConsumeAndShortage',
    order2.status === 201 &&
      order2.payload?.code === 0 &&
      deduction2?.statusId === 'DEDUCTION_SHORTAGE' &&
      Number(deduction2?.totalRequested) === 3 &&
      Number(deduction2?.totalDeducted) === 1 &&
      Number(deduction2?.totalShortage) === 2 &&
      Number(summary2?.consumedTotal) === 1 &&
      Number(summary2?.shortageQuantity) === 2 &&
      allocationMap(summary2)[allocId2] === 1 &&
      Math.abs(onHandAfterOrder2 - (onHandBeforeOrder2 - 1)) < 1e-6 &&
      onHandAfterOrder2 > 0,
    { response: order2.payload, onHandBeforeOrder2, onHandAfterOrder2 }
  )
  check(
    'dedicated.shortage.recordsShortageWarning',
    Array.isArray(order2.payload?.data?.warnings) &&
      order2.payload.data.warnings.some((item) => String(item).includes('短缺') || String(item).includes('shortage')),
    order2.payload?.data?.warnings
  )

  const listAfter2 = await call('GET', `${base}/allocations?statusId=ACTIVE&productId=${encodeURIComponent(productId)}`)
  const activeAfter2 = listAfter2.payload?.data?.items || []
  check(
    'dedicated.shortage.allAllocationsDrained',
    activeAfter2.length === 0,
    listAfter2.payload
  )

  // ── 5) 并发 DEDICATED 订单：总请求 4 > 分配 3 ──
  const alloc3 = await call('POST', `${base}/allocations`, {
    requestId: `A3-${suffix}`,
    productId,
    facilityId,
    quantity: 3,
  })
  const allocId3 = alloc3.payload?.data?.allocationId
  const onHandBeforeRace = (await facilityStock(productId, facilityId)).onHand
  const [raceA, raceB] = await Promise.all([
    createOrder(`RACE-A-${suffix}`, productId, 2, { channelCode, inventoryMode: 'DEDICATED' }),
    createOrder(`RACE-B-${suffix}`, productId, 2, { channelCode, inventoryMode: 'DEDICATED' }),
  ])
  const dedA = raceA.payload?.data?.inventoryDeduction
  const dedB = raceB.payload?.data?.inventoryDeduction
  const onHandAfterRace = (await facilityStock(productId, facilityId)).onHand
  const allocRowsAfterRace = (
    await call('GET', `${base}/allocations?productId=${encodeURIComponent(productId)}`)
  ).payload?.data?.items || []
  const alloc3After = allocRowsAfterRace.find((row) => row.allocationId === allocId3)
  const totalDeductedRace = Number(dedA?.totalDeducted ?? -1) + Number(dedB?.totalDeducted ?? -1)
  const totalShortageRace = Number(dedA?.totalShortage ?? -1) + Number(dedB?.totalShortage ?? -1)
  check(
    'concurrency.dedicated.noOverConsumption',
    raceA.status === 201 &&
      raceB.status === 201 &&
      totalDeductedRace === 3 &&
      totalShortageRace === 1 &&
      Number(alloc3After?.consumedQuantity) === 3 &&
      Number(alloc3After?.remainingQuantity) === 0 &&
      alloc3After?.statusId === 'CLOSED' &&
      Math.abs(onHandAfterRace - (onHandBeforeRace - 3)) < 1e-6 &&
      onHandAfterRace >= 0,
    {
      raceA: { status: raceA.status, deduction: dedA },
      raceB: { status: raceB.status, deduction: dedB },
      alloc3After,
      onHandBeforeRace,
      onHandAfterRace,
    }
  )

  // ── 6) SHARED 兼容：不返回 channelAllocation、不触碰分配桶 ──
  const alloc4 = await call('POST', `${base}/allocations`, {
    requestId: `A4-${suffix}`,
    productId,
    facilityId,
    quantity: 2,
  })
  const allocId4 = alloc4.payload?.data?.allocationId
  const onHandBeforeShared = (await facilityStock(productId, facilityId)).onHand
  const sharedOrder = await createOrder(`SHARED-${suffix}`, productId, 1, {
    channelCode,
    inventoryMode: 'SHARED',
  })
  const sharedDeduction = sharedOrder.payload?.data?.inventoryDeduction
  const onHandAfterShared = (await facilityStock(productId, facilityId)).onHand
  const listAfterShared = await call('GET', `${base}/allocations?productId=${encodeURIComponent(productId)}`)
  const alloc4After = (listAfterShared.payload?.data?.items || []).find(
    (row) => row.allocationId === allocId4
  )
  check(
    'shared.behaviorUnchanged.noAllocationTouch',
    sharedOrder.status === 201 &&
      sharedOrder.payload?.code === 0 &&
      sharedDeduction?.statusId === 'DEDUCTION_COMPLETED' &&
      Number(sharedDeduction?.totalDeducted) === 1 &&
      sharedDeduction?.channelAllocation === undefined &&
      Number(alloc4After?.consumedQuantity) === 0 &&
      Number(alloc4After?.remainingQuantity) === 2 &&
      Math.abs(onHandAfterShared - (onHandBeforeShared - 1)) < 1e-6,
    { response: sharedOrder.payload, alloc4After, onHandBeforeShared, onHandAfterShared }
  )

  // 清理：释放剩余分配
  if (allocId4) {
    await call('POST', `${base}/allocations/${encodeURIComponent(allocId4)}/release`, {
      requestId: `REL-${suffix}`,
    })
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
