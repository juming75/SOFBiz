#!/usr/bin/env node
/**
 * R3 销售出库硬扣减冒烟（仓储/价格 P1 闭环）。
 *
 * 必须显式提供凭据与写入许可（无内置默认值）：
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   SMOKE_ALLOW_WRITES=1
 * 可选：
 *   SMOKE_PRODUCT_ID=CTN-001
 *   SMOKE_GOODS_FACILITY=CARPAI_FAC_CTN_GW
 *   SMOKE_FG_FACILITY=CARPAI_FAC_CTN_FG        （清理回补来源仓，须有余额）
 *   SMOKE_SHORTAGE_PRODUCT_ID                  （默认自动探测一个商品仓无可用库存的商品）
 *
 * 覆盖：
 *  - 建单自动硬扣减：POST /orders 响应带 inventoryDeduction，商品仓镜像仓(GW) 优先、不足从成品仓(FG)补扣，合计 onHand -N
 *  - 幂等重放：同 channelOrderId 重放返回 200 + idempotentReplay=true，不重复扣减
 *  - 补扣入口：POST /orders/{orderId}/inventory-deduct 返回 200 重放；GET /orders/{orderId}/inventory-deduction 可查
 *  - 不存在订单：GET 扣减单返回 404 / 40401
 *  - 可用不足：按可用量扣减并登记 shortage（DEDUCTION_SHORTAGE），不产生负库存
 *  - 说明：本轮为模拟真实销售，N 件库存会被真实消耗（不虚构回补），演示余额需重载 ext 种子恢复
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
    console.log(`FAIL ${name}${detail ? ` :: ${JSON.stringify(detail)}` : ''}`)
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
  const { payload } = await call(
    'GET',
    `/carpai/inventory/${encodeURIComponent(productId)}?facilityId=${encodeURIComponent(facilityId)}`
  )
  const row = Array.isArray(payload?.data)
    ? payload.data.find((item) => item.facilityId === facilityId)
    : null
  return Number(row?.onHand ?? row?.quantityOnHandTotal ?? 0)
}

function orderBody(channelOrderId, productId, quantity, unitPrice) {
  const total = (Number(unitPrice) * quantity).toFixed(2)
  return {
    channelOrderId,
    storeId: '9000',
    customer: { partyId: 'DemoCustCompany', email: 'buyer@example.com', name: '销售出库扣减冒烟' },
    currencyUomId: 'CNY',
    lines: [
      {
        lineId: 'li_1',
        productId,
        quantity,
        unitPrice: Number(unitPrice).toFixed(2),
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
    note: 'R3 sales-deduction smoke',
  }
}

const SHORTAGE_CANDIDATES = [
  { productId: 'SEN-001', facilityId: 'CARPAI_FAC_SEN_GW', fallbackFacilityId: 'CARPAI_FAC_SEN_FG' },
  { productId: 'STL-001', facilityId: 'CARPAI_FAC_STL_GW', fallbackFacilityId: 'CARPAI_FAC_STL_FG' },
]

async function discoverShortageProduct() {
  if (process.env.SMOKE_SHORTAGE_PRODUCT_ID) {
    return {
      productId: process.env.SMOKE_SHORTAGE_PRODUCT_ID,
      facilityId: process.env.SMOKE_SHORTAGE_FACILITY || 'CARPAI_FAC_GOODS',
      fallbackFacilityId: process.env.SMOKE_SHORTAGE_FALLBACK_FACILITY || '',
    }
  }
  for (const candidate of SHORTAGE_CANDIDATES) {
    const product = await call('GET', `/carpai/products/${encodeURIComponent(candidate.productId)}`)
    if (product.status !== 200 || product.payload?.code !== 0) continue
    const gw = await facilityOnHand(candidate.productId, candidate.facilityId)
    const fg = await facilityOnHand(candidate.productId, candidate.fallbackFacilityId)
    if (gw <= 0 && fg <= 0) return candidate
  }
  return null
}

async function main() {
  requireEnv()
  await authToken()

  const productId = process.env.SMOKE_PRODUCT_ID || 'CTN-001'
  const goodsFacility = process.env.SMOKE_GOODS_FACILITY || 'CARPAI_FAC_CTN_GW'
  const fgFacility = process.env.SMOKE_FG_FACILITY || 'CARPAI_FAC_CTN_FG'
  const quantity = 2
  const unitPrice = '3.50'

  const gwBefore = await facilityOnHand(productId, goodsFacility)
  const fgBefore = await facilityOnHand(productId, fgFacility)
  const totalBefore = gwBefore + fgBefore
  check('stock.baseline.enough', totalBefore >= quantity, { gwBefore, fgBefore, totalBefore })

  // ── 建单自动硬扣减：商品仓镜像仓优先，不足从成品仓补扣 ──
  // 注意：OrderHeader.externalId 列宽 varchar(20)，渠道单号必须 ≤20 字符
  const channelOrderId = `SD${Date.now().toString(36)}`
  const body = orderBody(channelOrderId, productId, quantity, unitPrice)
  const created = await call('POST', '/carpai/orders', body, channelOrderId)
  const createdOrderId = created.payload?.data?.ofbizOrderId
  const deduction = created.payload?.data?.inventoryDeduction
  check(
    'order.create.201.withDeduction',
    created.status === 201 && created.payload?.code === 0 && !!createdOrderId,
    created
  )
  const item = deduction?.items?.[0]
  const expectedGwTaken = Math.min(Math.max(gwBefore, 0), quantity)
  const expectedFallbackTaken = quantity - expectedGwTaken
  check(
    'order.create.deduction.completed',
    deduction?.statusId === 'DEDUCTION_COMPLETED' &&
      Number(deduction?.totalRequested) === quantity &&
      Number(deduction?.totalDeducted) === quantity &&
      Number(deduction?.totalShortage) === 0 &&
      deduction?.idempotentReplay === false &&
      item?.facilityId === goodsFacility &&
      Number(item?.fallbackDeductedQuantity ?? 0) === expectedFallbackTaken &&
      (expectedFallbackTaken === 0
        ? !item?.fallbackFacilityId
        : item?.fallbackFacilityId === fgFacility) &&
      Number(item?.deductedQuantity) === quantity,
    { deduction, expectedGwTaken, expectedFallbackTaken }
  )

  const gwAfterCreate = await facilityOnHand(productId, goodsFacility)
  const fgAfterCreate = await facilityOnHand(productId, fgFacility)
  check(
    'stock.decrementedAfterCreate',
    Math.abs(gwAfterCreate - (gwBefore - expectedGwTaken)) < 1e-6 &&
      Math.abs(fgAfterCreate - (fgBefore - expectedFallbackTaken)) < 1e-6 &&
      Math.abs(gwAfterCreate + fgAfterCreate - (totalBefore - quantity)) < 1e-6,
    { gwBefore, gwAfterCreate, fgBefore, fgAfterCreate }
  )

  // ── 幂等重放：同 channelOrderId 不重复扣减 ──
  const replayOrder = await call('POST', '/carpai/orders', body, channelOrderId)
  const replayDeduction = replayOrder.payload?.data?.inventoryDeduction
  check(
    'order.replay.200.idempotentDeduction',
    replayOrder.status === 200 &&
      replayOrder.payload?.code === 0 &&
      replayDeduction?.idempotentReplay === true &&
      Number(replayDeduction?.totalDeducted) === quantity,
    replayOrder
  )
  const gwAfterReplay = await facilityOnHand(productId, goodsFacility)
  const fgAfterReplay = await facilityOnHand(productId, fgFacility)
  check(
    'stock.replay.noDoubleDeduct',
    Math.abs(gwAfterCreate - gwAfterReplay) < 1e-6 && Math.abs(fgAfterCreate - fgAfterReplay) < 1e-6,
    { gwAfterCreate, gwAfterReplay, fgAfterCreate, fgAfterReplay }
  )

  // ── 补扣入口重放 + 查询 ──
  const manualDeduct = await call('POST', `/carpai/orders/${encodeURIComponent(createdOrderId)}/inventory-deduct`, {})
  check(
    'deductEndpoint.replay.200',
    manualDeduct.status === 200 &&
      manualDeduct.payload?.code === 0 &&
      manualDeduct.payload?.data?.idempotentReplay === true,
    manualDeduct
  )
  const gwAfterManual = await facilityOnHand(productId, goodsFacility)
  const fgAfterManual = await facilityOnHand(productId, fgFacility)
  check(
    'stock.manualReplay.noDoubleDeduct',
    Math.abs(gwAfterReplay - gwAfterManual) < 1e-6 && Math.abs(fgAfterReplay - fgAfterManual) < 1e-6,
    { gwAfterReplay, gwAfterManual, fgAfterReplay, fgAfterManual }
  )

  const fetched = await call('GET', `/carpai/orders/${encodeURIComponent(createdOrderId)}/inventory-deduction`)
  check(
    'deduction.get.matches',
    fetched.status === 200 &&
      fetched.payload?.code === 0 &&
      fetched.payload?.data?.statusId === 'DEDUCTION_COMPLETED' &&
      Number(fetched.payload?.data?.totalDeducted) === quantity &&
      fetched.payload?.data?.idempotentReplay === false &&
      fetched.payload?.data?.items?.[0]?.productId === productId,
    fetched
  )

  const notFound = await call('GET', '/carpai/orders/NO-SUCH-ORDER/inventory-deduction')
  check(
    'deduction.get.notFound.40401',
    notFound.status === 404 && notFound.payload?.code === 40401,
    notFound
  )

  // ── 可用不足：部分扣减 + 短缺登记，不产生负库存 ──
  const shortageTarget = await discoverShortageProduct()
  if (shortageTarget) {
    const shortageQty = 5
    const beforeGw = await facilityOnHand(shortageTarget.productId, shortageTarget.facilityId)
    const beforeFg = shortageTarget.fallbackFacilityId
      ? await facilityOnHand(shortageTarget.productId, shortageTarget.fallbackFacilityId)
      : 0
    const shortageOrderId = `SS${Date.now().toString(36)}`
    const shortageOrder = await call(
      'POST',
      '/carpai/orders',
      orderBody(shortageOrderId, shortageTarget.productId, shortageQty, '3.50'),
      shortageOrderId
    )
    const shortageDoc = shortageOrder.payload?.data?.inventoryDeduction
    check(
      'shortage.order.createdWithShortageStatus',
      shortageOrder.status === 201 &&
        shortageDoc?.statusId === 'DEDUCTION_SHORTAGE' &&
        Number(shortageDoc?.totalDeducted) === 0 &&
        Number(shortageDoc?.totalShortage) === shortageQty &&
        Array.isArray(shortageOrder.payload?.data?.warnings) &&
        shortageOrder.payload.data.warnings.length > 0,
      { shortageDoc, warnings: shortageOrder.payload?.data?.warnings }
    )
    const afterGw = await facilityOnHand(shortageTarget.productId, shortageTarget.facilityId)
    const afterFg = shortageTarget.fallbackFacilityId
      ? await facilityOnHand(shortageTarget.productId, shortageTarget.fallbackFacilityId)
      : 0
    check(
      'shortage.stock.nonNegativeUnchanged',
      Math.abs(afterGw - beforeGw) < 1e-6 && Math.abs(afterFg - beforeFg) < 1e-6 && afterGw >= 0 && afterFg >= 0,
      { beforeGw, afterGw, beforeFg, afterFg }
    )
  } else {
    console.log('SKIP shortage case: 未找到商品仓与成品仓均无可用库存的候选商品')
  }

  console.log(`\n结果: ${passed} passed, ${failed} failed`)
  console.log(`说明: 本次模拟销售已真实消耗 ${productId} ${quantity} 件演示库存（不虚构回补），重载 ext 种子可恢复演示基线`)
  if (failed > 0) {
    console.log(`失败项: ${failures.join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
