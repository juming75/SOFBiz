#!/usr/bin/env node
/**
 * D5 销售扣减人工冲销隔离切片冒烟。
 *
 * 必须显式提供凭据与写入许可（无内置默认值）：
 *   OFBIZ_REST_URL=http://127.0.0.1:8089/rest
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD   （需 FULLADMIN 或 CARPAI_INV_ADJUSTER）
 *   SMOKE_ALLOW_WRITES=1
 * 可选：
 *   SMOKE_PRODUCT_ID=CTN-001
 *   SMOKE_QTY=1                            （建单数量，默认 1）
 *   SMOKE_TARGET_FACILITY_ID=CARPAI_FAC_CTN_GW  （冲销调回仓，默认取扣减明细 facilityId）
 *
 * 前置：主代理已在 api/carpai.rest.xml 接线：
 *   POST/GET /carpai/sales-deduction-reversals
 *   GET      /carpai/sales-deduction-reversals/{reversalId}
 *   （可选）GET /carpai/sales-deduction-reversal-find?requestId=|orderId=
 *
 * 覆盖：
 *  - 建单产生 CarpaiSalesDeduction 后，对已扣明细发起部分/全额人工冲销：
 *    201 + REVERSAL_COMPLETED，目标仓 onHand/ATP 正向 +N，原扣减记录不被修改
 *  - 同 requestId 同体重放：200 + idempotentReplay=true，库存不重复回补
 *  - 同 requestId 不同数量：409 / 40915
 *  - 超额冲销（超过 deductedQuantity - 累计已冲销）：422 / 42257
 *  - reasonCode=CUSTOMER_RETURN：422 / 42257 且提示走 carpaiReceiveReturn
 *  - GET 详情 / 列表过滤 / 可选 find 路由
 *  - 权限：无低权测试账号，403/40309 仅能在统一鉴权冒烟或手工验证（见文件尾说明）
 *
 * 说明：冲销会把 N 件库存真实调回目标仓（通常即原商品仓镜像仓），
 * 本冒烟自建自冲，净库存影响为 0（若原扣减发生在 FG 补扣仓而调回 GW，则产生 FG->GW 的真实移位）。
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
    customer: { partyId: 'DemoCustCompany', email: 'buyer@example.com', name: '销售冲销冒烟' },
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
    note: 'D5 sales-deduction-reversal smoke',
  }
}

async function main() {
  requireEnv()
  await authToken()

  const productId = process.env.SMOKE_PRODUCT_ID || 'CTN-001'
  const orderQty = Number(process.env.SMOKE_QTY || 1)
  const unitPrice = '3.50'

  // ── 建单触发硬扣减（与 sales-deduction-smoke 同口径） ──
  const channelOrderId = `SDR${Date.now().toString(36)}` // externalId varchar(20)
  const created = await call('POST', '/carpai/orders', orderBody(channelOrderId, productId, orderQty, unitPrice))
  const deduction = created.payload?.data?.inventoryDeduction
  const deductionId = deduction?.deductionId
  const deductedItem = Array.isArray(deduction?.items)
    ? deduction.items.find((item) => Number(item.deductedQuantity) > 0)
    : null

  check(
    'setup.orderCreatedWithDeduction',
    created.status === 201 &&
      created.payload?.code === 0 &&
      !!deductionId &&
      !!deductedItem,
    created
  )

  if (!deductedItem) {
    console.log('SKIP 冲销写用例：当前环境该商品无实际扣减（可能全部短缺），请选择有库存的 SMOKE_PRODUCT_ID')
    console.log(`\n结果: ${passed} passed, ${failed} failed`)
    if (failed > 0) process.exit(1)
    return
  }

  const deductionItemId = deductedItem.deductionItemId
  const deductedQty = Number(deductedItem.deductedQuantity)
  const reverseQty = deductedQty >= 1 ? 1 : deductedQty
  const targetFacilityId = process.env.SMOKE_TARGET_FACILITY_ID || deductedItem.facilityId

  const onHandBefore = await facilityOnHand(productId, targetFacilityId)

  // ── 创建人工冲销 ──
  const requestId = `SDRR${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
  const reversalBody = {
    requestId,
    deductionId,
    reasonCode: 'ERROR_DEDUCTION',
    note: 'D5 smoke reversal',
    targetFacilityId,
    items: [{ deductionItemId, quantity: reverseQty }],
  }
  const createdReversal = await call('POST', '/carpai/sales-deduction-reversals', reversalBody)
  const reversal = createdReversal.payload?.data
  const reversalId = reversal?.reversalId

  check(
    'reversal.create.201.completed',
    createdReversal.status === 201 &&
      createdReversal.payload?.code === 0 &&
      reversal?.statusId === 'REVERSAL_COMPLETED' &&
      reversal?.idempotentReplay === false &&
      Number(reversal?.totalQuantity) === reverseQty &&
      reversal?.targetFacilityId === targetFacilityId &&
      reversal?.approvedByUserLogin &&
      reversal?.items?.[0]?.deductionItemId === deductionItemId &&
      Number(reversal?.items?.[0]?.quantity) === reverseQty &&
      Number(reversal?.items?.[0]?.cumulativeReversedQuantity) === reverseQty &&
      !!reversal?.items?.[0]?.inventoryItemId,
    createdReversal
  )

  const onHandAfterCreate = await facilityOnHand(productId, targetFacilityId)
  check(
    'reversal.stock.positiveBack',
    Math.abs(onHandAfterCreate - (onHandBefore + reverseQty)) < 1e-6,
    { onHandBefore, onHandAfterCreate, reverseQty, targetFacilityId }
  )

  // ── 同 requestId 同体重放：200 + idempotentReplay，库存不再变化 ──
  const replay = await call('POST', '/carpai/sales-deduction-reversals', reversalBody)
  check(
    'reversal.replay.200.idempotent',
    replay.status === 200 &&
      replay.payload?.code === 0 &&
      replay.payload?.data?.idempotentReplay === true &&
      replay.payload?.data?.reversalId === reversalId,
    replay
  )
  const onHandAfterReplay = await facilityOnHand(productId, targetFacilityId)
  check(
    'reversal.replay.noDoubleMove',
    Math.abs(onHandAfterReplay - onHandAfterCreate) < 1e-6,
    { onHandAfterCreate, onHandAfterReplay }
  )

  // ── 同 requestId 不同数量：409/40915 ──
  const conflict = await call('POST', '/carpai/sales-deduction-reversals', {
    ...reversalBody,
    items: [{ deductionItemId, quantity: reverseQty + 1 }],
  })
  check(
    'reversal.conflict.40915',
    conflict.status === 409 && conflict.payload?.code === 40915,
    conflict
  )

  // ── 超额冲销：新 requestId，数量超过已扣总量 ──
  const over = await call('POST', '/carpai/sales-deduction-reversals', {
    requestId: `${requestId}-OVER`,
    deductionId,
    reasonCode: 'STOCK_CORRECTION',
    targetFacilityId,
    items: [{ deductionItemId, quantity: deductedQty + 1 }],
  })
  check(
    'reversal.overQuantity.42257',
    over.status === 422 && over.payload?.code === 42257,
    over
  )

  // ── 客户退货原因必须被引导到 carpaiReceiveReturn ──
  const customerReturn = await call('POST', '/carpai/sales-deduction-reversals', {
    requestId: `${requestId}-RETURN`,
    deductionId,
    reasonCode: 'CUSTOMER_RETURN',
    targetFacilityId,
    items: [{ deductionItemId, quantity: reverseQty }],
  })
  check(
    'reversal.customerReturn.redirected.42257',
    customerReturn.status === 422 &&
      customerReturn.payload?.code === 42257 &&
      /carpaiReceiveReturn|receive/i.test(customerReturn.payload?.message || ''),
    customerReturn
  )

  // ── 原扣减单未被修改：已扣数量保持不变 ──
  const deductionAfter = await call(
    'GET',
    `/carpai/orders/${encodeURIComponent(created.payload.data.ofbizOrderId)}/inventory-deduction`
  )
  const itemAfter = deductionAfter.payload?.data?.items?.find(
    (item) => item.orderItemSeqId === deductedItem.orderItemSeqId
  )
  check(
    'originalDeduction.untouched',
    deductionAfter.status === 200 &&
      Number(itemAfter?.deductedQuantity) === deductedQty,
    { deductedQty, itemAfter }
  )

  // ── GET 详情 ──
  const detail = await call('GET', `/carpai/sales-deduction-reversals/${encodeURIComponent(reversalId)}`)
  check(
    'reversal.get.byId',
    detail.status === 200 &&
      detail.payload?.code === 0 &&
      detail.payload?.data?.reversalId === reversalId &&
      detail.payload?.data?.idempotentReplay === false,
    detail
  )

  // ── 列表 + requestId 过滤 ──
  const list = await call(
    'GET',
    `/carpai/sales-deduction-reversals?requestId=${encodeURIComponent(requestId)}&limit=20`
  )
  check(
    'reversal.list.filterRequestId',
    list.status === 200 &&
      list.payload?.code === 0 &&
      Array.isArray(list.payload?.data?.items) &&
      list.payload.data.items.some((item) => item.reversalId === reversalId) &&
      Number(list.payload.data.total) >= 1,
    list
  )

  // ── 可选 find 路由（按 requestId/orderId 精查的独立资源） ──
  const find = await call(
    'GET',
    `/carpai/sales-deduction-reversal-find?requestId=${encodeURIComponent(requestId)}`
  )
  if (find.status === 404) {
    console.log('SKIP 可选 find 路由未接线：/carpai/sales-deduction-reversal-find')
  } else {
    check(
      'reversal.find.byRequestId',
      find.status === 200 && find.payload?.data?.reversalId === reversalId,
      find
    )
  }

  console.log('提示: 403/40309 越权用例需额外准备无 CARPAI_INV_ADJUSTER 的低权账号，本冒烟不内置凭据')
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
