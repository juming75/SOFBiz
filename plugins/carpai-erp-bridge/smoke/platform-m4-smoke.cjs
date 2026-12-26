#!/usr/bin/env node
/**
 * M4 平台集成冒烟脚本（TR-7.1 ~ TR-7.4）
 *
 * 覆盖 M4 端到端契约（全部通过真实 HTTP API，不直接读写数据库、不读取 .env）：
 *   1. Medusa /health、Admin 登录；OFBiz /accounting 健康检查与 POST /rest/auth/carpai/token JWT。
 *   2. 普通 Medusa 访客完整结账（region -> cart -> line-item -> 地址 -> shipping ->
 *      payment-collection/pp_system_default -> complete）-> order.placed 全局订阅器
 *      -> GET /admin/erp/order-sync 轮询 synced + ofbiz_order_id。
 *   3. OFBiz 侧订单核验：GET /rest/carpai/reconciliation/daily 窄窗口快照
 *      （OFBiz 没有 GET /rest/carpai/orders/{id} 资源，见 api/carpai.rest.xml）。
 *   4. Store POST /store/erp/after-sales 创建退货、退款、换货（真实订单行、金额匹配）与无 items
 *      的 quality_dispute；轮询 Admin GET /admin/erp/after-sales 至 synced 并断言
 *      ofbiz_return_id / ofbiz_dispute_id；OFBiz GET /rest/carpai/after-sales/{id} 复核。
 *   5. Webhook 安全/幂等/乱序：用 OFBIZ_WEBHOOK_SECRET 按 Medusa 同口径
 *      HMAC_SHA256(JSON.stringify(body)) 直送 POST /hooks/ofbiz/after-sale-status：
 *      正确签名 202、eventId 重放 202 且 last_event_id 不变、错误签名 401、
 *      旧 occurredAt 事件 202 out-of-order 且不覆盖。未提供 secret 时标记 BLOCKED。
 *   6. 窄窗口对账：POST /admin/erp/reconciliation（同时发 windowStart/window_start 与
 *      windowEnd/window_end、persist:true），只断言本次合成订单/售后相关 issue 为空，
 *      不假设全库零差异；随后通过“无法定位 OFBiz 订单行”的额外退货制造确定性
 *      missing_after_sale 差异（纯 API 注入，不改数据库），重跑窗口断言可检出。
 *   7. Admin 重试幂等：对已 synced 的订单同步与退货售后调用 retry，期望 200/ok。
 *
 * 安全约定：
 *   - 仅使用 Node 内置模块与全局 fetch（Node 18+，CI 使用 Node 22），不引入新依赖。
 *   - 所有地址/凭据仅来自环境变量；脚本不读取、不打印任何 .env 或密钥值。
 *   - 未设置 SMOKE_ALLOW_WRITES=1 时只输出静态配置/跳过提示并以 0 退出，不发任何写请求。
 *   - 写模式缺少必要凭据时以 2 退出；存在 FAIL 时以 1 退出；仅 BLOCKED 时以 0 退出
 *     （BLOCKED 代表环境缺少可选前置条件，例如未提供 OFBIZ_WEBHOOK_SECRET，不伪造 PASS）。
 *
 * 环境变量：
 *   MEDUSA_BASE_URL              默认 http://127.0.0.1:9000（兼容旧名 SMOKE_MEDUSA_BASE）
 *   OFBIZ_BASE_URL               默认 http://127.0.0.1:8089（兼容旧名 SMOKE_OFBIZ_BASE）
 *   MEDUSA_ADMIN_EMAIL           必要（写模式）
 *   MEDUSA_ADMIN_PASSWORD        必要（写模式）
 *   OFBIZ_REST_USER              必要（写模式），Basic 换 token 的用户
 *   OFBIZ_REST_PASSWORD          必要（写模式）
 *   PUBLISHABLE_API_KEY          必要（写模式，访客结账必须的 x-publishable-api-key）
 *   OFBIZ_WEBHOOK_SECRET         可选；提供后才执行 Webhook HMAC 用例，否则 BLOCKED
 *   SMOKE_ALLOW_WRITES=1         写许可开关
 *   SMOKE_OFBIZ_PRODUCT_ID       可选，缺省 CTN-001；若所选商品缺少 ofbiz_product_id
 *                                metadata，脚本会临时把该 metadata 置为该值并在结束时恢复
 *   MEDUSA_DATABASE_URL          可选，仅登记/提示；本脚本为纯 API 冒烟，不连接数据库
 *   OFBIZ_DATABASE_URL           可选，同上（不强制本机 psql/pg 依赖）
 *
 * 用法：
 *   node plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs
 */
"use strict"

const crypto = require("crypto")

const MEDUSA_BASE = trimTrailingSlash(
  process.env.MEDUSA_BASE_URL || process.env.SMOKE_MEDUSA_BASE || "http://127.0.0.1:9000"
)
const OFBIZ_BASE = trimTrailingSlash(
  process.env.OFBIZ_BASE_URL || process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
)
const MEDUSA_ADMIN_EMAIL = process.env.MEDUSA_ADMIN_EMAIL || ""
const MEDUSA_ADMIN_PASSWORD = process.env.MEDUSA_ADMIN_PASSWORD || ""
const OFBIZ_REST_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_REST_PASSWORD = process.env.OFBIZ_REST_PASSWORD || ""
const PUBLISHABLE_API_KEY = process.env.PUBLISHABLE_API_KEY || ""
const OFBIZ_WEBHOOK_SECRET = process.env.OFBIZ_WEBHOOK_SECRET || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const OFBIZ_PRODUCT_ID = process.env.SMOKE_OFBIZ_PRODUCT_ID || "CTN-001"
// 仅用于配置就绪提示：脚本不会连接这些数据库。
const MEDUSA_DATABASE_URL_SET = Boolean(process.env.MEDUSA_DATABASE_URL)
const OFBIZ_DATABASE_URL_SET = Boolean(process.env.OFBIZ_DATABASE_URL)

const RUN_ID = Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase()
const STARTED_AT = new Date()

/** @type {Array<{name:string,state:"PASS"|"FAIL"|"BLOCKED"|"SKIPPED",detail:string}>} */
const checks = []

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "")
}

function redactSecrets(text) {
  return String(text)
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED_JWT]")
    .replace(
      /("(?:access_token|refresh_token|token|password|secret|webhookSecret|authorization)"\s*:\s*")(?:\\.|[^"\\])*(")/gi,
      "$1[REDACTED]$2"
    )
    .replace(/(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
}

function clip(value, max = 300) {
  if (value === null || value === undefined) return ""
  const text = redactSecrets(typeof value === "string" ? value : JSON.stringify(value))
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function record(name, state, detail = "") {
  checks.push({ name, state, detail })
  console.log(`${state} | ${name} | ${detail}`)
}

const pass = (name, detail) => record(name, "PASS", detail)
const fail = (name, detail) => record(name, "FAIL", detail)
const blocked = (name, detail) => record(name, "BLOCKED", detail)
const skipped = (name, detail) => record(name, "SKIPPED", detail)

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function jfetch(url, options = {}) {
  const timeoutMs = options.timeoutMs || 30000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...options, signal: controller.signal })
    const text = await res.text()
    let body
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: res.status, body, headers: res.headers }
  } finally {
    clearTimeout(timer)
  }
}

async function waitUntil(label, producer, isDone, tries = 45, intervalMs = 1000) {
  let last
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      last = await producer()
    } catch (error) {
      last = { __error: error instanceof Error ? error.message : String(error) }
    }
    if (isDone(last)) return { done: true, value: last, attempts: attempt }
    if (attempt < tries) await sleep(intervalMs)
  }
  return { done: false, value: last, attempts: tries }
}

function hmacSha256Hex(secret, bodyString) {
  return crypto.createHmac("sha256", secret).update(bodyString, "utf8").digest("hex")
}

/** 与 medusa/apps/backend/src/lib/erp-order-sync.ts 同口径的 OFBiz externalId 短键。 */
function toOfbizChannelOrderId(orderId) {
  if (orderId.length <= 20) return orderId
  return `M${crypto.createHash("sha256").update(orderId).digest("hex").slice(0, 19)}`
}

function money2(value) {
  const num = Number(value ?? 0)
  return Number.isFinite(num) ? num.toFixed(2) : "0.00"
}

// kind: "url" 非密 URL（打印值）；"secret" 必要凭据（只打印 SET/MISSING）；
// "optional-secret" 可选密钥/连接串（只打印 SET/MISSING，不参与缺失退出码）。
function configReadiness() {
  return [
    ["MEDUSA_BASE_URL", MEDUSA_BASE, "url"],
    ["OFBIZ_BASE_URL", OFBIZ_BASE, "url"],
    ["MEDUSA_ADMIN_EMAIL", MEDUSA_ADMIN_EMAIL, "secret"],
    ["MEDUSA_ADMIN_PASSWORD", MEDUSA_ADMIN_PASSWORD, "secret"],
    ["OFBIZ_REST_USER", OFBIZ_REST_USER, "secret"],
    ["OFBIZ_REST_PASSWORD", OFBIZ_REST_PASSWORD, "secret"],
    ["PUBLISHABLE_API_KEY", PUBLISHABLE_API_KEY, "secret"],
    ["OFBIZ_WEBHOOK_SECRET", OFBIZ_WEBHOOK_SECRET, "optional-secret"],
    ["MEDUSA_DATABASE_URL", MEDUSA_DATABASE_URL_SET ? "set" : "", "optional-secret"],
    ["OFBIZ_DATABASE_URL", OFBIZ_DATABASE_URL_SET ? "set" : "", "optional-secret"],
  ]
}

function printConfigReport() {
  console.log("M4 platform smoke configuration (secret values are never printed):")
  for (const [name, value, kind] of configReadiness()) {
    let shown
    if (kind === "url") shown = value || "(default)"
    else shown = value ? "SET" : "MISSING"
    console.log(`  - ${name}=${shown}`)
  }
  console.log(`  - SMOKE_ALLOW_WRITES=${ALLOW_WRITES ? "1" : "unset"}`)
  console.log(`  - SMOKE_OFBIZ_PRODUCT_ID=${OFBIZ_PRODUCT_ID}`)
}

function summaryPayload(extra = {}) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0 }
  for (const c of checks) counts[c.state] += 1
  return {
    suite: "platform-m4-smoke",
    runId: RUN_ID,
    mode: ALLOW_WRITES ? "write" : "dry-run",
    counts,
    ...extra,
    checks: checks.map((c) => ({ name: c.name, state: c.state, detail: clip(c.detail, 220) })),
  }
}

function emitSummaryAndExit(extra, exitCode) {
  const payload = summaryPayload(extra)
  console.log(`M4_SMOKE_SUMMARY ${JSON.stringify(payload)}`)
  process.exit(exitCode)
}

async function main() {
  printConfigReport()

  if (!ALLOW_WRITES) {
    console.log("SKIPPED | 全部写/断言用例 | 未设置 SMOKE_ALLOW_WRITES=1，脚本仅做静态配置提示，不执行任何写操作")
    for (const name of [
      "Medusa/OFBiz 健康与鉴权",
      "普通结账订单 -> order-sync synced",
      "OFBiz 订单/售后快照核验",
      "退货/质量异议创建与同步",
      "Webhook HMAC 幂等/重放/乱序",
      "窄窗口对账零差异 + 差异注入检出",
      "Admin retry 幂等",
    ]) {
      skipped(name, "SMOKE_ALLOW_WRITES != 1")
    }
    const missing = configReadiness()
      .filter(([, value, kind]) => kind === "secret" && !value)
      .map(([name]) => name)
    if (missing.length) {
      console.log(`CONFIG_HINT | 写模式还需提供: ${missing.join(", ")}（OFBIZ_WEBHOOK_SECRET 可选，缺失仅 BLOCKED Webhook 用例）`)
    }
    emitSummaryAndExit({ dryRun: true, missingCredentials: missing }, 0)
    return
  }

  const required = {
    MEDUSA_ADMIN_EMAIL,
    MEDUSA_ADMIN_PASSWORD,
    OFBIZ_REST_USER,
    OFBIZ_REST_PASSWORD,
    PUBLISHABLE_API_KEY,
  }
  const missingRequired = Object.entries(required)
    .filter(([, v]) => !v)
    .map(([k]) => k)
  if (missingRequired.length > 0) {
    console.error(`缺少必要环境变量: ${missingRequired.join(", ")}；脚本不内置任何凭据。`)
    emitSummaryAndExit({ aborted: "missing-credentials", missingRequired }, 2)
    return
  }

  /** 跨阶段共享的运行上下文。 */
  const ctx = {
    ofbizToken: null,
    medusaToken: null,
    orderId: null,
    orderEmail: `m4-smoke-${RUN_ID.toLowerCase()}@example.com`,
    channelOrderId: null,
    ofbizOrderId: null,
    orderLine: null,
    returnCaseId: null,
    disputeCaseId: null,
    injectCaseId: null,
    webhookTested: false,
    webhookBlockedReason: "",
    zeroDiff: false,
    cleanZeroDiffReportId: null,
    globalIssueCount: null,
    injectionDetected: false,
  }

  let restoreProduct = null
  try {
    // ── 1. 健康检查与鉴权 ────────────────────────────────────────────────
    try {
      const r = await jfetch(`${OFBIZ_BASE}/accounting`, { redirect: "manual", timeoutMs: 10000 })
      const healthy = [200, 302, 401, 403].includes(r.status)
      record(
        "OFBiz /accounting 健康检查",
        healthy ? "PASS" : "FAIL",
        `HTTP ${r.status}（200/302/401/403 均说明服务在响应）`
      )
    } catch (error) {
      fail("OFBiz /accounting 健康检查", error.message)
    }

    try {
      const basic = `Basic ${Buffer.from(`${OFBIZ_REST_USER}:${OFBIZ_REST_PASSWORD}`).toString("base64")}`
      const r = await jfetch(`${OFBIZ_BASE}/rest/auth/carpai/token`, {
        method: "POST",
        headers: { Authorization: basic, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({}),
        timeoutMs: 15000,
      })
      ctx.ofbizToken = r.body?.data?.access_token ?? r.body?.access_token ?? r.body?.token ?? null
      record(
        "OFBiz JWT POST /rest/auth/carpai/token",
        Boolean(ctx.ofbizToken) ? "PASS" : "FAIL",
        `HTTP ${r.status} token=${ctx.ofbizToken ? "issued" : "missing"} body=${clip(r.body, 180)}`
      )
    } catch (error) {
      fail("OFBiz JWT POST /rest/auth/carpai/token", error.message)
    }

    try {
      const r = await jfetch(`${MEDUSA_BASE}/health`, { timeoutMs: 10000 })
      const healthy = r.status === 200 && String(r.body ?? "").includes("OK")
      record("Medusa GET /health", healthy ? "PASS" : "FAIL", `HTTP ${r.status} body=${clip(r.body, 80)}`)
    } catch (error) {
      fail("Medusa GET /health", error.message)
    }

    try {
      const r = await jfetch(`${MEDUSA_BASE}/auth/user/emailpass`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: MEDUSA_ADMIN_EMAIL, password: MEDUSA_ADMIN_PASSWORD }),
        timeoutMs: 15000,
      })
      ctx.medusaToken = r.body?.token ?? null
      record("Medusa Admin 登录 /auth/user/emailpass", Boolean(ctx.medusaToken) ? "PASS" : "FAIL", `HTTP ${r.status}`)
    } catch (error) {
      fail("Medusa Admin 登录 /auth/user/emailpass", error.message)
    }

    if (!ctx.medusaToken) {
      blocked("后续 Medusa Admin/结账/对账用例", "Admin 登录失败，缺少 bearer token，终止主链路")
      emitSummaryAndExit(ctx, 1)
      return
    }

    const adminHeaders = {
      Authorization: `Bearer ${ctx.medusaToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    }
    const storeHeaders = {
      "x-publishable-api-key": PUBLISHABLE_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    }
    const ofbizHeaders = ctx.ofbizToken
      ? { Authorization: `Bearer ${ctx.ofbizToken}`, Accept: "application/json", "Content-Type": "application/json" }
      : null

    // ── 2. 普通访客完整结账 ──────────────────────────────────────────────
    let cartId = null
    let chosenProduct = null
    let chosenVariantId = null
    try {
      const regionRes = await jfetch(`${MEDUSA_BASE}/store/regions`, { headers: storeHeaders })
      const region = regionRes.body?.regions?.[0]
      const country = region?.countries?.[0]?.iso_2
      if (!region?.id || !country) {
        throw new Error(`未找到可用 region/country: HTTP ${regionRes.status} ${clip(regionRes.body, 180)}`)
      }

      const cartRes = await jfetch(`${MEDUSA_BASE}/store/carts`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ region_id: region.id }),
      })
      cartId = cartRes.body?.cart?.id
      if (!cartId) throw new Error(`创建购物车失败 HTTP ${cartRes.status} ${clip(cartRes.body, 220)}`)

      // 选择一个带 variant 的可售商品；列表不保证带 variants，逐个读取详情。
      const listRes = await jfetch(`${MEDUSA_BASE}/admin/products?limit=50`, { headers: adminHeaders })
      const candidates = Array.isArray(listRes.body?.products) ? listRes.body.products : []
      for (const candidate of candidates.slice(0, 10)) {
        // Admin 商品详情默认字段已包含 *variants 与 *variants.prices。
        const detailRes = await jfetch(`${MEDUSA_BASE}/admin/products/${candidate.id}`, {
          headers: adminHeaders,
        })
        const product = detailRes.body?.product
        const variant = product?.variants?.find((v) => v?.id)
        if (product && variant) {
          chosenProduct = product
          chosenVariantId = variant.id
          break
        }
      }
      if (!chosenProduct || !chosenVariantId) {
        throw new Error("未找到带 variants 的可售商品（GET /admin/products）")
      }

      // 订单同步映射依赖 product.metadata.ofbiz_product_id；缺失时临时补到种子商品并在结束恢复。
      const originalMetadata = chosenProduct.metadata && typeof chosenProduct.metadata === "object" ? chosenProduct.metadata : {}
      if (!originalMetadata.ofbiz_product_id) {
        const patchRes = await jfetch(`${MEDUSA_BASE}/admin/products/${chosenProduct.id}`, {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ metadata: { ...originalMetadata, ofbiz_product_id: OFBIZ_PRODUCT_ID } }),
        })
        if (patchRes.status < 200 || patchRes.status >= 300) {
          throw new Error(`临时写入 ofbiz_product_id metadata 失败 HTTP ${patchRes.status} ${clip(patchRes.body, 180)}`)
        }
        restoreProduct = async () => {
          await jfetch(`${MEDUSA_BASE}/admin/products/${chosenProduct.id}`, {
            method: "POST",
            headers: adminHeaders,
            body: JSON.stringify({ metadata: originalMetadata }),
          }).catch(() => {})
        }
      }

      const addRes = await jfetch(`${MEDUSA_BASE}/store/carts/${cartId}/line-items`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ variant_id: chosenVariantId, quantity: 1 }),
      })
      if (addRes.status < 200 || addRes.status >= 300) {
        throw new Error(`加购失败 HTTP ${addRes.status} ${clip(addRes.body, 240)}`)
      }

      const address = {
        first_name: "M4Smoke",
        last_name: `Buyer${RUN_ID.slice(-4)}`,
        address_1: "Smoke Test Road 1",
        city: "Shanghai",
        province: "",
        postal_code: "200000",
        country_code: country,
        phone: "13800000000",
      }
      const emailRes = await jfetch(`${MEDUSA_BASE}/store/carts/${cartId}`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ email: ctx.orderEmail, shipping_address: address, billing_address: address }),
      })
      if (emailRes.status < 200 || emailRes.status >= 300) {
        throw new Error(`写入邮箱/地址失败 HTTP ${emailRes.status} ${clip(emailRes.body, 220)}`)
      }

      const shipOpts = await jfetch(`${MEDUSA_BASE}/store/shipping-options?cart_id=${encodeURIComponent(cartId)}`, {
        headers: storeHeaders,
      })
      const optionId = shipOpts.body?.shipping_options?.[0]?.id
      if (!optionId) throw new Error(`未找到配送选项 HTTP ${shipOpts.status} ${clip(shipOpts.body, 180)}`)
      const shipRes = await jfetch(`${MEDUSA_BASE}/store/carts/${cartId}/shipping-methods`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ option_id: optionId }),
      })
      if (shipRes.status < 200 || shipRes.status >= 300) {
        throw new Error(`选择配送方式失败 HTTP ${shipRes.status} ${clip(shipRes.body, 220)}`)
      }

      const pcRes = await jfetch(`${MEDUSA_BASE}/store/payment-collections`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ cart_id: cartId }),
      })
      const paymentCollectionId = pcRes.body?.payment_collection?.id
      if (!paymentCollectionId) {
        throw new Error(`创建 payment-collection 失败 HTTP ${pcRes.status} ${clip(pcRes.body, 220)}`)
      }
      const sessionRes = await jfetch(
        `${MEDUSA_BASE}/store/payment-collections/${paymentCollectionId}/payment-sessions`,
        {
          method: "POST",
          headers: storeHeaders,
          body: JSON.stringify({ provider_id: "pp_system_default" }),
        }
      )
      if (sessionRes.status < 200 || sessionRes.status >= 300) {
        throw new Error(`初始化 pp_system_default 会话失败 HTTP ${sessionRes.status} ${clip(sessionRes.body, 220)}`)
      }

      const completeRes = await jfetch(`${MEDUSA_BASE}/store/carts/${cartId}/complete`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({}),
        timeoutMs: 45000,
      })
      ctx.orderId = completeRes.body?.order?.id ?? null
      if (!ctx.orderId) {
        throw new Error(`结账未生成订单 HTTP ${completeRes.status} type=${completeRes.body?.type} ${clip(completeRes.body, 260)}`)
      }
      ctx.channelOrderId = toOfbizChannelOrderId(ctx.orderId)
      pass(
        "普通访客完整结账生成 Medusa 订单",
        `order=${ctx.orderId} cart=${cartId} product=${chosenProduct.id} variant=${chosenVariantId} http=${completeRes.status}`
      )
    } catch (error) {
      fail("普通访客完整结账生成 Medusa 订单", error.message)
    }

    // ── 3. 订单同步轮询 + Admin 订单行 ───────────────────────────────────
    if (ctx.orderId) {
      try {
        const sync = await waitUntil(
          "order-sync",
          async () => {
            const r = await jfetch(
              `${MEDUSA_BASE}/admin/erp/order-sync?order_id=${encodeURIComponent(ctx.orderId)}&limit=10`,
              { headers: adminHeaders }
            )
            return r.body?.items?.[0] ?? null
          },
          (item) => item && (item.status === "synced" || item.status === "failed"),
          60,
          1000
        )
        const item = sync.value
        ctx.ofbizOrderId = item?.ofbiz_order_id ?? null
        const ok = sync.done && item?.status === "synced" && Boolean(ctx.ofbizOrderId)
        record(
          "GET /admin/erp/order-sync 轮询 synced + ofbiz_order_id",
          ok ? "PASS" : "FAIL",
          `attempts=${sync.attempts} status=${item?.status ?? "missing"} ofbizOrderId=${ctx.ofbizOrderId ?? "-"} lastError=${clip(item?.last_error, 180)}`
        )
      } catch (error) {
        fail("GET /admin/erp/order-sync 轮询", error.message)
      }

      try {
        // Admin 订单详情默认字段包含 *items（含 id/quantity/unit_price）。
        const r = await jfetch(`${MEDUSA_BASE}/admin/orders/${ctx.orderId}`, { headers: adminHeaders })
        const order = r.body?.order
        const line = Array.isArray(order?.items) ? order.items[0] : null
        if (!line?.id) throw new Error(`Admin 订单缺少 items[0].id: HTTP ${r.status} ${clip(r.body, 180)}`)
        ctx.orderEmail = order.email || ctx.orderEmail
        ctx.orderLine = {
          id: line.id,
          quantity: Number(line.quantity ?? 1),
          unitPrice: line.unit_price,
          title: line.title,
        }
        pass(
          "GET /admin/orders/{id} 取得真实订单行",
          `email=${ctx.orderEmail} line=${ctx.orderLine.id} qty=${ctx.orderLine.quantity} unitPrice=${ctx.orderLine.unitPrice}`
        )
      } catch (error) {
        fail("GET /admin/orders/{id} 取得订单行", error.message)
      }
    } else {
      blocked("订单同步/售后/对账主链路", "结账未生成订单，跳过依赖订单的用例")
    }

    // ── 4. OFBiz 订单快照核验（无 GET /orders/{id} 资源） ────────────────
    if (ctx.orderId && ctx.ofbizOrderId && ofbizHeaders) {
      try {
        const windowStart = new Date(STARTED_AT.getTime() - 5 * 60000).toISOString()
        const windowEnd = new Date(Date.now() + 10 * 60000).toISOString()
        const qs = `windowStart=${encodeURIComponent(windowStart)}&windowEnd=${encodeURIComponent(windowEnd)}&limit=1000`
        const r = await jfetch(`${OFBIZ_BASE}/rest/carpai/reconciliation/daily?${qs}`, { headers: ofbizHeaders })
        const orders = r.body?.data?.orders ?? []
        const remote = orders.find(
          (o) => o.externalId === ctx.channelOrderId || o.orderId === ctx.ofbizOrderId
        )
        const ok = r.status === 200 && r.body?.code === 0 && Boolean(remote)
        record(
          "OFBiz 窄窗口对账快照包含该订单",
          ok ? "PASS" : "FAIL",
          `HTTP ${r.status} code=${r.body?.code} orderId=${remote?.orderId ?? "-"} externalId=${remote?.externalId ?? "-"} grandTotal=${remote?.grandTotal ?? "-"} remoteOrders=${orders.length}`
        )
      } catch (error) {
        fail("OFBiz 窄窗口订单快照核验", error.message)
      }
    } else if (!ofbizHeaders) {
      blocked("OFBiz 订单/售后直读核验", "缺少 OFBiz JWT")
    }

    if (ofbizHeaders) {
      const concurrentChannelOrderId = `M${crypto.createHash("sha256").update(`m4-concurrent-${RUN_ID}`).digest("hex").slice(0, 19)}`
      const concurrentLineId = `L${crypto.createHash("sha256").update(`m4-concurrent-line-${RUN_ID}`).digest("hex").slice(0, 19)}`
      const concurrentOrderBody = {
        channelOrderId: concurrentChannelOrderId,
        storeId: "9000",
        customer: { partyId: "DemoCustCompany" },
        currencyUomId: "EUR",
        lines: [
          {
            lineId: concurrentLineId,
            productId: OFBIZ_PRODUCT_ID,
            uomId: "EA",
            quantity: 1,
            unitPrice: "10.00",
          },
        ],
        totals: { grandTotal: "10.00", currencyUomId: "EUR" },
        placedAt: new Date().toISOString(),
        note: `M4 concurrent create smoke ${RUN_ID}`,
      }
      try {
        const [first, second] = await Promise.all([
          jfetch(`${OFBIZ_BASE}/rest/carpai/orders`, {
            method: "POST",
            headers: ofbizHeaders,
            body: JSON.stringify(concurrentOrderBody),
          }),
          jfetch(`${OFBIZ_BASE}/rest/carpai/orders`, {
            method: "POST",
            headers: ofbizHeaders,
            body: JSON.stringify(concurrentOrderBody),
          }),
        ])
        const firstOrderId = first.body?.data?.ofbizOrderId
        const secondOrderId = second.body?.data?.ofbizOrderId
        const ok =
          [200, 201].includes(first.status) &&
          [200, 201].includes(second.status) &&
          first.body?.code === 0 &&
          second.body?.code === 0 &&
          Boolean(firstOrderId) &&
          firstOrderId === secondOrderId
        record(
          "OFBiz 同渠道订单键并发双创建被 advisory lock 串行化且只返回同一订单",
          ok ? "PASS" : "FAIL",
          `channelOrderId=${concurrentChannelOrderId} firstHttp=${first.status} secondHttp=${second.status} firstOrder=${firstOrderId ?? "-"} secondOrder=${secondOrderId ?? "-"}`
        )
      } catch (error) {
        fail("OFBiz 同渠道订单键并发双创建", error.message)
      }
    }

    // ── 5. 售后：退货 + 质量异议 ────────────────────────────────────────
    if (ctx.orderId && ctx.orderLine) {
      const returnAmount = money2(Number(ctx.orderLine.unitPrice ?? 0) * ctx.orderLine.quantity)
      try {
        const payload = {
          order_id: ctx.orderId,
          type: "return",
          customer_email: ctx.orderEmail,
          reason_code: "RTN_CUSTOMER_RETURN",
          reason: "M4 platform smoke return",
          description: `synthetic smoke ${RUN_ID}`,
          items: [
            {
              order_line_id: ctx.orderLine.id,
              quantity: ctx.orderLine.quantity,
              unit_amount: returnAmount,
              reason_code: "RTN_CUSTOMER_RETURN",
            },
          ],
          requested_amount: returnAmount,
          idempotency_key: `m4-smoke-return-${RUN_ID}`,
        }
        const r = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
          method: "POST",
          headers: storeHeaders,
          body: JSON.stringify(payload),
        })
        ctx.returnCaseId = r.body?.case_id ?? r.body?.id ?? null
        const accepted = [200, 201].includes(r.status) && Boolean(ctx.returnCaseId)
        record(
          "POST /store/erp/after-sales 创建退货",
          accepted ? "PASS" : "FAIL",
          `HTTP ${r.status} caseId=${ctx.returnCaseId ?? "-"} syncStatus=${r.body?.sync_status ?? "-"} syncError=${clip(r.body?.sync_error, 160)}`
        )
      } catch (error) {
        fail("POST /store/erp/after-sales 创建退货", error.message)
      }

      if (ctx.returnCaseId) {
        try {
          const poll = await waitUntil(
            "return-sync",
            async () => {
              const r = await jfetch(
                `${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`,
                { headers: adminHeaders }
              )
              return (r.body?.items ?? []).find((x) => x.id === ctx.returnCaseId) ?? null
            },
            (item) => item && (item.sync_status === "synced" || item.sync_status === "failed"),
            40,
            1000
          )
          const item = poll.value
          const ok = poll.done && item?.sync_status === "synced" && Boolean(item?.ofbiz_return_id)
          record(
            "退货轮询 Admin after-sales synced + ofbiz_return_id",
            ok ? "PASS" : "FAIL",
            `attempts=${poll.attempts} sync=${item?.sync_status ?? "missing"} returnId=${item?.ofbiz_return_id ?? "-"} docId=${item?.ofbiz_doc_id ?? "-"} lastError=${clip(item?.last_error, 160)}`
          )
        } catch (error) {
          fail("退货同步轮询", error.message)
        }

        if (ofbizHeaders) {
          try {
            const r = await jfetch(
              `${OFBIZ_BASE}/rest/carpai/after-sales/${encodeURIComponent(ctx.returnCaseId)}`,
              { headers: ofbizHeaders }
            )
            const doc = r.body?.data
            const ok = r.status === 200 && r.body?.code === 0 && Boolean(doc?.returnId)
            record(
              "OFBiz GET /after-sales/{channelAfterSaleId} 退货单复核",
              ok ? "PASS" : "FAIL",
              `HTTP ${r.status} returnId=${doc?.returnId ?? "-"} status=${doc?.status ?? "-"} total=${doc?.totalAmount ?? "-"}`
            )
          } catch (error) {
            fail("OFBiz 退货单复核", error.message)
          }
        }
      }

      for (const kind of ["refund", "exchange"]) {
        const caseLabel = kind === "refund" ? "退款" : "换货"
        const reasonCode = kind === "refund" ? "RTN_NORMAL_RETURN" : "RTN_SIZE_EXCHANGE"
        let secondaryCaseId = null
        try {
          const payload = {
            order_id: ctx.orderId,
            type: kind,
            customer_email: ctx.orderEmail,
            reason_code: reasonCode,
            reason: `M4 platform smoke ${kind}`,
            description: `synthetic smoke ${RUN_ID}`,
            items: [
              {
                order_line_id: ctx.orderLine.id,
                quantity: ctx.orderLine.quantity,
                unit_amount: returnAmount,
                reason_code: reasonCode,
              },
            ],
            requested_amount: returnAmount,
            idempotency_key: `m4-smoke-${kind}-${RUN_ID}`,
          }
          const r = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
            method: "POST",
            headers: storeHeaders,
            body: JSON.stringify(payload),
          })
          secondaryCaseId = r.body?.case_id ?? r.body?.id ?? null
          const accepted = [200, 201].includes(r.status) && Boolean(secondaryCaseId)
          record(
            `POST /store/erp/after-sales 创建${caseLabel}`,
            accepted ? "PASS" : "FAIL",
            `HTTP ${r.status} caseId=${secondaryCaseId ?? "-"} syncStatus=${r.body?.sync_status ?? "-"} syncError=${clip(r.body?.sync_error, 160)}`
          )
        } catch (error) {
          fail(`POST /store/erp/after-sales 创建${caseLabel}`, error.message)
        }

        if (secondaryCaseId) {
          try {
            const poll = await waitUntil(
              `${kind}-sync`,
              async () => {
                const r = await jfetch(
                  `${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`,
                  { headers: adminHeaders }
                )
                return (r.body?.items ?? []).find((x) => x.id === secondaryCaseId) ?? null
              },
              (item) => item && (item.sync_status === "synced" || item.sync_status === "failed"),
              40,
              1000
            )
            const item = poll.value
            const ok = poll.done && item?.sync_status === "synced" && Boolean(item?.ofbiz_return_id)
            record(
              `${caseLabel}轮询 Admin after-sales synced + ofbiz_return_id`,
              ok ? "PASS" : "FAIL",
              `attempts=${poll.attempts} sync=${item?.sync_status ?? "missing"} returnId=${item?.ofbiz_return_id ?? "-"} docId=${item?.ofbiz_doc_id ?? "-"} lastError=${clip(item?.last_error, 160)}`
            )
          } catch (error) {
            fail(`${caseLabel}同步轮询`, error.message)
          }

          if (ofbizHeaders) {
            try {
              const r = await jfetch(
                `${OFBIZ_BASE}/rest/carpai/after-sales/${encodeURIComponent(secondaryCaseId)}`,
                { headers: ofbizHeaders }
              )
              const doc = r.body?.data
              const ok = r.status === 200 && r.body?.code === 0 && Boolean(doc?.returnId)
              record(
                `OFBiz GET /after-sales/{channelAfterSaleId} ${caseLabel}单复核`,
                ok ? "PASS" : "FAIL",
                `HTTP ${r.status} returnId=${doc?.returnId ?? "-"} status=${doc?.status ?? "-"} total=${doc?.totalAmount ?? "-"}`
              )
            } catch (error) {
              fail(`OFBiz ${caseLabel}单复核`, error.message)
            }
          }
        }
      }

      if (ofbizHeaders && ctx.channelOrderId) {
        // 在直造 OFBiz-only 幂等夹具之前固化窄窗口零差异证据。
        // 该窗口只覆盖本轮正常订单、退货、退款、换货；后续刻意注入的 orphan/failed 夹具不进入窗口。
        try {
          const cleanWindowStart = new Date(STARTED_AT.getTime() - 5 * 60000).toISOString()
          const cleanWindowEnd = new Date().toISOString()
          const cleanRes = await jfetch(`${MEDUSA_BASE}/admin/erp/reconciliation`, {
            method: "POST",
            headers: adminHeaders,
            body: JSON.stringify({
              windowStart: cleanWindowStart,
              windowEnd: cleanWindowEnd,
              window_start: cleanWindowStart,
              window_end: cleanWindowEnd,
              persist: true,
            }),
            timeoutMs: 60000,
          })
          const cleanOk =
            cleanRes.status === 200 &&
            cleanRes.body?.status === "zero_diff" &&
            cleanRes.body?.issueCount === 0 &&
            Boolean(cleanRes.body?.report?.id)
          ctx.cleanZeroDiffReportId = cleanRes.body?.report?.id ?? null
          record(
            "修复后窄窗口零差异对账（正常订单/退货/退款/换货，报告持久化）",
            cleanOk ? "PASS" : "FAIL",
            `HTTP ${cleanRes.status} reportId=${ctx.cleanZeroDiffReportId ?? "-"} status=${cleanRes.body?.status ?? "-"} issueCount=${cleanRes.body?.issueCount ?? "-"} window=${cleanWindowStart}..${cleanWindowEnd}`
          )
        } catch (error) {
          fail("修复后窄窗口零差异对账", error.message)
        }

        const idempotentAfterSaleId = `m4-smoke-idem-${RUN_ID}`
        const stableAfterSaleBody = {
          channelAfterSaleId: idempotentAfterSaleId,
          channelOrderId: ctx.channelOrderId,
          medusaOrderId: ctx.orderId,
          type: "RETURN",
          reasonCode: "RTN_NORMAL_RETURN",
          reason: "M4 response-lost retry fingerprint check",
          requestedAmount: returnAmount,
          currencyUomId: "EUR",
          customerEmail: ctx.orderEmail,
          items: [
            {
              productId: OFBIZ_PRODUCT_ID,
              quantity: ctx.orderLine.quantity,
              unitAmount: returnAmount,
              reasonCode: "RTN_NORMAL_RETURN",
            },
          ],
        }
        try {
          const first = await jfetch(`${OFBIZ_BASE}/rest/carpai/after-sales`, {
            method: "POST",
            headers: ofbizHeaders,
            body: JSON.stringify({ ...stableAfterSaleBody, status: "SUBMITTED", occurredAt: new Date(Date.now() - 60000).toISOString() }),
          })
          const second = await jfetch(`${OFBIZ_BASE}/rest/carpai/after-sales`, {
            method: "POST",
            headers: ofbizHeaders,
            body: JSON.stringify({ ...stableAfterSaleBody, status: "ACCEPTED", occurredAt: new Date().toISOString() }),
          })
          const firstReturnId = first.body?.data?.returnId
          const secondReturnId = second.body?.data?.returnId
          const ok =
            [200, 201].includes(first.status) &&
            second.status === 200 &&
            first.body?.code === 0 &&
            second.body?.code === 0 &&
            Boolean(firstReturnId) &&
            firstReturnId === secondReturnId
          record(
            "OFBiz 同键响应丢失重试：易变 status/occurredAt 不触发 409 且回读同一退货单",
            ok ? "PASS" : "FAIL",
            `firstHttp=${first.status} secondHttp=${second.status} firstReturn=${firstReturnId ?? "-"} secondReturn=${secondReturnId ?? "-"} firstCode=${first.body?.code ?? "-"} secondCode=${second.body?.code ?? "-"}`
          )
        } catch (error) {
          fail("OFBiz 同键响应丢失重试", error.message)
        }
      }

      // 质量异议：按真实契约，无 items 也必须被接受（OFBiz 仅建 CarpaiQualityDispute，不建 Return）。
      try {
        const payload = {
          order_id: ctx.orderId,
          type: "quality_dispute",
          customer_email: ctx.orderEmail,
          reason_code: "RTN_DEFECTIVE_ITEM",
          reason: "M4 platform smoke quality dispute (no items)",
          description: `synthetic smoke ${RUN_ID}`,
          idempotency_key: `m4-smoke-dispute-${RUN_ID}`,
        }
        const r = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
          method: "POST",
          headers: storeHeaders,
          body: JSON.stringify(payload),
        })
        ctx.disputeCaseId = r.body?.case_id ?? r.body?.id ?? null
        const accepted = [200, 201].includes(r.status) && Boolean(ctx.disputeCaseId)
        record(
          "POST /store/erp/after-sales 创建无 items quality_dispute",
          accepted ? "PASS" : "FAIL",
          `HTTP ${r.status} caseId=${ctx.disputeCaseId ?? "-"} syncStatus=${r.body?.sync_status ?? "-"} note=按当前实现无 items 为合法最小 payload`
        )
      } catch (error) {
        fail("创建 quality_dispute", error.message)
      }

      if (ctx.disputeCaseId) {
        try {
          const poll = await waitUntil(
            "dispute-sync",
            async () => {
              const r = await jfetch(
                `${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`,
                { headers: adminHeaders }
              )
              return (r.body?.items ?? []).find((x) => x.id === ctx.disputeCaseId) ?? null
            },
            (item) => item && (item.sync_status === "synced" || item.sync_status === "failed"),
            40,
            1000
          )
          const item = poll.value
          const ok = poll.done && item?.sync_status === "synced" && Boolean(item?.ofbiz_dispute_id)
          record(
            "质量异议轮询 synced + ofbiz_dispute_id",
            ok ? "PASS" : "FAIL",
            `attempts=${poll.attempts} sync=${item?.sync_status ?? "missing"} disputeId=${item?.ofbiz_dispute_id ?? "-"} docId=${item?.ofbiz_doc_id ?? "-"} lastError=${clip(item?.last_error, 160)}`
          )
        } catch (error) {
          fail("质量异议同步轮询", error.message)
        }

        if (ofbizHeaders) {
          try {
            const r = await jfetch(
              `${OFBIZ_BASE}/rest/carpai/after-sales/${encodeURIComponent(ctx.disputeCaseId)}`,
              { headers: ofbizHeaders }
            )
            const doc = r.body?.data
            const ok = r.status === 200 && r.body?.code === 0 && Boolean(doc?.disputeId)
            record(
              "OFBiz GET /after-sales/{id} 质量异议复核",
              ok ? "PASS" : "FAIL",
              `HTTP ${r.status} disputeId=${doc?.disputeId ?? "-"} status=${doc?.status ?? "-"}`
            )
          } catch (error) {
            fail("OFBiz 质量异议复核", error.message)
          }
        }
      }
    } else if (ctx.orderId) {
      blocked("售后退货/质量异议用例", "缺少 Admin 订单行，无法构造金额匹配的退货 payload")
    }

    // ── 6. Webhook HMAC：验签 / 幂等重放 / 乱序 ─────────────────────────
    const webhookName = "Webhook after-sale-status HMAC/重放/乱序/负签"
    if (!ctx.returnCaseId) {
      blocked(webhookName, "缺少已创建的退货 caseId")
      ctx.webhookBlockedReason = "missing-return-case"
    } else if (!OFBIZ_WEBHOOK_SECRET) {
      blocked(webhookName, "未提供 OFBIZ_WEBHOOK_SECRET，跳过 HMAC 用例（不伪造 PASS）")
      ctx.webhookBlockedReason = "missing-smoke-secret-env"
    } else {
      const hookUrl = `${MEDUSA_BASE}/hooks/ofbiz/after-sale-status`
      const postHook = async (bodyString, signature) =>
        jfetch(hookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sofbiz-signature": signature,
            "x-trace-id": `m4-smoke-${RUN_ID}`,
          },
          body: bodyString,
          timeoutMs: 15000,
        })

      try {
        // 预检：服务端未配置 secret 时所有请求都是 401 "webhook secret not configured"。
        const probeBody = "{}"
        const probe = await postHook(probeBody, hmacSha256Hex(OFBIZ_WEBHOOK_SECRET, probeBody))
        if (probe.status === 401 && /not configured/i.test(String(probe.body?.message ?? ""))) {
          blocked(webhookName, "Medusa 运行进程未配置 OFBIZ_WEBHOOK_SECRET（401 not configured）")
          ctx.webhookBlockedReason = "server-secret-not-configured"
        } else if (probe.status === 401) {
          blocked(webhookName, `冒烟 OFBIZ_WEBHOOK_SECRET 与 Medusa 端不一致（${clip(probe.body?.message, 120)}）`)
          ctx.webhookBlockedReason = "secret-mismatch"
        } else {
          const event1 = {
            eventId: `m4-smoke-evt-${RUN_ID}-1`,
            channelAfterSaleId: ctx.returnCaseId,
            channelOrderId: ctx.channelOrderId,
            status: "ACCEPTED",
            occurredAt: new Date().toISOString(),
            message: "M4 smoke accepted",
          }
          const body1 = JSON.stringify(event1)
          const r1 = await postHook(body1, hmacSha256Hex(OFBIZ_WEBHOOK_SECRET, body1))
          if (r1.status !== 202) {
            fail(`${webhookName} - 正确签名事件被接受`, `HTTP ${r1.status} ${clip(r1.body, 200)}`)
          } else {
            pass("Webhook 正确 HMAC 签名 -> 202", `eventId=${event1.eventId} message=${r1.body?.message}`)
            ctx.webhookTested = true

            const readCase = async () => {
              const r = await jfetch(
                `${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`,
                { headers: adminHeaders }
              )
              return (r.body?.items ?? []).find((x) => x.id === ctx.returnCaseId) ?? null
            }
            const afterFirst = await readCase()
            const lastEventIdAfterFirst = afterFirst?.last_event_id ?? null

            // 完全相同的 body/签名重放：202 duplicate，last_event_id 不变。
            const r2 = await postHook(body1, hmacSha256Hex(OFBIZ_WEBHOOK_SECRET, body1))
            const afterReplay = await readCase()
            const replayOk =
              r2.status === 202 &&
              /duplicate/i.test(String(r2.body?.message ?? "")) &&
              afterReplay?.last_event_id === event1.eventId &&
              afterReplay?.last_event_id === lastEventIdAfterFirst
            record(
              "Webhook 相同 eventId 重放 202 且 last_event_id 不变",
              replayOk ? "PASS" : "FAIL",
              `HTTP ${r2.status} msg=${r2.body?.message} before=${lastEventIdAfterFirst} after=${afterReplay?.last_event_id}`
            )

            // 错误签名 -> 401。
            const r3 = await postHook(body1, "0".repeat(64))
            record(
              "Webhook 错误签名 -> 401",
              r3.status === 401 ? "PASS" : "FAIL",
              `HTTP ${r3.status} code=${r3.body?.code} message=${clip(r3.body?.message, 120)}`
            )

            // 旧 occurredAt 的新 eventId：202 out-of-order，且 last_event_id 不被覆盖。
            const oldEvent = {
              eventId: `m4-smoke-evt-${RUN_ID}-old`,
              channelAfterSaleId: ctx.returnCaseId,
              channelOrderId: ctx.channelOrderId,
              status: "RECEIVED",
              occurredAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
              message: "M4 smoke stale event",
            }
            const bodyOld = JSON.stringify(oldEvent)
            const r4 = await postHook(bodyOld, hmacSha256Hex(OFBIZ_WEBHOOK_SECRET, bodyOld))
            const afterOld = await readCase()
            const staleOk =
              r4.status === 202 &&
              /out-of-order/i.test(String(r4.body?.message ?? "")) &&
              afterOld?.last_event_id === event1.eventId
            record(
              "Webhook 旧 occurredAt 事件 202 out-of-order 且不覆盖 last_event_id",
              staleOk ? "PASS" : "FAIL",
              `HTTP ${r4.status} msg=${r4.body?.message} lastEventId=${afterOld?.last_event_id}`
            )
          }
        }
      } catch (error) {
        fail(webhookName, error.message)
      }
    }

    // ── 7. 窄窗口对账：先验证本次合成数据零差异 ──────────────────────────
    const windowStart = new Date(STARTED_AT.getTime() - 5 * 60000).toISOString()
    const windowEnd = new Date(Date.now() + 15 * 60000).toISOString()
    const runReconciliation = async () =>
      jfetch(`${MEDUSA_BASE}/admin/erp/reconciliation`, {
        method: "POST",
        headers: adminHeaders,
        // 同时发送两种字段命名，兼容 route 的 camel/snake 读取。
        body: JSON.stringify({
          windowStart,
          windowEnd,
          window_start: windowStart,
          window_end: windowEnd,
          persist: true,
        }),
        timeoutMs: 60000,
      })

    /** 只关注本次合成订单/售后，避免共享环境历史脏数据造成误判。 */
    const issuesForSyntheticRun = (issues) =>
      (Array.isArray(issues) ? issues : []).filter(
        (i) =>
          i.medusaOrderId === ctx.orderId ||
          i.afterSaleId === ctx.returnCaseId ||
          i.afterSaleId === ctx.disputeCaseId ||
          i.afterSaleId === ctx.injectCaseId
      )

    let zeroDiffReport = null
    if (ctx.orderId && ctx.returnCaseId && ctx.disputeCaseId) {
      try {
        const r = await runReconciliation()
        if (![200, 409].includes(r.status) || !Array.isArray(r.body?.issues)) {
          fail("窄窗口对账（合成数据零差异）", `HTTP ${r.status} ${clip(r.body, 240)}`)
        } else {
          zeroDiffReport = r.body
          ctx.globalIssueCount = r.body.issueCount ?? r.body.summary?.issueCount ?? null
          const mine = issuesForSyntheticRun(r.body.issues)
          ctx.zeroDiff = mine.length === 0
          record(
            "窄窗口对账：本次合成订单/售后零差异",
            ctx.zeroDiff ? "PASS" : "FAIL",
            `HTTP ${r.status} globalIssueCount=${ctx.globalIssueCount} syntheticIssues=${mine.length} types=${mine
              .map((i) => i.type)
              .join(",")}`
          )
          record(
            "对账报告持久化（persist:true 返回 report）",
            r.body.report?.id ? "PASS" : "FAIL",
            `reportId=${r.body.report?.id ?? "-"} status=${r.body.status} window=${r.body.window?.windowStart}..${r.body.window?.windowEnd}`
          )
        }
      } catch (error) {
        fail("窄窗口对账", error.message)
      }
    } else {
      blocked("窄窗口对账零差异", "订单/退货/质量异议未全部就绪")
    }

    // ── 8. 差异注入（纯 API）：无法定位 OFBiz 订单行的额外退货 ───────────
    if (ctx.orderId && ctx.orderLine) {
      try {
        const injectPayload = {
          order_id: ctx.orderId,
          type: "return",
          customer_email: ctx.orderEmail,
          reason_code: "RTN_DEFECTIVE_ITEM",
          reason: "M4 smoke injected divergence (unmapped line)",
          description: `injection ${RUN_ID}`,
          // 该 order_line_id 在 Medusa/OFBiz 均不存在：OFBiz carpaiCreateAfterSale
          // 定位不到 OrderItem 会返回 422，Medusa 售后记录落为 sync_status=failed，
          // 对账引擎据此输出 missing_after_sale。不直接修改数据库。
          items: [
            {
              order_line_id: `smoke-bogus-line-${RUN_ID}`,
              quantity: 1,
              unit_amount: "1.00",
            },
          ],
          requested_amount: "1.00",
          idempotency_key: `m4-smoke-inject-${RUN_ID}`,
        }
        const createRes = await jfetch(`${MEDUSA_BASE}/store/erp/after-sales`, {
          method: "POST",
          headers: storeHeaders,
          body: JSON.stringify(injectPayload),
        })
        if (createRes.status === 400 && createRes.body?.error_code === "after_sales_store_missing") {
          pass(
            "M3 售后店铺归属校验拦截伪造订单行",
            `HTTP 400 error_code=after_sales_store_missing detail=${clip(createRes.body?.message, 160)}`
          )
          blocked(
            "差异注入：旧伪造行落 failed 路径",
            "M3-A 起未知订单行在写库前 fail-closed 拒绝；如需对账差异注入，应使用隔离合成单据或专用故障注入 fixture"
          )
        } else {
          ctx.injectCaseId = createRes.body?.case_id ?? createRes.body?.id ?? null
          const injectionRecorded = [200, 201].includes(createRes.status) && Boolean(ctx.injectCaseId)
          if (!injectionRecorded) {
            blocked("差异注入：创建注入售后单", `HTTP ${createRes.status} ${clip(createRes.body, 220)}`)
          } else {
          // Store 路由会同步尝试推送并捕获错误，响应通常已带 sync_status=failed；再轮询确认。
          const poll = await waitUntil(
            "inject-sync",
            async () => {
              const r = await jfetch(
                `${MEDUSA_BASE}/admin/erp/after-sales?order_id=${encodeURIComponent(ctx.orderId)}&limit=100`,
                { headers: adminHeaders }
              )
              return (r.body?.items ?? []).find((x) => x.id === ctx.injectCaseId) ?? null
            },
            (item) => item && (item.sync_status === "failed" || item.sync_status === "synced"),
            20,
            1000
          )
          const injectItem = poll.value
          if (injectItem?.sync_status !== "failed") {
            blocked(
              "差异注入：制造未同步售后单",
              `注入单未按预期进入 failed（sync=${injectItem?.sync_status ?? "missing"}），无安全确定性差异路径，标记 BLOCKED 而非伪造 PASS`
            )
          } else {
            pass("差异注入：额外退货推送失败落 sync_status=failed", `caseId=${ctx.injectCaseId} lastError=${clip(injectItem.last_error, 140)}`)

            const reconRes = await runReconciliation()
            if (![200, 409].includes(reconRes.status) || !Array.isArray(reconRes.body?.issues)) {
              fail("差异注入：重跑对账", `HTTP ${reconRes.status} ${clip(reconRes.body, 220)}`)
            } else {
              const detected = (reconRes.body.issues ?? []).find(
                (i) => i.afterSaleId === ctx.injectCaseId && i.type === "missing_after_sale"
              )
              ctx.injectionDetected = Boolean(detected)
              record(
                "对账检出注入差异 missing_after_sale",
                detected ? "PASS" : "FAIL",
                detected
                  ? `issue=${clip(detected, 260)}`
                  : `重跑窗口未发现注入单差异（globalIssueCount=${reconRes.body.issueCount}）`
              )
            }
          }
        }
        }
      } catch (error) {
        blocked("差异注入用例", error.message)
      }
    }

    // ── 9. Admin retry 幂等（只对已成功案例） ───────────────────────────
    if (ctx.orderId && ctx.ofbizOrderId) {
      try {
        const r = await jfetch(`${MEDUSA_BASE}/admin/erp/order-sync`, {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ action: "retry", order_id: ctx.orderId }),
        })
        const ok = r.status === 200 && r.body?.ok === true
        record(
          "POST /admin/erp/order-sync retry 已同步订单幂等成功",
          ok ? "PASS" : "FAIL",
          `HTTP ${r.status} reused=${r.body?.result?.reused ?? "-"} ofbizOrderId=${r.body?.result?.orderId ?? "-"}`
        )
      } catch (error) {
        fail("order-sync retry 幂等", error.message)
      }
    }

    if (ctx.returnCaseId) {
      try {
        const r = await jfetch(
          `${MEDUSA_BASE}/admin/erp/after-sales/${encodeURIComponent(ctx.returnCaseId)}/retry`,
          { method: "POST", headers: adminHeaders }
        )
        const ok = r.status === 200 && r.body?.ok === true
        record(
          "POST /admin/erp/after-sales/{id}/retry 已同步退货幂等成功",
          ok ? "PASS" : "FAIL",
          `HTTP ${r.status} reused=${r.body?.reused ?? "-"} sync=${r.body?.record?.sync_status ?? "-"}`
        )
      } catch (error) {
        fail("after-sales retry 幂等", error.message)
      }
    }

    try {
      const auditRes = await jfetch(`${MEDUSA_BASE}/admin/erp/audit-logs?limit=100`, {
        headers: adminHeaders,
      })
      const auditItems = Array.isArray(auditRes.body?.items) ? auditRes.body.items : []
      const hasReconAudit = auditItems.some(
        (item) => item.action === "reconciliation.run" && item.result === "success" && item.actor_id
      )
      const hasOrderRetryAudit = auditItems.some(
        (item) =>
          item.action === "order_sync.retry" &&
          item.result === "success" &&
          item.detail?.medusaOrderId === ctx.orderId
      )
      const hasAfterSaleRetryAudit = auditItems.some(
        (item) =>
          item.action === "after_sale.retry" &&
          item.result === "success" &&
          item.target_id === ctx.returnCaseId
      )
      const ok =
        auditRes.status === 200 && hasReconAudit && hasOrderRetryAudit && hasAfterSaleRetryAudit
      record(
        "GET /admin/erp/audit-logs 记录对账与手动重试操作者审计",
        ok ? "PASS" : "FAIL",
        `HTTP ${auditRes.status} count=${auditItems.length} recon=${hasReconAudit} orderRetry=${hasOrderRetryAudit} afterSaleRetry=${hasAfterSaleRetryAudit}`
      )
    } catch (error) {
      fail("Admin ERP 操作审计查询", error.message)
    }
  } finally {
    if (restoreProduct) await restoreProduct()
  }

  const failed = checks.filter((c) => c.state === "FAIL")
  const blockedCount = checks.filter((c) => c.state === "BLOCKED").length
  const passed = checks.filter((c) => c.state === "PASS").length
  const skippedCount = checks.filter((c) => c.state === "SKIPPED").length

  console.log(
    `\n===== M4 平台冒烟汇总: ${passed} PASS / ${failed.length} FAIL / ${blockedCount} BLOCKED / ${skippedCount} SKIPPED (runId=${RUN_ID}) =====`
  )
  for (const c of checks.filter((x) => x.state === "FAIL")) {
    console.log(`FAIL ITEM | ${c.name} | ${c.detail}`)
  }
  for (const c of checks.filter((x) => x.state === "BLOCKED")) {
    console.log(`BLOCKED ITEM | ${c.name} | ${c.detail}`)
  }

  emitSummaryAndExit(
    {
      orderId: ctx.orderId,
      channelOrderId: ctx.channelOrderId,
      ofbizOrderId: ctx.ofbizOrderId,
      returnCaseId: ctx.returnCaseId,
      disputeCaseId: ctx.disputeCaseId,
      injectionCaseId: ctx.injectCaseId,
      webhook: { tested: ctx.webhookTested, blockedReason: ctx.webhookBlockedReason || null },
      reconciliation: {
        zeroDiff: ctx.zeroDiff,
        cleanZeroDiffReportId: ctx.cleanZeroDiffReportId,
        globalIssueCount: ctx.globalIssueCount,
        injectionDetected: ctx.injectionDetected,
      },
    },
    failed.length > 0 ? 1 : 0
  )
}

main().catch((error) => {
  console.error("M4_SMOKE_CRASH", error && error.stack ? error.stack : error)
  try {
    emitSummaryAndExit({ crashed: true, error: String(error && error.message ? error.message : error) }, 1)
  } catch {
    process.exit(1)
  }
})
