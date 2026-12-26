/* eslint-disable */
/**
 * 直播配额并发原子性回归（P2-5 证据脚本）。
 * 创建临时直播场次（quota=1），选两个未归因订单并发归因同一商品，
 * 断言恰好 1 个成功、1 个 422/42213，且小黄车 stock_sold=1 / order_count=1；结束后清理临时数据与订单归因属性。
 *
 * 环境变量（无内置凭据）：
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD  必填
 *   OFBIZ_DATABASE_URL                     postgres://...（必填，用于选订单/校验/清理）
 *   SMOKE_ALLOW_WRITES=1                   必填
 *   SMOKE_OFBIZ_REST_BASE                  默认 http://127.0.0.1:8089/rest/carpai
 *   SMOKE_LIVE_ROOM_ID                     默认 LIVE-ROOM-9000
 *   SMOKE_LIVE_PRODUCT_ID                  默认 CTN-001
 */
const http = require("http")
const { Client } = require("pg")

const OFBIZ = process.env.SMOKE_OFBIZ_REST_BASE || "http://127.0.0.1:8089/rest/carpai"
const OFBIZ_ORIGIN = new URL(OFBIZ).origin
const ROOM_ID = process.env.SMOKE_LIVE_ROOM_ID || "LIVE-ROOM-9000"
const PRODUCT_ID = process.env.SMOKE_LIVE_PRODUCT_ID || "CTN-001"

if (!process.env.OFBIZ_REST_USER || !process.env.OFBIZ_REST_PASSWORD || !process.env.OFBIZ_DATABASE_URL) {
  console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD / OFBIZ_DATABASE_URL")
  process.exit(2)
}
if (process.env.SMOKE_ALLOW_WRITES !== "1") {
  console.error("需要 SMOKE_ALLOW_WRITES=1")
  process.exit(2)
}

function req(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const payload = body === undefined ? null : JSON.stringify(body)
    const h = { "Accept-Language": "zh-CN", ...headers }
    if (payload !== null) {
      h["Content-Type"] = "application/json"
      h["Content-Length"] = Buffer.byteLength(payload)
    }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      let raw = ""
      res.setEncoding("utf8")
      res.on("data", (c) => (raw += c))
      res.on("end", () => {
        let json = null
        try { json = JSON.parse(raw) } catch {}
        resolve({ status: res.statusCode, body: json })
      })
    })
    r.on("error", reject)
    if (payload !== null) r.write(payload)
    r.end()
  })
}

async function main() {
  const basic = "Basic " + Buffer.from(`${process.env.OFBIZ_REST_USER}:${process.env.OFBIZ_REST_PASSWORD}`).toString("base64")
  const tok = await req(`${OFBIZ_ORIGIN}/rest/auth/carpai/token`, { method: "POST", headers: { Authorization: basic }, body: {} })
  const token = tok.body?.data?.access_token
  if (!token) throw new Error("获取 OFBiz token 失败")
  const A = { Authorization: `Bearer ${token}` }
  const db = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
  await db.connect()
  let sid = null
  let orderIds = []
  try {
    const orders = await db.query(`select oi.order_id from order_item oi where oi.product_id is not null and oi.quantity is not null and not exists (select 1 from order_attribute oa where oa.order_id = oi.order_id and oa.attr_name = 'LIVE_SESSION_ID') group by oi.order_id order by oi.order_id desc limit 2`)
    orderIds = orders.rows.map((r) => r.order_id)
    if (orderIds.length < 2) throw new Error("未找到足够的未归因订单（至少 2 个）")

    const created = await req(`${OFBIZ}/live/sessions`, { method: "POST", headers: A, body: { liveRoomId: ROOM_ID } })
    sid = created.body?.data?.liveSessionId
    if (!sid) throw new Error("创建临时场次失败: " + JSON.stringify(created))
    const started = await req(`${OFBIZ}/live/sessions/${sid}/start`, { method: "POST", headers: A, body: {} })
    if (started.status !== 200) throw new Error("开播失败: " + JSON.stringify(started))
    const added = await req(`${OFBIZ}/live/sessions/${sid}/products`, { method: "POST", headers: A, body: { productId: PRODUCT_ID, livePrice: 3.0, stockQuota: 1 } })
    if (added.status !== 200 && added.status !== 201) throw new Error("挂车失败: " + JSON.stringify(added))

    const call = (orderId) => req(`${OFBIZ}/live/sessions/${sid}/attribution`, {
      method: "POST",
      headers: A,
      body: { orderId, anchorType: "ROBOT", items: [{ productId: PRODUCT_ID, quantity: 1, amount: 3.0 }] },
    })
    const results = await Promise.all(orderIds.map(call))
    const okCount = results.filter((r) => r.status === 200).length
    const quotaFail = results.filter((r) => r.status === 422 && r.body?.code === 42213).length
    const sold = await db.query(`select coalesce(stock_sold,0) as sold, coalesce(order_count,0) as cnt from carpai_live_product where live_session_id=$1 and product_id=$2`, [sid, PRODUCT_ID])
    const pass = okCount === 1 && quotaFail === 1 && Number(sold.rows[0]?.sold) === 1 && Number(sold.rows[0]?.cnt) === 1
    console.log(`${pass ? "PASS" : "FAIL"} | 并发配额原子性 | statuses=${results.map((r) => r.status).join(",")} codes=${results.map((r) => r.body?.code).join(",")} stock_sold=${sold.rows[0]?.sold} order_count=${sold.rows[0]?.cnt}`)
    process.exitCode = pass ? 0 : 1
  } finally {
    if (orderIds.length) {
      await db.query(`delete from order_attribute where order_id = any($1::text[]) and attr_name in ('LIVE_SESSION_ID','LIVE_ROOM_ID','LIVE_ANCHOR_TYPE')`, [orderIds]).catch(() => {})
    }
    if (sid) {
      await db.query(`delete from carpai_live_product where live_session_id=$1`, [sid]).catch(() => {})
      await db.query(`delete from carpai_live_message where live_session_id=$1`, [sid]).catch(() => {})
      await db.query(`delete from carpai_live_session where live_session_id=$1`, [sid]).catch(() => {})
    }
    await db.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
