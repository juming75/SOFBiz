/* eslint-disable */
/**
 * 直播 SSE 断线补拉走查回归（T31/T37 证据脚本，P2-11 归档）。
 * 校验：消息列表 total 字段 + SSE lastMessageId=0 补拉（listLiveMessages limit=500）能收到新消息且 catchUp=true。
 *
 * 环境变量（无内置凭据）：
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD   OFBiz REST 管理员凭据（必填）
 *   SMOKE_STOREFRONT_BASE                   storefront 基址（默认 http://127.0.0.1:8123）
 *   OFBIZ_REST_BASE                         OFBiz REST 基址（默认 http://127.0.0.1:8089/rest/carpai）
 *   SMOKE_ALLOW_WRITES=1                    允许写入测试弹幕（必填）
 *   OFBIZ_DATABASE_URL                      可选：设置后脚本自行清理测试弹幕（postgres://...）
 *   SMOKE_LIVE_SESSION_ID                   默认 LIVE-SES-9001
 */
const http = require("http")
const https = require("https")

const OFBIZ = process.env.OFBIZ_REST_BASE || "http://127.0.0.1:8089/rest/carpai"
const OFBIZ_ORIGIN = new URL(OFBIZ).origin
const STOREFRONT = process.env.SMOKE_STOREFRONT_BASE || "http://127.0.0.1:8123"
const SESSION_ID = process.env.SMOKE_LIVE_SESSION_ID || "LIVE-SES-9001"
const RUN = Date.now()
const CONTENT = `T31补拉-${RUN}`

if (!process.env.OFBIZ_REST_USER || !process.env.OFBIZ_REST_PASSWORD) {
  console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
  process.exit(2)
}
if (process.env.SMOKE_ALLOW_WRITES !== "1") {
  console.error("需要 SMOKE_ALLOW_WRITES=1 才允许写入测试弹幕")
  process.exit(2)
}

function req(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === "https:" ? https : http
    const payload = body === undefined ? null : JSON.stringify(body)
    const h = { "Accept-Language": "zh-CN", ...headers }
    if (payload !== null) {
      h["Content-Type"] = "application/json"
      h["Content-Length"] = Buffer.byteLength(payload)
    }
    const r = lib.request(
      { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h },
      (res) => {
        let raw = ""
        res.setEncoding("utf8")
        res.on("data", (c) => (raw += c))
        res.on("end", () => {
          let json = null
          try { json = JSON.parse(raw) } catch {}
          resolve({ status: res.statusCode, body: json })
        })
      }
    )
    r.on("error", reject)
    if (payload !== null) r.write(payload)
    r.end()
  })
}

let passed = 0
let failed = 0
function assert(name, ok, detail) {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? "PASS" : "FAIL"} | ${name} | ${detail}`)
}

async function main() {
  const basic = "Basic " + Buffer.from(`${process.env.OFBIZ_REST_USER}:${process.env.OFBIZ_REST_PASSWORD}`).toString("base64")
  const tok = await req(`${OFBIZ_ORIGIN}/rest/auth/carpai/token`, {
    method: "POST",
    headers: { Authorization: basic },
    body: {},
  })
  const token = tok.body?.data?.access_token
  if (!token) {
    console.error(`获取 OFBiz token 失败: HTTP ${tok.status}`)
    process.exit(1)
  }
  const A = { Authorization: `Bearer ${token}` }

  const post = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/messages`, {
    method: "POST",
    headers: A,
    body: { roleTypeId: "VIEWER", msgType: "TEXT", content: CONTENT, guestToken: `t31-guest-${RUN}` },
  })
  const msgId = post.body?.data?.liveMessageId
  assert("发送测试弹幕", (post.status === 200 || post.status === 201) && Boolean(msgId), `HTTP ${post.status} msgId=${msgId}`)

  const list = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/messages?limit=1`, { headers: A })
  const ld = list.body?.data || {}
  assert(
    "消息列表返回 total 字段",
    typeof ld.total === "number" && ld.total >= 1 && Array.isArray(ld.items) && ld.items.length <= 1,
    `total=${ld.total} returned=${ld.items?.length} count=${ld.count}`
  )

  const found = await new Promise((resolve) => {
    let buf = ""
    let done = false
    const finish = (v) => {
      if (!done) {
        done = true
        resolve(v)
        reqRef.destroy()
      }
    }
    const reqRef = http.get(
      `${STOREFRONT}/api/live/sessions/${encodeURIComponent(SESSION_ID)}/stream?lastMessageId=0`,
      (res) => {
        if (res.statusCode !== 200) {
          finish({ ok: false, reason: `HTTP ${res.statusCode}` })
          return
        }
        res.setEncoding("utf8")
        res.on("data", (chunk) => {
          buf += chunk
          if (buf.includes(CONTENT) && buf.includes('"catchUp":true')) finish({ ok: true })
        })
      }
    )
    reqRef.on("error", (e) => finish({ ok: false, reason: e.message }))
    setTimeout(() => finish({ ok: false, reason: "timeout" }), 10000)
  })
  assert(
    "SSE 补拉（limit=500 独立拉取，含测试消息 catchUp=true）",
    found.ok,
    found.ok ? "received" : found.reason
  )

  if (msgId) {
    if (process.env.OFBIZ_DATABASE_URL) {
      const { Client } = require("pg")
      const client = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
      await client.connect()
      try {
        await client.query("delete from carpai_live_message where live_message_id = $1", [msgId])
      } finally {
        await client.end()
      }
    } else {
      console.log(`清理提示：delete from carpai_live_message where live_message_id = '${msgId}';`)
    }
  }

  console.log(`===== SSE 补拉走查汇总: ${passed}/${passed + failed} PASS =====`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
