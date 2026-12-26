#!/usr/bin/env node
/**
 * M3-A 四店混购 / 一次支付 / 按店拆单冒烟。
 * 纯 HTTP API：不直连数据库、不读取 .env、不内置凭据。
 * 写操作必须显式 SMOKE_ALLOW_WRITES=1。
 */
"use strict"

const crypto = require("crypto")

const MEDUSA_BASE = trimSlash(process.env.MEDUSA_BASE_URL || process.env.SMOKE_MEDUSA_BASE || "http://127.0.0.1:9000")
const OFBIZ_BASE = trimSlash(process.env.OFBIZ_BASE_URL || process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089")
const ADMIN_EMAIL = process.env.MEDUSA_ADMIN_EMAIL || ""
const ADMIN_PASSWORD = process.env.MEDUSA_ADMIN_PASSWORD || ""
const PUBLISHABLE_KEY = process.env.PUBLISHABLE_API_KEY || ""
const OFBIZ_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_PASSWORD = process.env.OFBIZ_REST_PASSWORD || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const DEFAULT_OFBIZ_PRODUCT_ID = process.env.SMOKE_OFBIZ_PRODUCT_ID || "CTN-001"
const OFBIZ_PRODUCT_IDS = (process.env.M3_OFBIZ_PRODUCT_IDS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean)

const STORES = [
  { code: "carton", ofbizStoreId: "M3_CTN", envProductIndex: 0 },
  { code: "cable", ofbizStoreId: "M3_CBL", envProductIndex: 1 },
  { code: "sensor", ofbizStoreId: "M3_SEN", envProductIndex: 2 },
  { code: "steel", ofbizStoreId: "M3_STL", envProductIndex: 3 },
]
const RUN_ID = Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase()
const checks = []

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "")
}

function record(name, state, detail = "") {
  const normalizedState = state === true ? "PASS" : state === false ? "FAIL" : state
  checks.push({ name, state: normalizedState, detail })
  console.log(`${normalizedState} | ${name} | ${detail}`)
}
const pass = (name, detail) => record(name, "PASS", detail)
const fail = (name, detail) => record(name, "FAIL", detail)
const blocked = (name, detail) => record(name, "BLOCKED", detail)
const skipped = (name, detail) => record(name, "SKIPPED", detail)

function clip(value, max = 320) {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  const redacted = text
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED_JWT]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
  return redacted.length > max ? `${redacted.slice(0, max)}...` : redacted
}

async function jfetch(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 30000)
  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    const text = await response.text()
    let body
    try { body = text ? JSON.parse(text) : null } catch { body = text }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitUntil(producer, done, tries = 60, interval = 1000) {
  let value
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    value = await producer()
    if (done(value)) return { done: true, value, attempts: attempt }
    if (attempt < tries) await sleep(interval)
  }
  return { done: false, value, attempts: tries }
}

function channelKey(orderId, storeCode, count) {
  if (count <= 1) return `M${crypto.createHash("sha256").update(orderId).digest("hex").slice(0, 19)}`
  return `S${crypto.createHash("sha256").update(`${orderId}:${storeCode}`).digest("hex").slice(0, 19)}`
}

function summary(extra = {}) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0 }
  for (const item of checks) counts[item.state] += 1
  return { suite: "platform-m3-multi-store-smoke", runId: RUN_ID, mode: ALLOW_WRITES ? "write" : "dry-run", counts, ...extra }
}

function finish(extra, code) {
  console.log(`M3_SMOKE_SUMMARY ${JSON.stringify(summary(extra))}`)
  process.exit(code)
}

async function main() {
  console.log(`M3-A smoke runId=${RUN_ID} medusa=${MEDUSA_BASE} ofbiz=${OFBIZ_BASE} writes=${ALLOW_WRITES ? 1 : 0}`)
  if (!ALLOW_WRITES) {
    for (const name of ["四店商品准备", "一购四店一次支付", "四条拆单与金额合计", "按店 OFBiz 同步", "跨店售后负例", "Store API 鉴权"]) {
      skipped(name, "SMOKE_ALLOW_WRITES != 1")
    }
    finish({ dryRun: true }, 0)
    return
  }

  const missing = [
    ["MEDUSA_ADMIN_EMAIL", ADMIN_EMAIL],
    ["MEDUSA_ADMIN_PASSWORD", ADMIN_PASSWORD],
    ["PUBLISHABLE_API_KEY", PUBLISHABLE_KEY],
  ].filter(([, value]) => !value).map(([name]) => name)
  if (missing.length) {
    console.error(`缺少必要环境变量: ${missing.join(", ")}；脚本不内置凭据。`)
    finish({ aborted: "missing-credentials", missing }, 2)
    return
  }

  const adminHeaders = { Authorization: `Bearer ${ADMIN_PASSWORD ? "" : ""}`, "Content-Type": "application/json" }
  const storeHeaders = { "x-publishable-api-key": PUBLISHABLE_KEY, "Content-Type": "application/json", Accept: "application/json" }
  const ctx = { token: null, cartId: null, orderId: null, order: null, splits: [], patched: [] }

  try {
    const health = await jfetch(`${MEDUSA_BASE}/health`)
    record("Medusa /health", health.status === 200, `HTTP ${health.status}`)

    const login = await jfetch(`${MEDUSA_BASE}/auth/user/emailpass`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    })
    ctx.token = login.body?.token || null
    record("Medusa Admin 登录", Boolean(ctx.token), `HTTP ${login.status}`)
    if (!ctx.token) finish({ aborted: "admin-login" }, 1)
    adminHeaders.Authorization = `Bearer ${ctx.token}`

    const regionRes = await jfetch(`${MEDUSA_BASE}/store/regions`, { headers: storeHeaders })
    const region = regionRes.body?.regions?.[0]
    const country = region?.countries?.[0]?.iso_2
    if (!region?.id || !country) throw new Error(`无可用 region/country: ${clip(regionRes.body, 180)}`)

    const productsRes = await jfetch(`${MEDUSA_BASE}/admin/products?limit=50`, { headers: adminHeaders })
    const candidates = Array.isArray(productsRes.body?.products) ? productsRes.body.products : []
    const selected = []
    for (const candidate of candidates) {
      if (selected.length >= 4) break
      const detail = await jfetch(`${MEDUSA_BASE}/admin/products/${candidate.id}`, { headers: adminHeaders })
      const product = detail.body?.product
      const variant = product?.variants?.find((item) => item.id)
      if (product && variant) selected.push({ product, variant })
    }
    if (selected.length < 4) throw new Error(`需要至少 4 个可售商品，实际 ${selected.length}`)

    for (let index = 0; index < STORES.length; index += 1) {
      const store = STORES[index]
      const { product } = selected[index]
      const originalMetadata = product.metadata && typeof product.metadata === "object" ? product.metadata : {}
      const ofbizProductId = OFBIZ_PRODUCT_IDS[index] || DEFAULT_OFBIZ_PRODUCT_ID
      const nextMetadata = { ...originalMetadata, store_code: store.code, ofbiz_product_id: ofbizProductId }
      const patch = await jfetch(`${MEDUSA_BASE}/admin/products/${product.id}`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ metadata: nextMetadata }),
      })
      if (patch.status < 200 || patch.status >= 300) {
        throw new Error(`标记 ${store.code} 商品失败 HTTP ${patch.status}: ${clip(patch.body)}`)
      }
      ctx.patched.push({ id: product.id, metadata: originalMetadata })
    }
    pass("四店商品 metadata 准备", STORES.map((store, i) => `${store.code}=${selected[i].product.id}`).join(", "))

    const cart = await jfetch(`${MEDUSA_BASE}/store/carts`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ region_id: region.id }),
    })
    ctx.cartId = cart.body?.cart?.id
    if (!ctx.cartId) throw new Error(`创建购物车失败: ${clip(cart.body)}`)

    for (const item of selected) {
      const add = await jfetch(`${MEDUSA_BASE}/store/carts/${ctx.cartId}/line-items`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ variant_id: item.variant.id, quantity: 1 }),
      })
      if (add.status < 200 || add.status >= 300) throw new Error(`加购失败: ${clip(add.body)}`)
    }
    pass("同一购物车加入四店商品", `cart=${ctx.cartId} items=4`)

    const address = {
      first_name: "M3Smoke",
      last_name: RUN_ID.slice(-4),
      address_1: "M3 Smoke Road 1",
      city: "Shanghai",
      postal_code: "200000",
      country_code: country,
      phone: "13800000000",
    }
    const email = `m3-smoke-${RUN_ID.toLowerCase()}@example.com`
    const cartUpdate = await jfetch(`${MEDUSA_BASE}/store/carts/${ctx.cartId}`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ email, shipping_address: address, billing_address: address }),
    })
    if (cartUpdate.status >= 300) throw new Error(`购物车地址失败: ${clip(cartUpdate.body)}`)

    const shippingOptions = await jfetch(`${MEDUSA_BASE}/store/shipping-options?cart_id=${ctx.cartId}`, { headers: storeHeaders })
    const optionId = shippingOptions.body?.shipping_options?.[0]?.id
    if (!optionId) throw new Error("无配送选项")
    await jfetch(`${MEDUSA_BASE}/store/carts/${ctx.cartId}/shipping-methods`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ option_id: optionId }),
    })
    const paymentCollection = await jfetch(`${MEDUSA_BASE}/store/payment-collections`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ cart_id: ctx.cartId }),
    })
    const paymentCollectionId = paymentCollection.body?.payment_collection?.id
    if (!paymentCollectionId) throw new Error("创建支付集合失败")
    const session = await jfetch(`${MEDUSA_BASE}/store/payment-collections/${paymentCollectionId}/payment-sessions`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ provider_id: "pp_system_default" }),
    })
    if (session.status >= 300) throw new Error(`初始化支付失败: ${clip(session.body)}`)

    const complete = await jfetch(`${MEDUSA_BASE}/store/carts/${ctx.cartId}/complete`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({}),
      timeoutMs: 45000,
    })
    ctx.orderId = complete.body?.order?.id
    if (!ctx.orderId) throw new Error(`结账失败 HTTP ${complete.status}: ${clip(complete.body)}`)
    pass("一次支付生成唯一 Medusa 订单", `order=${ctx.orderId} http=${complete.status}`)

    const orderRes = await jfetch(`${MEDUSA_BASE}/admin/orders/${ctx.orderId}`, { headers: adminHeaders })
    ctx.order = orderRes.body?.order
    const orderItems = Array.isArray(ctx.order?.items) ? ctx.order.items : []
    if (orderItems.length < 4) throw new Error(`订单商品行不足: ${orderItems.length}`)

    const syncPoll = await waitUntil(async () => {
      const res = await jfetch(`${MEDUSA_BASE}/admin/erp/order-sync?order_id=${encodeURIComponent(ctx.orderId)}&limit=10`, { headers: adminHeaders })
      return res.body?.items?.[0] || null
    }, (item) => item && ["synced", "failed"].includes(item.status), 70, 1000)
    const syncRecord = syncPoll.value
    ctx.splits = Array.isArray(syncRecord?.splits) ? syncRecord.splits : []
    record(
      "Admin order-sync 返回四条店铺拆单",
      ctx.splits.length === 4 ? "PASS" : "FAIL",
      `status=${syncRecord?.status ?? "missing"} splits=${ctx.splits.length} attempts=${syncPoll.attempts} error=${clip(syncRecord?.last_error, 180)}`
    )

    const expectedCodes = STORES.map((store) => store.code).sort()
    const actualCodes = ctx.splits.map((split) => split.store_code).sort()
    record("拆单店铺 code 完整", JSON.stringify(actualCodes) === JSON.stringify(expectedCodes), actualCodes.join(","))

    const orderTotal = Number(ctx.order?.total ?? 0)
    const splitTotal = ctx.splits.reduce((sum, split) => sum + Number(split.payable_amount ?? 0), 0)
    const totalOk = Math.abs(orderTotal - splitTotal) < 0.01
    record("四店应付合计等于订单 total", totalOk, `order=${orderTotal.toFixed(2)} splits=${splitTotal.toFixed(2)}`)

    const keyOk = STORES.every((store) => {
      const split = ctx.splits.find((item) => item.store_code === store.code)
      return split?.channel_order_id === channelKey(ctx.orderId, store.code, 4)
    })
    record("多店渠道短键稳定且 ≤20 字符", keyOk, ctx.splits.map((split) => `${split.store_code}:${split.channel_order_id}`).join(","))

    const allSynced = ctx.splits.length === 4 && ctx.splits.every((split) => split.sync_status === "synced" && split.ofbiz_order_id)
    record("四条拆单均已同步 OFBiz", allSynced ? "PASS" : "FAIL", ctx.splits.map((split) => `${split.store_code}=${split.sync_status}:${split.ofbiz_order_id ?? "-"}`).join(","))

    const storeSplitsRes = await jfetch(`${MEDUSA_BASE}/store/erp/order-splits?order_id=${encodeURIComponent(ctx.orderId)}&customer_email=${encodeURIComponent(email)}`, { headers: storeHeaders })
    record("Store API 邮箱归属可查询拆单", storeSplitsRes.status === 200 && storeSplitsRes.body?.count === 4, `HTTP ${storeSplitsRes.status} count=${storeSplitsRes.body?.count ?? "-"}`)
    const forbidden = await jfetch(`${MEDUSA_BASE}/store/erp/order-splits?order_id=${encodeURIComponent(ctx.orderId)}&customer_email=wrong-${RUN_ID}@example.com`, { headers: storeHeaders })
    record("Store API 错误邮箱被拒绝", forbidden.status === 403, `HTTP ${forbidden.status}`)

    const variantStoreByVariantId = new Map(selected.map((selectedItem, index) => [selectedItem.variant.id, STORES[index].code]))
    const lineByStore = new Map()
    for (const item of orderItems) {
      const code = item.metadata?.store_code || variantStoreByVariantId.get(item.variant_id)
      if (code && !lineByStore.has(code)) lineByStore.set(code, item.id)
    }
    const crossItems = ["carton", "steel"].map((code) => ({ order_line_id: lineByStore.get(code), quantity: 1, unit_amount: "1.00" })).filter((item) => item.order_line_id)
    if (crossItems.length === 2) {
      const cross = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({
          order_id: ctx.orderId,
          type: "return",
          customer_email: email,
          reason_code: "RTN_CUSTOMER_RETURN",
          reason: "M3 cross-store negative",
          items: crossItems,
          requested_amount: "2.00",
          idempotency_key: `m3-cross-${RUN_ID}`,
        }),
      })
      record("跨店售后被 400 拒绝", cross.status === 400 && cross.body?.error_code === "cross_store_after_sales", `HTTP ${cross.status} code=${cross.body?.error_code ?? "-"}`)
    } else {
      fail("跨店售后负例", `无法定位两个店铺订单行: ${[...lineByStore.keys()].join(",")}`)
    }

    const firstLine = orderItems[0]
    const sameStoreCode = firstLine?.metadata?.store_code || "carton"
    const sameStoreSplit = ctx.splits.find((split) => split.store_code === sameStoreCode)
    if (firstLine && sameStoreSplit) {
      const amount = Number(firstLine.unit_price ?? 0).toFixed(2)
      const afterSale = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({
          order_id: ctx.orderId,
          type: "return",
          customer_email: email,
          reason_code: "RTN_CUSTOMER_RETURN",
          reason: "M3 same-store return",
          items: [{ order_line_id: firstLine.id, quantity: 1, unit_amount: amount, reason_code: "RTN_CUSTOMER_RETURN" }],
          requested_amount: amount,
          idempotency_key: `m3-return-${RUN_ID}`,
        }),
      })
      const caseId = afterSale.body?.case_id || afterSale.body?.id
      record("同店售后创建并路由对应渠道键", [200, 201].includes(afterSale.status) && Boolean(caseId), `HTTP ${afterSale.status} case=${caseId ?? "-"} channel=${sameStoreSplit.channel_order_id}`)
      if (caseId) {
        const poll = await waitUntil(async () => {
          const res = await jfetch(`${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`, { headers: adminHeaders })
          return (res.body?.items || []).find((item) => item.id === caseId) || null
        }, (item) => item && ["synced", "failed"].includes(item.sync_status), 40, 1000)
        record("同店售后同步终态", poll.value?.sync_status === "synced", `status=${poll.value?.sync_status ?? "missing"} returnId=${poll.value?.ofbiz_return_id ?? "-"} error=${clip(poll.value?.last_error, 160)}`)
      }
    } else {
      fail("同店售后正例", "缺少订单行或对应 split")
    }

    if (OFBIZ_USER && OFBIZ_PASSWORD) {
      const basic = `Basic ${Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASSWORD}`).toString("base64")}`
      const tokenRes = await jfetch(`${OFBIZ_BASE}/rest/auth/carpai/token`, {
        method: "POST",
        headers: { Authorization: basic, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
      const token = tokenRes.body?.data?.access_token || tokenRes.body?.access_token
      if (token) {
        const windowStart = new Date(Date.now() - 10 * 60000).toISOString()
        const windowEnd = new Date(Date.now() + 10 * 60000).toISOString()
        const recon = await jfetch(`${OFBIZ_BASE}/rest/carpai/reconciliation/daily?windowStart=${encodeURIComponent(windowStart)}&windowEnd=${encodeURIComponent(windowEnd)}&limit=1000`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        })
        const orders = recon.body?.data?.orders || []
        const found = STORES.filter((store) => orders.some((order) => order.externalId === channelKey(ctx.orderId, store.code, 4)))
        record("OFBiz 对账快照包含四店渠道单", found.length === 4, `HTTP ${recon.status} found=${found.map((s) => s.code).join(",") || "-"} remoteOrders=${orders.length}`)
        const amountIssues = []
        for (const store of STORES) {
          const key = channelKey(ctx.orderId, store.code, 4)
          const remote = orders.find((order) => order.externalId === key)
          const split = ctx.splits.find((item) => item.store_code === store.code)
          if (!remote || !split) {
            amountIssues.push(`${store.code}:missing`)
            continue
          }
          const expectedShipping = Math.abs(Number(split.shipping_amount ?? 0))
          const actualShipping = Math.abs(Number(remote.shippingTotal ?? 0))
          const expectedTax = Math.abs(Number(split.tax_amount ?? 0))
          const actualTax = Math.abs(Number(remote.taxTotal ?? 0))
          const expectedDiscount = Math.abs(Number(split.discount_amount ?? 0))
          const actualDiscount = Math.abs(Number(remote.discountTotal ?? 0))
          if (Math.abs(expectedShipping - actualShipping) > 0.01
              || Math.abs(expectedTax - actualTax) > 0.01
              || Math.abs(expectedDiscount - actualDiscount) > 0.01) {
            amountIssues.push(`${store.code}:ship ${expectedShipping}/${actualShipping},tax ${expectedTax}/${actualTax},disc ${expectedDiscount}/${actualDiscount}`)
          }
        }
        record("OFBiz 订单级运费/税/折扣已落单", amountIssues.length === 0, amountIssues.join("; ") || "四店 adjustment 金额与 split 一致")
      } else {
        blocked("OFBiz 对账快照核验", `JWT missing HTTP ${tokenRes.status}`)
      }
    } else {
      skipped("OFBiz 对账快照核验", "未提供 OFBIZ_REST_USER/PASSWORD")
    }

    const retry = await jfetch(`${MEDUSA_BASE}/admin/erp/order-sync`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ order_id: ctx.orderId, action: "retry" }),
      timeoutMs: 45000,
    })
    record("Admin retry 幂等重入", [200, 201].includes(retry.status), `HTTP ${retry.status} ${clip(retry.body, 180)}`)
  } catch (error) {
    fail("M3 主链路异常", error instanceof Error ? error.message : String(error))
  } finally {
    for (const patched of ctx.patched.reverse()) {
      await jfetch(`${MEDUSA_BASE}/admin/products/${patched.id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ctx.token || ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ metadata: patched.metadata }),
      }).catch(() => {})
    }
  }

  const failed = checks.some((item) => item.state === "FAIL")
  finish({ orderId: ctx.orderId, splitCount: ctx.splits.length }, failed ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  finish({ fatal: error instanceof Error ? error.message : String(error) }, 1)
})
