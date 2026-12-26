#!/usr/bin/env node
/**
 * TR-8.2 故障注入可重放脚本（M14 T8）
 *
 * 验证：
 *   1. OFBiz 停服期间，Medusa 预置购物车仍可完成下单（order.placed 不阻断下单）；
 *   2. order.placed 订阅器产生 status=failed 的待补偿归因记录与失败告警日志；
 *   3. 恢复 OFBiz 后，管理端 retry 将归因补写为 synced，并核对 OFBiz OrderHeader/OrderAttribute。
 *
 * 必填环境变量（无内置凭据/口令默认值）：
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD
 *   MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD
 *   OFBIZ_DATABASE_URL / MEDUSA_DATABASE_URL
 *   SMOKE_ALLOW_WRITES=1             显式确认目标为一次性本地/CI 环境
 *   TR82_OFBIZ_STOP_CMD              停服命令（如 pkill -f 'org.apache.ofbiz'）
 *   TR82_OFBIZ_START_CMD             恢复命令（需后台拉起 OFBiz 并尽快返回）
 *
 * 可选环境变量：
 *   SMOKE_OFBIZ_BASE                 默认 http://127.0.0.1:8089
 *   SMOKE_MEDUSA_BASE                默认 http://127.0.0.1:9000
 *   TR82_MEDUSA_LOG                  Medusa 日志文件路径（提供后额外断言失败告警日志）
 *
 * 说明：脚本会写入带唯一 runId 的测试购物车/订单与归因记录，禁止指向生产库。
 */
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { execSync } = require("child_process")
const { Client } = require("pg")

const REPO_ROOT = path.resolve(__dirname, "../../..")
const OFBIZ_BASE = process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089"
const OFBIZ_REST = `${OFBIZ_BASE}/rest`
const MEDUSA = process.env.SMOKE_MEDUSA_BASE || "http://127.0.0.1:9000"

function readEnv(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=")
    if (idx > 0 && !line.trim().startsWith("#")) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}

const backendEnv = readEnv(path.join(REPO_ROOT, "medusa/apps/backend/.env"))
const env = { ...backendEnv, ...process.env }

const OFBIZ_USER = env.OFBIZ_REST_USER || env.OFBIZ_USER || ""
const OFBIZ_PASS = env.OFBIZ_REST_PASSWORD || ""
const MEDUSA_ADMIN_EMAIL = env.MEDUSA_ADMIN_EMAIL || ""
const MEDUSA_ADMIN_PASSWORD = env.MEDUSA_ADMIN_PASSWORD || ""
const OFBIZ_DB_URL = env.OFBIZ_DATABASE_URL || ""
const MEDUSA_DB_URL = env.MEDUSA_DATABASE_URL || ""
const STOP_CMD = env.TR82_OFBIZ_STOP_CMD || ""
const START_CMD = env.TR82_OFBIZ_START_CMD || ""
const MEDUSA_LOG = env.TR82_MEDUSA_LOG || ""

const results = []
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${detail}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function jfetch(url, opts) {
  const res = await fetch(url, opts)
  const text = await res.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: res.status, body }
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex")
}

/** 与 medusa/apps/backend/src/lib/live-attribution-bridge.ts 同口径的 OFBiz 外部单号短键 */
function toOfbizChannelOrderId(orderId) {
  return orderId.length <= 20 ? orderId : `M${sha256Hex(orderId).slice(0, 19)}`
}

async function ofbizHealthy() {
  try {
    const res = await fetch(`${OFBIZ_BASE}/accounting`, { redirect: "manual", signal: AbortSignal.timeout(3000) })
    return [200, 302].includes(res.status)
  } catch {
    return false
  }
}

async function waitOfbizDown(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await ofbizHealthy())) return true
    await sleep(500)
  }
  return false
}

async function waitOfbizUp(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await ofbizHealthy()) return true
    await sleep(2000)
  }
  return false
}

async function main() {
  if (!OFBIZ_USER || !OFBIZ_PASS) {
    console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
    process.exit(2)
  }
  if (!MEDUSA_ADMIN_EMAIL || !MEDUSA_ADMIN_PASSWORD) {
    console.error("缺少 MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD")
    process.exit(2)
  }
  if (!OFBIZ_DB_URL || !MEDUSA_DB_URL) {
    console.error("缺少 OFBIZ_DATABASE_URL / MEDUSA_DATABASE_URL（脚本不提供内置数据库凭据）")
    process.exit(2)
  }
  if (env.SMOKE_ALLOW_WRITES !== "1") {
    console.error("拒绝执行：脚本会向测试库写入数据，请确认目标为一次性本地/CI 环境后设置 SMOKE_ALLOW_WRITES=1")
    process.exit(2)
  }
  if (!STOP_CMD || !START_CMD) {
    console.error("缺少 TR82_OFBIZ_STOP_CMD / TR82_OFBIZ_START_CMD（必须显式提供，避免误停非测试环境）")
    process.exit(2)
  }

  const runId = Date.now().toString(36).toUpperCase()
  const medusaDb = new Client({ connectionString: MEDUSA_DB_URL })
  const ofbizDb = new Client({ connectionString: OFBIZ_DB_URL })
  let productId = null
  let origMeta = null
  let adminHeaders = null
  let ofbizMayBeStopped = false

  try {
    await medusaDb.connect()
    await ofbizDb.connect()

    // 1. 前置健康检查：故障注入前 OFBiz / Medusa 均可用
    const initiallyUp = await ofbizHealthy()
    check("故障注入前 OFBiz 健康检查", initiallyUp, `${OFBIZ_BASE}/accounting alive=${initiallyUp}`)
    if (!initiallyUp) throw new Error("OFBiz 未处于运行状态，无法执行停服前预置流程")
    const medusaHealth = await fetch(`${MEDUSA}/health`).then((r) => r.text()).catch((e) => `error:${e.message}`)
    check("故障注入前 Medusa 健康检查", /OK/i.test(medusaHealth), `health=${medusaHealth.slice(0, 60)}`)

    // 2. Medusa 管理端登录 + publishable key
    const login = await jfetch(`${MEDUSA}/auth/user/emailpass`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: MEDUSA_ADMIN_EMAIL, password: MEDUSA_ADMIN_PASSWORD }),
    })
    const medusaToken = login.body?.token ?? null
    check("Medusa Admin 登录", Boolean(medusaToken), `HTTP ${login.status}`)
    if (!medusaToken) throw new Error("Medusa Admin 登录失败")
    const mh = { Authorization: `Bearer ${medusaToken}`, "Content-Type": "application/json" }
    adminHeaders = mh

    const pk = (await medusaDb.query("SELECT token FROM api_key WHERE type='publishable' ORDER BY created_at DESC LIMIT 1")).rows[0]?.token
    check("读取 Medusa publishable key", Boolean(pk), pk ? "found" : "missing")
    if (!pk) throw new Error("未找到 publishable key")
    const storeHeaders = { "x-publishable-api-key": pk, "Content-Type": "application/json" }

    // 3. 停服前完成直播加购与结账前置步骤（直播价校验需要 OFBiz 在线）
    const regionRes = await jfetch(`${MEDUSA}/store/regions`, { headers: storeHeaders })
    const regions = regionRes.body?.regions ?? []
    const region = regions.find((r) => r.currency_code === "cny") ?? regions[0]
    const country = region?.countries?.find((c) => c.iso_2 === "cn")?.iso_2 ?? region?.countries?.[0]?.iso_2
    if (!region?.id || !country) throw new Error(`未找到可用 region/country: HTTP ${regionRes.status}`)

    const cartRes = await jfetch(`${MEDUSA}/store/carts`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ region_id: region.id }) })
    const cartId = cartRes.body?.cart?.id
    check("创建故障注入测试购物车", Boolean(cartId), `HTTP ${cartRes.status} cart=${cartId}`)
    if (!cartId) throw new Error(`创建购物车失败 HTTP ${cartRes.status}`)

    const prodList = await jfetch(`${MEDUSA}/admin/products?limit=1`, { headers: mh })
    const product = prodList.body?.products?.[0]
    if (!product?.id) throw new Error("未找到 Medusa 商品")
    productId = product.id
    origMeta = product.metadata ?? {}
    await jfetch(`${MEDUSA}/admin/products/${productId}`, {
      method: "POST",
      headers: mh,
      body: JSON.stringify({ metadata: { ...origMeta, ofbiz_product_id: "CTN-001" } }),
    })

    const addRes = await jfetch(`${MEDUSA}/store/live/cart/lines`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ cart_id: cartId, live_session_id: "LIVE-SES-9001", live_room_id: "LIVE-ROOM-9000", anchor_type: "ROBOT", items: [{ product_id: "CTN-001", quantity: 1 }] }),
    })
    const cartMeta = addRes.body?.cart?.metadata ?? {}
    check(
      "停服前直播加购成功并写入归因 metadata",
      addRes.status === 200 && cartMeta.live_session_id === "LIVE-SES-9001",
      `HTTP ${addRes.status} metadata=${JSON.stringify(cartMeta)}`
    )
    if (addRes.status !== 200) throw new Error(`直播加购失败 HTTP ${addRes.status}`)

    const address = { first_name: "Fault", last_name: "Inject", address_1: "Test Road 1", city: "Berlin", province: "", postal_code: "10115", country_code: country, phone: "13800000000" }
    await jfetch(`${MEDUSA}/store/carts/${cartId}`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ email: `tr82-${runId.toLowerCase()}@example.com`, shipping_address: address, billing_address: address }),
    })
    const shipOpts = await jfetch(`${MEDUSA}/store/shipping-options?cart_id=${cartId}`, { headers: storeHeaders })
    const optionId = shipOpts.body?.shipping_options?.[0]?.id
    if (!optionId) throw new Error("未找到配送选项")
    await jfetch(`${MEDUSA}/store/carts/${cartId}/shipping-methods`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ option_id: optionId }) })
    const pc = await jfetch(`${MEDUSA}/store/payment-collections`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ cart_id: cartId }) })
    const pcId = pc.body?.payment_collection?.id
    if (!pcId) throw new Error("创建支付集合失败")
    await jfetch(`${MEDUSA}/store/payment-collections/${pcId}/payment-sessions`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ provider_id: "pp_system_default" }) })

    // 4. 注入故障：停止 OFBiz 并等待健康检查失败
    ofbizMayBeStopped = true
    try {
      execSync(STOP_CMD, { cwd: REPO_ROOT, stdio: "inherit", shell: true })
    } catch (e) {
      console.log(`WARN | 停服命令返回非零（继续探测端口）: ${e.message}`)
    }
    const down = await waitOfbizDown(30000)
    check("故障注入：OFBiz 已停服", down, `${OFBIZ_BASE}/accounting unreachable=${down}`)
    if (!down) throw new Error("OFBiz 未在 30s 内停止，无法验证停服下单")

    // 5. OFBiz 停服时完成下单（不阻断）
    const complete = await jfetch(`${MEDUSA}/store/carts/${cartId}/complete`, { method: "POST", headers: storeHeaders, body: JSON.stringify({}) })
    const order = complete.body?.order
    check(
      "OFBiz 停服时 Medusa 完整结账仍成功",
      complete.status === 200 && Boolean(order?.id),
      `HTTP ${complete.status} type=${complete.body?.type} order=${order?.id}`
    )
    if (!order?.id) throw new Error(`停服结账未生成订单: ${JSON.stringify(complete.body).slice(0, 240)}`)

    // 6. 等待 order.placed 订阅器写入 failed 待补偿记录
    let failedRow = null
    for (let i = 0; i < 60; i++) {
      await sleep(500)
      failedRow = (await medusaDb.query("SELECT id, status, ofbiz_order_id, last_error FROM live_order_attribution WHERE order_id = $1", [order.id])).rows[0]
      if (failedRow && failedRow.status !== "pending") break
    }
    check(
      "order.placed 生成 failed 待补偿归因记录",
      failedRow?.status === "failed" && Boolean(failedRow?.last_error),
      JSON.stringify({ id: failedRow?.id, status: failedRow?.status, last_error: failedRow?.last_error?.slice(0, 160) })
    )
    if (!failedRow?.id) throw new Error("未生成 live_order_attribution 待补偿记录")

    if (MEDUSA_LOG) {
      let logLine = ""
      for (let i = 0; i < 10; i++) {
        if (fs.existsSync(MEDUSA_LOG)) {
          const hit = fs
            .readFileSync(MEDUSA_LOG, "utf8")
            .split(/\r?\n/)
            .filter((line) => /\[live-attribution\]/.test(line) && /fail|OFBiz/i.test(line))
          if (hit.length) {
            logLine = hit[hit.length - 1]
            break
          }
        }
        await sleep(500)
      }
      check("Medusa 日志记录归因失败告警", Boolean(logLine), logLine.slice(0, 240) || `未在 ${MEDUSA_LOG} 找到 live-attribution 失败日志`)
    }

    // 7. 恢复 OFBiz 并等待健康检查通过
    execSync(START_CMD, { cwd: REPO_ROOT, stdio: "ignore", shell: true })
    const up = await waitOfbizUp(180000)
    if (up) ofbizMayBeStopped = false
    check("恢复启动 OFBiz", up, `${OFBIZ_BASE}/accounting alive=${up}`)
    if (!up) throw new Error("OFBiz 未在 180s 内恢复")

    // 8. 管理端 retry 补写归因 -> synced
    const retry = await jfetch(`${MEDUSA}/admin/live/attributions`, {
      method: "POST",
      headers: mh,
      body: JSON.stringify({ action: "retry", attribution_id: failedRow.id }),
    })
    const rec = retry.body?.record
    check(
      "恢复后 retry 归因转 synced",
      retry.status === 200 && rec?.status === "synced" && Boolean(rec?.ofbiz_order_id),
      `HTTP ${retry.status} status=${rec?.status} ofbiz_order_id=${rec?.ofbiz_order_id}`
    )
    const syncedRow = (await medusaDb.query("SELECT status, ofbiz_order_id, last_error FROM live_order_attribution WHERE id = $1", [failedRow.id])).rows[0]
    check("live_order_attribution 状态=synced", syncedRow?.status === "synced" && Boolean(syncedRow?.ofbiz_order_id), JSON.stringify(syncedRow))

    const retryAgain = await jfetch(`${MEDUSA}/admin/live/attributions`, {
      method: "POST",
      headers: mh,
      body: JSON.stringify({ action: "retry", attribution_id: failedRow.id }),
    })
    check(
      "归因 retry 幂等",
      retryAgain.status === 200 && retryAgain.body?.alreadySynced === true,
      `HTTP ${retryAgain.status} alreadySynced=${retryAgain.body?.alreadySynced}`
    )

    // 9. OFBiz OrderHeader / OrderAttribute 闭环核对
    const ofbizOrderId = rec?.ofbiz_order_id ?? syncedRow?.ofbiz_order_id
    if (ofbizOrderId) {
      const header = await ofbizDb.query("SELECT order_id, external_id, status_id, currency_uom, grand_total FROM order_header WHERE order_id = $1", [ofbizOrderId])
      const attrs = await ofbizDb.query("SELECT attr_name, attr_value FROM order_attribute WHERE order_id = $1 AND attr_name LIKE 'LIVE_%'", [ofbizOrderId])
      const attrMap = Object.fromEntries(attrs.rows.map((x) => [x.attr_name, x.attr_value]))
      const expectedKey = toOfbizChannelOrderId(order.id)
      check(
        "OFBiz OrderHeader/OrderAttribute 闭环",
        header.rows[0]?.external_id === expectedKey &&
          attrMap.LIVE_SESSION_ID === "LIVE-SES-9001" &&
          attrMap.LIVE_ROOM_ID === "LIVE-ROOM-9000" &&
          attrMap.LIVE_ANCHOR_TYPE === "ROBOT",
        `header=${JSON.stringify(header.rows[0] ?? null)} attrs=${JSON.stringify(attrMap)}`
      )
    } else {
      check("OFBiz OrderHeader/OrderAttribute 闭环", false, "缺少 ofbiz_order_id")
    }
  } finally {
    if (ofbizMayBeStopped) {
      try {
        console.log("WARN | 脚本异常退出，尝试恢复启动 OFBiz")
        execSync(START_CMD, { cwd: REPO_ROOT, stdio: "ignore", shell: true })
      } catch (e) {
        console.error(`恢复启动命令失败: ${e.message}`)
      }
    }
    if (productId && origMeta !== null && adminHeaders) {
      await jfetch(`${MEDUSA}/admin/products/${productId}`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ metadata: origMeta }),
      }).catch(() => {})
    }
    await medusaDb.end().catch(() => {})
    await ofbizDb.end().catch(() => {})
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n===== TR-8.2 故障注入汇总: ${results.length - failed.length}/${results.length} PASS =====`)
  if (failed.length > 0) {
    console.log("FAILED:")
    for (const f of failed) console.log(` - ${f.name}: ${f.detail}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error("TR-8.2 SMOKE CRASH", e)
  process.exit(1)
})
