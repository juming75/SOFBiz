#!/usr/bin/env node
/**
 * 仓储/价格闭环冒烟（F2 退货回补 + F3 进货价与低价守卫）。
 *
 * 必须显式提供凭据与写入许可（无内置默认值）：
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ORDER_EXTERNAL_ID / SMOKE_ORDER_ITEM_SEQ  （用于创建退货单的渠道订单）
 *   SMOKE_ALLOW_WRITES=1
 *
 * 覆盖：
 *  - 成本模型：读取基线、维护物流/资金/人工成本、负数成本拒绝（42235）
 *  - 低价守卫：成交价 <= 进货价阻断（42236）、高于进货价 PASS
 *  - 例外审批：申请 -> 未审批不可用 -> 审批 -> 放行 -> 重复审批 40906 -> 低于最低价阻断
 *  - 退货回补：创建退货单 -> 收货（商品仓 -N / 售后仓 +N）-> 重放幂等 -> 超收 42233
 *  - 清理：把收货数量反向调拨回商品仓，避免残留演示余额
 */
const baseUrl = (process.env.OFBIZ_REST_URL || '').replace(/\/+$/, '')
const user = process.env.OFBIZ_REST_USER
const password = process.env.OFBIZ_REST_PASSWORD
const allowWrites = process.env.SMOKE_ALLOW_WRITES === '1'
const orderExternalId = process.env.SMOKE_ORDER_EXTERNAL_ID
const orderItemSeq = process.env.SMOKE_ORDER_ITEM_SEQ || '00001'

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
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail)}` : ''}`)
  }
}

function requireEnv() {
  const missing = []
  if (!baseUrl) missing.push('OFBIZ_REST_URL')
  if (!user) missing.push('OFBIZ_REST_USER')
  if (!password) missing.push('OFBIZ_REST_PASSWORD')
  if (!orderExternalId) missing.push('SMOKE_ORDER_EXTERNAL_ID')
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

async function call(method, path, body, idempotencyKey) {
  const headers = {
    Accept: 'application/json',
    'Accept-Language': 'zh-CN',
    Authorization: `Bearer ${token}`,
  }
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

async function facilityOnHand(productId, facilityId) {
  const { payload } = await call('GET', `/carpai/inventory/${encodeURIComponent(productId)}?facilityId=${encodeURIComponent(facilityId)}`)
  const row = Array.isArray(payload?.data) ? payload.data.find((item) => item.facilityId === facilityId) : null
  return Number(row?.onHand ?? row?.quantityOnHandTotal ?? 0)
}

function futureIso(hours = 24) {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString().slice(0, 19)
}

async function main() {
  requireEnv()
  await authToken()

  const productId = process.env.SMOKE_PRODUCT_ID || 'CTN-001'
  const goodsFacility = process.env.SMOKE_GOODS_FACILITY || 'CARPAI_FAC_CTN_GW'
  const afterSaleFacility = process.env.SMOKE_AFTER_SALE_FACILITY || 'CARPAI_FAC_CTN_AS'

  // ── F3 成本模型 ──
  const baseline = await call('GET', `/carpai/costs/${encodeURIComponent(productId)}`)
  check('cost.baseline.readable', baseline.status === 200 && baseline.payload?.code === 0, baseline)
  check(
    'cost.baseline.landedCost>=basePrice',
    Number(baseline.payload?.data?.landedCost) >= Number(baseline.payload?.data?.basePrice),
    baseline.payload?.data
  )

  const update = await call('POST', `/carpai/costs/${encodeURIComponent(productId)}`, {
    logisticsCost: 0.2,
    capitalCost: 0.05,
    laborCost: 0.1,
    otherCost: 0,
    note: 'smoke-f3',
  })
  const landedCost = Number(update.payload?.data?.landedCost)
  const basePrice = Number(update.payload?.data?.basePrice)
  check('cost.update.ok', [200, 201].includes(update.status) && update.payload?.code === 0, update)
  check(
    'cost.update.landedCost=base+components',
    Math.abs(landedCost - (basePrice + 0.35)) < 0.011,
    { landedCost, basePrice }
  )

  const negative = await call('POST', `/carpai/costs/${encodeURIComponent(productId)}`, { logisticsCost: -1 })
  check('cost.negative.rejected', negative.status === 422 && negative.payload?.code === 42235, negative)

  // ── F3 低价守卫 ──
  const blocked = await call('POST', '/carpai/prices/guard', { productId, unitPrice: landedCost, channelType: 'LIVE' })
  check('guard.atCost.blocked', blocked.status === 422 && blocked.payload?.code === 42236, blocked)

  const aboveCost = Number((landedCost + 0.5).toFixed(2))
  const pass = await call('POST', '/carpai/prices/guard', { productId, unitPrice: aboveCost, channelType: 'LIVE' })
  check('guard.aboveCost.pass', pass.status === 200 && pass.payload?.data?.decision === 'PASS', pass)

  // ── F3 例外审批 ──
  const floorPrice = Number((landedCost - 0.5).toFixed(2))
  const exception = await call('POST', '/carpai/prices/exceptions', {
    productId,
    floorPrice,
    reasonTypeId: 'PROMOTION',
    channelType: 'LIVE',
    validTo: futureIso(48),
    note: 'smoke promotion',
  })
  const exceptionId = exception.payload?.data?.exceptionId
  check('exception.request.created', exception.status === 201 && !!exceptionId, exception)

  const unapproved = await call('POST', '/carpai/prices/guard', {
    productId,
    unitPrice: floorPrice,
    channelType: 'LIVE',
    exceptionId,
  })
  check('exception.unapproved.blocked', unapproved.status === 422 && unapproved.payload?.code === 42236, unapproved)

  const approve = await call('POST', `/carpai/prices/exceptions/${encodeURIComponent(exceptionId)}/approve`, {
    decision: 'APPROVED',
    validTo: futureIso(48),
  })
  check('exception.approved', approve.status === 200 && approve.payload?.data?.statusId === 'APPROVED', approve)

  const reapprove = await call('POST', `/carpai/prices/exceptions/${encodeURIComponent(exceptionId)}/approve`, {
    decision: 'REJECTED',
  })
  check('exception.reapprove.conflict', reapprove.status === 409 && reapprove.payload?.code === 40906, reapprove)

  const allowed = await call('POST', '/carpai/prices/guard', {
    productId,
    unitPrice: floorPrice,
    channelType: 'LIVE',
    exceptionId,
  })
  check(
    'exception.approved.allowsFloorPrice',
    allowed.status === 200 && allowed.payload?.data?.decision === 'ALLOWED_BY_EXCEPTION',
    allowed
  )

  const belowFloor = await call('POST', '/carpai/prices/guard', {
    productId,
    unitPrice: Number((floorPrice - 0.1).toFixed(2)),
    channelType: 'LIVE',
    exceptionId,
  })
  check('exception.belowFloor.blocked', belowFloor.status === 422 && belowFloor.payload?.code === 42236, belowFloor)

  // ── F2 退货回补 ──
  const goodsBefore = await facilityOnHand(productId, goodsFacility)
  const afterSaleBefore = await facilityOnHand(productId, afterSaleFacility)

  const caseId = `SMOKE-RET-${Date.now()}`
  const afterSale = await call('POST', '/carpai/after-sales', {
    channelAfterSaleId: caseId,
    channelOrderId: orderExternalId,
    type: 'RETURN',
    reasonCode: 'RTN_NORMAL_RETURN',
    items: [{ orderItemSeqId: orderItemSeq, productId, quantity: 1 }],
    requestedAmount: 1,
  })
  check('return.case.created', afterSale.status === 201 && afterSale.payload?.code === 0, afterSale)

  const receiptRequestId = `SMOKE-RCPT-${Date.now()}`
  const receipt = await call('POST', `/carpai/after-sales/${encodeURIComponent(caseId)}/receive`, {
    requestId: receiptRequestId,
    fromFacilityId: goodsFacility,
    toFacilityId: afterSaleFacility,
    items: [{ productId, quantity: 1 }],
  })
  check('return.receipt.created', receipt.status === 201 && receipt.payload?.code === 0, receipt)

  const goodsAfter = await facilityOnHand(productId, goodsFacility)
  const afterSaleAfter = await facilityOnHand(productId, afterSaleFacility)
  check('return.receipt.goodsMinusN', Math.abs(goodsBefore - 1 - goodsAfter) < 1e-6, {
    goodsBefore,
    goodsAfter,
  })
  check('return.receipt.afterSalePlusN', Math.abs(afterSaleBefore + 1 - afterSaleAfter) < 1e-6, {
    afterSaleBefore,
    afterSaleAfter,
  })
  check('return.receipt.receivedQuantity.written', Number(receipt.payload?.data?.items?.[0]?.receivedQuantity) === 1, receipt.payload?.data)

  const replay = await call('POST', `/carpai/after-sales/${encodeURIComponent(caseId)}/receive`, {
    requestId: receiptRequestId,
    fromFacilityId: goodsFacility,
    toFacilityId: afterSaleFacility,
    items: [{ productId, quantity: 1 }],
  })
  const goodsAfterReplay = await facilityOnHand(productId, goodsFacility)
  check('return.receipt.replay.idempotent', replay.status === 200 && replay.payload?.data?.idempotentReplay === true, replay)
  check('return.receipt.replay.noDoubleDeduct', Math.abs(goodsAfter - goodsAfterReplay) < 1e-6, { goodsAfter, goodsAfterReplay })

  const overReceipt = await call('POST', `/carpai/after-sales/${encodeURIComponent(caseId)}/receive`, {
    requestId: `SMOKE-RCPT-OVER-${Date.now()}`,
    items: [{ productId, quantity: 999 }],
  })
  check('return.receipt.overQuantity.rejected', overReceipt.status === 422 && overReceipt.payload?.code === 42233, overReceipt)

  // ── 清理：把 1 件从售后仓调回商品仓，恢复演示余额 ──
  if (goodsAfter < goodsBefore) {
    const restore = await call('POST', '/carpai/inventory/transfer', {
      productId,
      fromFacilityId: afterSaleFacility,
      toFacilityId: goodsFacility,
      quantity: 1,
      requestId: `SMOKE-RESTORE-${Date.now()}`,
      note: 'smoke cleanup',
    })
    check('cleanup.transfer.back', [200, 201].includes(restore.status) && restore.payload?.code === 0, restore)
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
