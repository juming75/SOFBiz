#!/usr/bin/env node
/**
 * M14 LIVE 直播后端冒烟脚本（T7 / T8 / T17）
 *
 * 覆盖：OFBiz JWT、直播房间/场次 state、观众弹幕、商品点击、渠道订单、归因回写幂等、
 * 计数对账、OrderAttribute 落库、Medusa 管理端直播接口（经 OFBiz 适配器）、失败归因重试、
 * 购物车直播加购 404/200，以及 Medusa 完整结账 → order.placed 订阅器 → OFBiz 订单/归因闭环。
 *
 * 运行（Node 20+，需在 medusa 工作区安装依赖的 shell 或设置 NODE_PATH 以解析 pg）：
 *   OFBIZ_REST_USER=admin OFBIZ_REST_PASSWORD=*** \
 *   MEDUSA_ADMIN_EMAIL=admin@example.com MEDUSA_ADMIN_PASSWORD=*** \
 *   node plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs
 *
 * 必填环境变量（无内置凭据/口令默认值）：
 *   OFBIZ_DATABASE_URL   OFBiz 数据库连接串（如 postgres://user:pass@host:5432/ofbiz）
 *   MEDUSA_DATABASE_URL  Medusa 数据库连接串（如 postgres://user:pass@host:5432/medusa_cn）
 *   SMOKE_ALLOW_WRITES=1 显式确认目标为一次性本地/CI 环境（脚本会写入测试数据）
 *
 * 可选环境变量：
 *   SMOKE_OFBIZ_BASE     默认 http://127.0.0.1:8089
 *   SMOKE_MEDUSA_BASE    默认 http://127.0.0.1:9000
 *   SMOKE_SKIP_CHECKOUT  置 1 时跳过完整结账用例（例如环境未配置配送/支付 provider 时）
 *
 * 注意：脚本会向一次性测试库写入带唯一 runId 的测试数据（弹幕、订单、购物车、归因记录），
 *      未设置 SMOKE_ALLOW_WRITES=1 时直接拒绝执行；禁止指向生产库。
 */
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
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

const results = []
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${detail}`)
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

  const runId = Date.now().toString(36).toUpperCase()
  const channelOrderId = `SMOKE-${runId}`
  const guestToken = `smoke-guest-${runId}`

  // 1. OFBiz health
  try {
    const res = await fetch(`${OFBIZ_BASE}/accounting`, { redirect: "manual" })
    check("OFBiz /accounting 健康检查", [200, 302].includes(res.status), `HTTP ${res.status}`)
  } catch (e) {
    check("OFBiz /accounting 健康检查", false, e.message)
  }

  // 2. OFBiz JWT
  let ofbizToken = null
  try {
    const basic = "Basic " + Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASS}`).toString("base64")
    const r = await jfetch(`${OFBIZ_REST}/auth/carpai/token`, {
      method: "POST",
      headers: { Authorization: basic, "Content-Type": "application/json", "Accept-Language": "zh-CN" },
    })
    if (r.status !== 200) console.log("auth detail:", JSON.stringify(r.body).slice(0, 300))
    ofbizToken = r.body?.access_token ?? r.body?.data?.access_token ?? r.body?.token ?? null
    check("OFBiz JWT 签发 /rest/auth/carpai/token", Boolean(ofbizToken), `HTTP ${r.status}`)
  } catch (e) {
    check("OFBiz JWT 签发 /rest/auth/carpai/token", false, e.message)
  }
  const auth = {
    Authorization: `Bearer ${ofbizToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  }

  // 2.5 一店一间并发双创建：两个真实事务同时写入，验证唯一索引兜底（409/40902）
  const raceStoreId = env.SMOKE_RACE_STORE_ID || "RentalStore"
  try {
    const cleanDb = new Client({ connectionString: OFBIZ_DB_URL })
    await cleanDb.connect()
    await cleanDb.query("DELETE FROM carpai_live_room WHERE store_id = $1", [raceStoreId])
    await cleanDb.end()

    const payload = JSON.stringify({ storeId: raceStoreId, roomName: "并发创建冒烟房间" })
    const [r1, r2] = await Promise.all([
      jfetch(`${OFBIZ_REST}/carpai/live/rooms`, { method: "POST", headers: auth, body: payload }),
      jfetch(`${OFBIZ_REST}/carpai/live/rooms`, { method: "POST", headers: auth, body: payload }),
    ])
    const results = [r1, r2]
    const successes = results.filter((r) => [200, 201].includes(r.status) && r.body?.code === 0)
    const conflicts = results.filter((r) => r.status === 409 && r.body?.code === 40902)
    const raceRoomId = successes[0]?.body?.data?.liveRoomId ?? null
    check(
      "并发双创建同一店铺仅一间成功（另一 409/40902）",
      successes.length === 1 && conflicts.length === 1 && Boolean(raceRoomId),
      `status=${results.map((r) => r.status).join("/")} code=${results.map((r) => r.body?.code).join("/")} room=${raceRoomId}`
    )

    const verifyDb = new Client({ connectionString: OFBIZ_DB_URL })
    await verifyDb.connect()
    const rows = await verifyDb.query("SELECT live_room_id FROM carpai_live_room WHERE store_id = $1", [raceStoreId])
    check(
      "并发后数据库中该店铺仅保留一间房",
      rows.rowCount === 1 && rows.rows[0].live_room_id === raceRoomId,
      JSON.stringify(rows.rows)
    )
    await verifyDb.query("DELETE FROM carpai_live_room WHERE store_id = $1", [raceStoreId])
    await verifyDb.end()
  } catch (e) {
    check("并发双创建同一店铺仅一间成功（另一 409/40902）", false, e.message)
  }

  // 3. GET rooms
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/rooms`, { headers: auth })
    const items = r.body?.data?.items ?? []
    check("GET /live/rooms", r.status === 200 && r.body?.code === 0 && items.length >= 1, `HTTP ${r.status} code=${r.body?.code} rooms=${items.length}`)
  } catch (e) {
    check("GET /live/rooms", false, e.message)
  }

  // 4. GET session state
  let state = null
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/state`, { headers: auth })
    state = r.body?.data ?? null
    check(
      "GET /live/sessions/LIVE-SES-9001/state",
      r.status === 200 && r.body?.code === 0 && state?.session?.liveSessionId === "LIVE-SES-9001",
      `HTTP ${r.status} code=${r.body?.code} cues=${state?.cues?.length} products=${state?.products?.length} messages=${state?.messages?.length}`
    )
  } catch (e) {
    check("GET /live/sessions/LIVE-SES-9001/state", false, e.message)
  }

  // 5. POST viewer message
  try {
    const content = `冒烟测试弹幕 ${runId}`
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/messages`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ roleTypeId: "VIEWER", msgType: "TEXT", content, guestToken }),
    })
    const id = r.body?.data?.liveMessageId
    check("POST /live/sessions/LIVE-SES-9001/messages 观众弹幕", [200, 201].includes(r.status) && r.body?.code === 0 && Boolean(id), `HTTP ${r.status} code=${r.body?.code} id=${id}`)
  } catch (e) {
    check("POST /live/sessions/LIVE-SES-9001/messages 观众弹幕", false, e.message)
  }

  // 6. POST product click
  try {
    const before = state?.products?.find((p) => p.liveProductId === "LIVE-LP-9001")?.clickCount ?? 0
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/products/LIVE-LP-9001/click`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    const after = r.body?.data?.clickCount
    check("POST /live/products/LIVE-LP-9001/click 商品点击", r.status === 200 && r.body?.code === 0 && after === before + 1, `HTTP ${r.status} clickCount ${before} -> ${after}`)
  } catch (e) {
    check("POST /live/products/LIVE-LP-9001/click 商品点击", false, e.message)
  }

  // 6.5 T9 直播价与库存校验（加购/下单共用口径）
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/validate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ items: [{ productId: "CTN-001", quantity: 1 }] }),
    })
    const item = r.body?.data?.items?.[0]
    check(
      "POST /live/sessions/LIVE-SES-9001/validate 直播价校验通过",
      r.status === 200 && r.body?.code === 0 && item?.priceSource === "LIVE_PRICE" && Number(item?.livePrice) > 0 && Number(item?.originalPrice) >= Number(item?.livePrice),
      `HTTP ${r.status} item=${JSON.stringify(item)}`
    )
  } catch (e) {
    check("POST /live/sessions/LIVE-SES-9001/validate 直播价校验通过", false, e.message)
  }
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/validate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ productId: "CTN-001", quantity: 1000000 }),
    })
    check("直播配额不足拒绝 422/42213", r.status === 422 && r.body?.code === 42213, `HTTP ${r.status} code=${r.body?.code} msg=${r.body?.message}`)
  } catch (e) {
    check("直播配额不足拒绝 422/42213", false, e.message)
  }

  // 6.6 T11 弹幕审核模式（PRE_MODERATE 先审后显 + 审核动作）
  let t11MsgId = null
  try {
    await jfetch(`${OFBIZ_REST}/carpai/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: auth, body: JSON.stringify({ moderationMode: "PRE_MODERATE" }) })
    const p = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/messages`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ roleTypeId: "VIEWER", msgType: "TEXT", content: `冒烟待审弹幕 ${runId}`, guestToken: `smoke-mod-${runId}` }),
    })
    t11MsgId = p.body?.data?.liveMessageId
    const pendingOk = p.status === 201 && p.body?.data?.auditStatusId === "MSG_PENDING"
    const listBefore = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/messages?limit=500`, { headers: auth })
    const hidden = !(listBefore.body?.data?.items || []).some((m) => m.liveMessageId === t11MsgId)
    const mod = await jfetch(`${OFBIZ_REST}/carpai/live/messages/${t11MsgId}/moderate`, { method: "POST", headers: auth, body: JSON.stringify({ action: "APPROVE" }) })
    const approved = mod.status === 200 && mod.body?.data?.auditStatusId === "MSG_VISIBLE" && mod.body?.data?.auditedByUserLogin === "admin" && Boolean(mod.body?.data?.auditedDate)
    const listAfter = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/messages?limit=500`, { headers: auth })
    const visible = (listAfter.body?.data?.items || []).some((m) => m.liveMessageId === t11MsgId)
    check("T11 PRE_MODERATE 先审后显（PENDING→不可见→APPROVE→可见）", pendingOk && hidden && approved && visible, `pending=${pendingOk} hidden=${hidden} approved=${approved} visible=${visible}`)
  } catch (e) {
    check("T11 PRE_MODERATE 先审后显（PENDING→不可见→APPROVE→可见）", false, e.message)
  } finally {
    await jfetch(`${OFBIZ_REST}/carpai/live/rooms/LIVE-ROOM-9000`, { method: "PATCH", headers: auth, body: JSON.stringify({ moderationMode: "AUTO_VISIBLE" }) }).catch(() => {})
    if (t11MsgId && OFBIZ_DB_URL) {
      const db = new Client({ connectionString: OFBIZ_DB_URL })
      await db.connect().then(() => db.query("DELETE FROM carpai_live_message WHERE live_message_id = $1", [t11MsgId])).catch(() => {}).finally(() => db.end().catch(() => {}))
    }
  }

  // 6.7 T12 转化漏斗/复盘统计
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/analytics`, { headers: auth })
    const d = r.body?.data
    const summaryOk = Boolean(d?.summary) && Array.isArray(d?.funnel) && d.funnel.length === 5 && Boolean(d?.caliber?.gmv) && Boolean(d?.calibratedAt)
    const ov = await jfetch(`${OFBIZ_REST}/carpai/live/analytics/overview?storeId=9000`, { headers: auth })
    const od = ov.body?.data
    const ovOk = ov.status === 200 && ov.body?.code === 0 && Number(od?.totals?.sessionCount) === (od?.sessions?.length ?? -1) && (od?.sessions || []).some((x) => x.liveSessionId === "LIVE-SES-9001")
    check("T12 GET /live/sessions/{id}/analytics + /live/analytics/overview", r.status === 200 && r.body?.code === 0 && summaryOk && ovOk, `analyticsHTTP=${r.status} funnel=${d?.funnel?.length} overviewHTTP=${ov.status} sessions=${od?.sessions?.length}`)
  } catch (e) {
    check("T12 GET /live/sessions/{id}/analytics + /live/analytics/overview", false, e.message)
  }

  // 6.8 T10 机器人应答与 cue 编排
  const t10Msgs = []
  try {
    const rr = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/robot/reply`, { method: "POST", headers: auth, body: JSON.stringify({ content: "CTN-001 多少钱", provider: "local" }) })
    const rd = rr.body?.data
    if (rd?.replyMessageId) t10Msgs.push(rd.replyMessageId)
    const cue1 = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/cues/LIVE-CUE-9001/run`, { method: "POST", headers: auth, body: JSON.stringify({ force: "true" }) })
    const cd = cue1.body?.data
    if (cd?.message?.liveMessageId) t10Msgs.push(cd.message.liveMessageId)
    const cue2 = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/cues/LIVE-CUE-9001/run`, { method: "POST", headers: auth, body: "{}" })
    check(
      "T10 机器人应答（本地降级+AI 标识）与 cue 执行/幂等",
      rr.status === 200 && rr.body?.code === 0 && rd?.provider === "local" && /2\.35/.test(rd?.reply || "") && rd?.reply.includes(rd?.aiLabelText)
        && cue1.status === 200 && cd?.alreadyPlayed === false && cd?.message?.roleTypeId === "ROBOT"
        && cue2.status === 200 && cue2.body?.data?.alreadyPlayed === true,
      `replyHTTP=${rr.status} provider=${rd?.provider} cueHTTP=${cue1.status} played=${cd?.alreadyPlayed} idem=${cue2.body?.data?.alreadyPlayed}`
    )
  } catch (e) {
    check("T10 机器人应答（本地降级+AI 标识）与 cue 执行/幂等", false, e.message)
  } finally {
    if (t10Msgs.length && OFBIZ_DB_URL) {
      const db = new Client({ connectionString: OFBIZ_DB_URL })
      await db.connect().then(() => db.query("UPDATE carpai_live_script SET cue_status_id='CUE_PLAYED' WHERE script_cue_id='LIVE-CUE-9001'").then(() => db.query("DELETE FROM carpai_live_message WHERE live_message_id = ANY($1::varchar[])", [t10Msgs]))).catch(() => {}).finally(() => db.end().catch(() => {}))
    }
  }

  // 7. Create OFBiz order
  let ofbizOrderId = null
  try {
    const orderReq = {
      channelOrderId,
      storeId: "9000",
      customer: { partyId: "DemoCustCompany", email: "smoke@example.com", name: "冒烟测试" },
      currencyUomId: "CNY",
      lines: [{ lineId: "li_1", productId: "CTN-001", quantity: 2, unitPrice: "3.50", uomId: "UOM_PIECE", discountAmount: "0.00" }],
      totals: { subtotal: "7.00", discount: "0.00", shipping: "0.00", tax: "0.00", grandTotal: "7.00" },
      shippingAddress: { contactName: "冒烟", address1: "测试路 1 号", city: "上海", province: "上海", postalCode: "200000", country: "CN", phone: "13800000000" },
      placedAt: new Date().toISOString(),
      note: "直播冒烟测试订单",
    }
    const r = await jfetch(`${OFBIZ_REST}/carpai/orders`, {
      method: "POST",
      headers: { ...auth, "Idempotency-Key": channelOrderId },
      body: JSON.stringify(orderReq),
    })
    ofbizOrderId = r.body?.data?.ofbizOrderId ?? null
    check("POST /carpai/orders 创建冒烟订单", [200, 201].includes(r.status) && r.body?.code === 0 && Boolean(ofbizOrderId), `HTTP ${r.status} code=${r.body?.code} ofbizOrderId=${ofbizOrderId}`)
  } catch (e) {
    check("POST /carpai/orders 创建冒烟订单", false, e.message)
  }

  // 8. OFBiz attribution record
  try {
    if (!ofbizOrderId) throw new Error("无订单，跳过")
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/attribution`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ channelOrderId, anchorType: "ROBOT" }),
    })
    check("POST /live/sessions/LIVE-SES-9001/attribution 归因回写", r.status === 200 && r.body?.code === 0, `HTTP ${r.status} code=${r.body?.code} data=${JSON.stringify(r.body?.data)}`)
  } catch (e) {
    check("POST /live/sessions/LIVE-SES-9001/attribution 归因回写", false, e.message)
  }

  // 9. OFBiz attribution idempotent replay
  try {
    if (!ofbizOrderId) throw new Error("无订单，跳过")
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/attribution`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ channelOrderId, anchorType: "ROBOT" }),
    })
    const d = r.body?.data ?? {}
    const replayOk = r.body?.code === 0 && (d.alreadyRecorded === true || d.idempotent === true || d.recorded === true)
    check("归因回写幂等重放", replayOk, `HTTP ${r.status} data=${JSON.stringify(d)}`)
  } catch (e) {
    check("归因回写幂等重放", false, e.message)
  }

  // 10. OFBiz reconcile
  try {
    const r = await jfetch(`${OFBIZ_REST}/carpai/live/sessions/LIVE-SES-9001/reconcile`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    })
    const d = r.body?.data ?? {}
    const ok = r.status === 200 && r.body?.code === 0 && Number(d.attributedOrders ?? 0) >= 1 && Array.isArray(d.items) && d.items.some((i) => Number(i.after?.orderCount ?? 0) >= 1)
    check("POST /live/sessions/LIVE-SES-9001/reconcile 计数对账", ok, `HTTP ${r.status} attributedOrders=${d.attributedOrders} after=${JSON.stringify(d.items?.map((i) => [i.liveProductId, i.after]))}`)
  } catch (e) {
    check("POST /live/sessions/LIVE-SES-9001/reconcile 计数对账", false, e.message)
  }

  // 11. DB verification in OFBiz
  const ofbizDb = new Client({ connectionString: OFBIZ_DB_URL })
  try {
    await ofbizDb.connect()
    if (ofbizOrderId) {
      const a = await ofbizDb.query("SELECT attr_name, attr_value FROM order_attribute WHERE order_id = $1 AND attr_name LIKE 'LIVE_%' ORDER BY attr_name", [ofbizOrderId])
      check("OrderAttribute 留存直播归因", a.rows.some((x) => x.attr_name === "LIVE_SESSION_ID" && x.attr_value === "LIVE-SES-9001"), JSON.stringify(a.rows))
    }
    const lp = await ofbizDb.query("SELECT live_product_id, order_count, stock_sold, gmv_amount FROM carpai_live_product WHERE live_product_id = 'LIVE-LP-9001'")
    const row = lp.rows[0] ?? {}
    check("CarpaiLiveProduct 计数更新", Number(row.order_count) >= 1 && Number(row.stock_sold) >= 2, JSON.stringify(row))
  } catch (e) {
    check("OFBiz 归因落库校验", false, e.message)
  }

  // 12. Medusa admin login
  let medusaToken = null
  try {
    const r = await jfetch(`${MEDUSA}/auth/user/emailpass`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: MEDUSA_ADMIN_EMAIL, password: MEDUSA_ADMIN_PASSWORD }),
    })
    medusaToken = r.body?.token ?? null
    check("Medusa Admin 登录", Boolean(medusaToken), `HTTP ${r.status}`)
  } catch (e) {
    check("Medusa Admin 登录", false, e.message)
  }
  const mh = { Authorization: `Bearer ${medusaToken}`, "Content-Type": "application/json" }

  // 13. Medusa admin live rooms -> OFBiz adapter
  try {
    const r = await jfetch(`${MEDUSA}/admin/live/rooms`, { headers: mh })
    const rooms = Array.isArray(r.body?.rooms) ? r.body.rooms : Array.isArray(r.body?.items) ? r.body.items : []
    check("Medusa GET /admin/live/rooms（OFBiz 适配器）", r.status === 200 && rooms.length >= 1, `HTTP ${r.status} rooms=${rooms.length} keys=${Object.keys(r.body ?? {}).join(",")}`)
  } catch (e) {
    check("Medusa GET /admin/live/rooms（OFBiz 适配器）", false, e.message)
  }

  // 14. Medusa admin messages -> OFBiz adapter
  try {
    const r = await jfetch(`${MEDUSA}/admin/live/sessions/LIVE-SES-9001/messages`, { headers: mh })
    const items = Array.isArray(r.body?.items) ? r.body.items : Array.isArray(r.body?.messages) ? r.body.messages : []
    check("Medusa GET /admin/live/sessions/LIVE-SES-9001/messages（OFBiz 适配器）", r.status === 200 && items.length >= 1, `HTTP ${r.status} items=${items.length}`)
  } catch (e) {
    check("Medusa GET /admin/live/sessions/LIVE-SES-9001/messages（OFBiz 适配器）", false, e.message)
  }

  // 15. Medusa admin attributions list
  try {
    const r = await jfetch(`${MEDUSA}/admin/live/attributions?session_id=LIVE-SES-9001`, { headers: mh })
    check("Medusa GET /admin/live/attributions 列表", r.status === 200 && typeof r.body?.summary?.total === "number", `HTTP ${r.status} total=${r.body?.summary?.total} byStatus=${JSON.stringify(r.body?.summary?.byStatus)}`)
  } catch (e) {
    check("Medusa GET /admin/live/attributions 列表", false, e.message)
  }

  // 16. Medusa admin reconcile -> OFBiz
  try {
    const r = await jfetch(`${MEDUSA}/admin/live/attributions`, {
      method: "POST",
      headers: mh,
      body: JSON.stringify({ action: "reconcile", live_session_id: "LIVE-SES-9001" }),
    })
    check("Medusa POST /admin/live/attributions reconcile", r.status === 200 && Boolean(r.body?.result), `HTTP ${r.status} result=${JSON.stringify(r.body?.result)}`)
  } catch (e) {
    check("Medusa POST /admin/live/attributions reconcile", false, e.message)
  }

  const medusaDb = new Client({ connectionString: MEDUSA_DB_URL })
  await medusaDb.connect()

  // 17. Medusa admin retry attribution (seeded failed row -> OFBiz -> synced)
  const attrId = `lattr_smoke_${runId.toLowerCase()}`
  try {
    await medusaDb.query(
      `INSERT INTO live_order_attribution (id, order_id, cart_id, live_session_id, live_room_id, anchor_type, status, last_error, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'failed',$7, now(), now())
       ON CONFLICT (order_id) WHERE deleted_at IS NULL DO UPDATE SET status='failed', last_error=$7`,
      [attrId, channelOrderId, `cart_smoke_${runId.toLowerCase()}`, "LIVE-SES-9001", "LIVE-ROOM-9001", "ROBOT", "simulated failure"]
    )
    const r = await jfetch(`${MEDUSA}/admin/live/attributions`, {
      method: "POST",
      headers: mh,
      body: JSON.stringify({ action: "retry", attribution_id: attrId }),
    })
    const rec = r.body?.record
    check("Medusa POST /admin/live/attributions retry（失败归因补写）", r.status === 200 && rec?.status === "synced" && Boolean(rec?.ofbiz_order_id), `HTTP ${r.status} status=${rec?.status} ofbiz_order_id=${rec?.ofbiz_order_id}`)
    const row = await medusaDb.query("SELECT status, ofbiz_order_id FROM live_order_attribution WHERE id = $1", [attrId])
    check("live_order_attribution 状态=synced", row.rows[0]?.status === "synced" && Boolean(row.rows[0]?.ofbiz_order_id), JSON.stringify(row.rows[0]))
  } catch (e) {
    check("Medusa POST /admin/live/attributions retry（失败归因补写）", false, e.message)
  }

  // 18. Storefront store route: live cart lines attribution metadata (T17)
  let pk = null
  try {
    pk = (await medusaDb.query("SELECT token FROM api_key WHERE type='publishable' ORDER BY created_at DESC LIMIT 1")).rows[0]?.token
    if (!pk) throw new Error("未找到 publishable key")
    const storeHeaders = { "x-publishable-api-key": pk, "Content-Type": "application/json" }

    const neg = await jfetch(`${MEDUSA}/store/live/cart/lines`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ cart_id: "cart_does_not_exist", live_session_id: "LIVE-SES-9001", items: [{ product_id: "CTN-001", quantity: 1 }] }),
    })
    check("POST /store/live/cart/lines 无效购物车返回 404", neg.status === 404 && neg.body?.code === "CART_NOT_FOUND", `HTTP ${neg.status} body=${JSON.stringify(neg.body).slice(0, 200)}`)

    const regionRes = await jfetch(`${MEDUSA}/store/regions`, { headers: storeHeaders })
    const liveRegions = regionRes.body?.regions ?? []
    const regionId = (liveRegions.find((r) => r.currency_code === "cny") ?? liveRegions[0])?.id
    if (!regionId) throw new Error(`未找到 region: HTTP ${regionRes.status} ${JSON.stringify(regionRes.body).slice(0, 200)}`)
    const cartRes = await jfetch(`${MEDUSA}/store/carts`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ region_id: regionId }) })
    const cartId = cartRes.body?.cart?.id
    if (!cartId) throw new Error(`创建购物车失败 HTTP ${cartRes.status} ${JSON.stringify(cartRes.body).slice(0, 200)}`)

    const prodList = await jfetch(`${MEDUSA}/admin/products?limit=1`, { headers: mh })
    const product = prodList.body?.products?.[0]
    if (!product?.id) throw new Error("未找到 Medusa 商品")
    const origMeta = product.metadata ?? {}
    await jfetch(`${MEDUSA}/admin/products/${product.id}`, { method: "POST", headers: mh, body: JSON.stringify({ metadata: { ...origMeta, ofbiz_product_id: "CTN-001" } }) })

    const addRes = await jfetch(`${MEDUSA}/store/live/cart/lines`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ cart_id: cartId, live_session_id: "LIVE-SES-9001", live_room_id: "LIVE-ROOM-9000", anchor_type: "ROBOT", items: [{ product_id: "CTN-001", quantity: 1 }] }),
    })
    const meta = addRes.body?.cart?.metadata ?? {}
    const metaOk = addRes.status === 200 && meta.live_session_id === "LIVE-SES-9001" && Boolean(meta.live_attribution_source ?? meta.live_anchor_type ?? meta.live_room_id ?? meta.live_cart_id)
    check("POST /store/live/cart/lines 直播加购写归因 metadata", metaOk, `HTTP ${addRes.status} metadata=${JSON.stringify(meta)} items=${addRes.body?.cart?.items?.length ?? 0}`)

    // T9：已结束场次的直播加购被 OFBiz 校验拒绝（422/42211）
    const endedSessionId = `SE-${runId}`
    const sesRes = await jfetch(`${OFBIZ_REST}/carpai/live/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        liveSessionId: endedSessionId,
        liveRoomId: "LIVE-ROOM-9000",
        statusId: "LS_ENDED",
        scheduledStartDate: "2026-12-25 10:00:00",
        actualStartDate: "2026-12-25 10:00:00",
        actualEndDate: "2026-12-25 11:00:00",
      }),
    })
    const endedAdd = await jfetch(`${MEDUSA}/store/live/cart/lines`, {
      method: "POST",
      headers: storeHeaders,
      body: JSON.stringify({ cart_id: cartId, live_session_id: endedSessionId, items: [{ product_id: "CTN-001", quantity: 1 }] }),
    })
    check(
      "POST /store/live/cart/lines 已结束场次拒绝 422/42211",
      sesRes.status === 201 && endedAdd.status === 422 && endedAdd.body?.code === 42211,
      `sessionHTTP=${sesRes.status} HTTP ${endedAdd.status} code=${endedAdd.body?.code} msg=${endedAdd.body?.message}`
    )
    await ofbizDb.query("DELETE FROM carpai_live_session WHERE live_session_id = $1", [endedSessionId]).catch(() => {})

    await jfetch(`${MEDUSA}/admin/products/${product.id}`, { method: "POST", headers: mh, body: JSON.stringify({ metadata: origMeta }) })
  } catch (e) {
    check("POST /store/live/cart/lines 直播加购写归因 metadata", false, e.message)
  }

  // 19-23. Full checkout -> order.placed -> OFBiz order + attribution (T8 / T17)
  if (env.SMOKE_SKIP_CHECKOUT === "1") {
    console.log("SKIP | 完整结账闭环用例（SMOKE_SKIP_CHECKOUT=1）")
  } else {
    let productId = null
    let origMeta = null
    try {
      const storeHeaders = { "x-publishable-api-key": pk, "Content-Type": "application/json" }
      const regionRes = await jfetch(`${MEDUSA}/store/regions`, { headers: storeHeaders })
      const regions = regionRes.body?.regions ?? []
      const region = regions.find((r) => r.currency_code === "cny") ?? regions[0]
      const country = region?.countries?.find((c) => c.iso_2 === "cn")?.iso_2 ?? region?.countries?.[0]?.iso_2
      if (!region?.id || !country) throw new Error("未找到可用 region/country")

      const cartRes = await jfetch(`${MEDUSA}/store/carts`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ region_id: region.id }) })
      const cartId = cartRes.body?.cart?.id
      if (!cartId) throw new Error(`创建购物车失败 HTTP ${cartRes.status}`)

      const prodList = await jfetch(`${MEDUSA}/admin/products?limit=1`, { headers: mh })
      const product = prodList.body?.products?.[0]
      if (!product?.id) throw new Error("未找到 Medusa 商品")
      productId = product.id
      origMeta = product.metadata ?? {}
      await jfetch(`${MEDUSA}/admin/products/${productId}`, { method: "POST", headers: mh, body: JSON.stringify({ metadata: { ...origMeta, ofbiz_product_id: "CTN-001" } }) })

      const addRes = await jfetch(`${MEDUSA}/store/live/cart/lines`, {
        method: "POST",
        headers: storeHeaders,
        body: JSON.stringify({ cart_id: cartId, live_session_id: "LIVE-SES-9001", live_room_id: "LIVE-ROOM-9000", anchor_type: "ROBOT", items: [{ product_id: "CTN-001", quantity: 1 }] }),
      })
      const address = { first_name: "Smoke", last_name: "Buyer", address_1: "Test Road 1", city: "Berlin", province: "", postal_code: "10115", country_code: country, phone: "13800000000" }
      await jfetch(`${MEDUSA}/store/carts/${cartId}`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ email: `live-smoke-${runId.toLowerCase()}@example.com`, shipping_address: address, billing_address: address }) })
      const shipOpts = await jfetch(`${MEDUSA}/store/shipping-options?cart_id=${cartId}`, { headers: storeHeaders })
      const optionId = shipOpts.body?.shipping_options?.[0]?.id
      if (!optionId) throw new Error("未找到配送选项")
      await jfetch(`${MEDUSA}/store/carts/${cartId}/shipping-methods`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ option_id: optionId }) })
      const pc = await jfetch(`${MEDUSA}/store/payment-collections`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ cart_id: cartId }) })
      const pcId = pc.body?.payment_collection?.id
      if (!pcId) throw new Error("创建支付集合失败")
      await jfetch(`${MEDUSA}/store/payment-collections/${pcId}/payment-sessions`, { method: "POST", headers: storeHeaders, body: JSON.stringify({ provider_id: "pp_system_default" }) })
      const complete = await jfetch(`${MEDUSA}/store/carts/${cartId}/complete`, { method: "POST", headers: storeHeaders, body: JSON.stringify({}) })
      const order = complete.body?.order
      check("Medusa 完整结账创建订单", complete.status === 200 && Boolean(order?.id), `HTTP ${complete.status} type=${complete.body?.type} order=${order?.id} add=${addRes.status}`)
      if (!order?.id) throw new Error(`结账未生成订单: ${JSON.stringify(complete.body).slice(0, 240)}`)

      let row = null
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 500))
        row = (await medusaDb.query("SELECT id, status, ofbiz_order_id, last_error FROM live_order_attribution WHERE order_id = $1", [order.id])).rows[0]
        if (row && row.status !== "pending") break
      }
      check(
        "order.placed → live_order_attribution synced",
        row?.status === "synced" && Boolean(row?.ofbiz_order_id),
        JSON.stringify({ status: row?.status, ofbiz_order_id: row?.ofbiz_order_id, last_error: row?.last_error?.slice(0, 160) })
      )
      if (row?.ofbiz_order_id) {
        const header = await ofbizDb.query("SELECT order_id, external_id, status_id, currency_uom, grand_total FROM order_header WHERE order_id = $1", [row.ofbiz_order_id])
        const attrs = await ofbizDb.query("SELECT attr_name, attr_value FROM order_attribute WHERE order_id = $1 AND attr_name LIKE 'LIVE_%'", [row.ofbiz_order_id])
        const attrMap = Object.fromEntries(attrs.rows.map((x) => [x.attr_name, x.attr_value]))
        const expectedKey = toOfbizChannelOrderId(order.id)
        check(
          "Medusa 订单→OFBiz OrderHeader/OrderAttribute 闭环",
          header.rows[0]?.external_id === expectedKey && attrMap.LIVE_SESSION_ID === "LIVE-SES-9001" && attrMap.LIVE_ROOM_ID === "LIVE-ROOM-9000" && attrMap.LIVE_ANCHOR_TYPE === "ROBOT",
          `header=${JSON.stringify(header.rows[0] ?? null)} attrs=${JSON.stringify(attrMap)}`
        )
      }
    } catch (e) {
      check("Medusa 完整结账 → 归因闭环", false, e.message)
    } finally {
      if (productId && origMeta !== null) {
        await jfetch(`${MEDUSA}/admin/products/${productId}`, { method: "POST", headers: mh, body: JSON.stringify({ metadata: origMeta }) }).catch(() => {})
      }
    }
  }

  await medusaDb.end().catch(() => {})
  await ofbizDb.end().catch(() => {})

  const failed = results.filter((r) => !r.ok)
  console.log(`\n===== 冒烟汇总: ${results.length - failed.length}/${results.length} PASS =====`)
  if (failed.length > 0) {
    console.log("FAILED:")
    for (const f of failed) console.log(` - ${f.name}: ${f.detail}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error("SMOKE CRASH", e)
  process.exit(1)
})
