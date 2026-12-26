/* eslint-disable */
/**
 * 直播合规整改回归（R-04 / R-05 / R-07）。
 * 校验：AI 隐式标识落库与返回、弹幕个人敏感信息掩码、回放元数据回写、流健康监控、回放页与未成年人提示。
 *
 * 环境变量（无内置凭据）：
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD   OFBiz REST 管理员凭据（必填）
 *   OFBIZ_REST_BASE                         OFBiz REST 基址（默认 http://127.0.0.1:8089/rest/carpai）
 *   SMOKE_STOREFRONT_BASE                   storefront 基址（默认 http://127.0.0.1:8123）
 *   SMOKE_ALLOW_WRITES=1                    允许创建临时场次/消息（必填）
 *   OFBIZ_DATABASE_URL                      设置后清理临时场次与测试消息（postgres://...）
 *   SMOKE_LIVE_SESSION_ID                   默认 LIVE-SES-9001
 */
const http = require("http")
const https = require("https")

const OFBIZ = process.env.OFBIZ_REST_BASE || "http://127.0.0.1:8089/rest/carpai"
const OFBIZ_ORIGIN = new URL(OFBIZ).origin
const STOREFRONT = process.env.SMOKE_STOREFRONT_BASE || "http://127.0.0.1:8123"
const SESSION_ID = process.env.SMOKE_LIVE_SESSION_ID || "LIVE-SES-9001"
const ROOM_ID = process.env.SMOKE_LIVE_ROOM_ID || "LIVE-ROOM-9000"
const RUN = Date.now()

if (!process.env.OFBIZ_REST_USER || !process.env.OFBIZ_REST_PASSWORD) {
  console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
  process.exit(2)
}
if (process.env.SMOKE_ALLOW_WRITES !== "1") {
  console.error("需要 SMOKE_ALLOW_WRITES=1 才允许写入临时场次/测试消息")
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
          resolve({ status: res.statusCode, body: json, raw })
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
  const createdMessageIds = []
  let tempSessionId = null

  try {
    // ── R-04：AI 隐式标识 ──
    const reply = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/robot/reply`, {
      method: "POST",
      headers: A,
      body: { content: "CTN-001 多少钱", provider: "local" },
    })
    const replyId = reply.body?.data?.replyMessageId
    if (replyId) createdMessageIds.push(replyId)
    assert("R-04 机器人应答成功", reply.status === 200 && Boolean(replyId), `HTTP ${reply.status} replyId=${replyId}`)

    const listReply = await req(
      `${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/messages?liveMessageId=${encodeURIComponent(replyId || "")}&auditStatusId=ALL&limit=1`,
      { headers: A }
    )
    const aiMsg = listReply.body?.data?.items?.[0] || {}
    assert(
      "R-04 消息落库含 AI 隐式标识",
      aiMsg.aiGeneratedFlag === "Y" && aiMsg.aiProvider === "local" && Boolean(aiMsg.aiModel) && Number(aiMsg.aiLatencyMs) >= 0,
      `aiGeneratedFlag=${aiMsg.aiGeneratedFlag} aiProvider=${aiMsg.aiProvider} aiModel=${aiMsg.aiModel} aiLatencyMs=${aiMsg.aiLatencyMs}`
    )

    // ── R-07：个人敏感信息掩码 ──
    const rawContent = `R07 联系 13812345678 身份证 110101199001011234（${RUN}）`
    const posted = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/messages`, {
      method: "POST",
      headers: A,
      body: { roleTypeId: "VIEWER", msgType: "TEXT", content: rawContent, guestToken: `r07-guest-${RUN}` },
    })
    const postedId = posted.body?.data?.liveMessageId
    if (postedId) createdMessageIds.push(postedId)
    const maskedContent = posted.body?.data?.content || ""
    assert(
      "R-07 手机号/身份证掩码",
      posted.status === 201 &&
        maskedContent.includes("138****5678") &&
        maskedContent.includes("1101**********1234") &&
        !maskedContent.includes("13812345678") &&
        !maskedContent.includes("110101199001011234"),
      `HTTP ${posted.status} content=${maskedContent}`
    )

    // ── R-05：回放元数据回写与流健康 ──
    const created = await req(`${OFBIZ}/live/sessions`, {
      method: "POST",
      headers: A,
      body: { liveRoomId: ROOM_ID },
    })
    tempSessionId = created.body?.data?.liveSessionId || null
    assert("R-05 创建临时场次", created.status === 201 && Boolean(tempSessionId), `HTTP ${created.status} sessionId=${tempSessionId}`)

    const notEnded = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/replay`, {
      method: "POST",
      headers: A,
      body: { recordingUrl: "https://cdn.example.com/replay/not-ended.mp4" },
    })
    assert(
      "R-05 未结束场次禁止回写回放",
      notEnded.status === 400 && notEnded.body?.code === 40002,
      `HTTP ${notEnded.status} code=${notEnded.body?.code}`
    )

    const ended = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/end`, {
      method: "POST",
      headers: A,
      body: {},
    })
    assert("R-05 关播临时场次", ended.status === 200 && ended.body?.data?.statusId === "LS_ENDED", `HTTP ${ended.status}`)

    const badUrl = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/replay`, {
      method: "POST",
      headers: A,
      body: { recordingUrl: "javascript:alert(1)" },
    })
    assert(
      "R-05 非法 recordingUrl 拒绝",
      badUrl.status === 400 && badUrl.body?.code === 40002,
      `HTTP ${badUrl.status} code=${badUrl.body?.code}`
    )

    const hash = "a".repeat(64)
    const replay = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/replay`, {
      method: "POST",
      headers: A,
      body: {
        recordingUrl: "https://cdn.example.com/replay/r05-smoke.mp4",
        replayContentId: "CONTENT-R05-SMOKE",
        recordingHash: hash,
      },
    })
    const replayData = replay.body?.data || {}
    assert(
      "R-05 回放元数据回写成功",
      replay.status === 200 &&
        replayData.recordingUrl === "https://cdn.example.com/replay/r05-smoke.mp4" &&
        replayData.replayContentId === "CONTENT-R05-SMOKE" &&
        replayData.recordingStatusId === "REC_READY" &&
        replayData.recordingHash === hash,
      `HTTP ${replay.status} status=${replayData.recordingStatusId} hash=${replayData.recordingHash ? "present" : "missing"}`
    )

    const health = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/stream-health`, { headers: A })
    const hd = health.body?.data || {}
    assert(
      "R-05 流健康监控（已结束且有回放为 HEALTH_OK）",
      health.status === 200 &&
        hd.healthStatusId === "HEALTH_OK" &&
        hd.recordingUrlPresent === true &&
        hd.replayContentIdPresent === true &&
        Array.isArray(hd.degradedFlags) &&
        hd.degradedFlags.length === 0,
      `HTTP ${health.status} health=${hd.healthStatusId} flags=${JSON.stringify(hd.degradedFlags)}`
    )

    const anonHealth = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(tempSessionId)}/stream-health`, {})
    assert("R-05 流健康监控需登录", anonHealth.status === 401, `HTTP ${anonHealth.status}`)

    // ── 前台：未成年人提示 + 回放页 ──
    const roomHtml = await req(`${STOREFRONT}/live/${encodeURIComponent(SESSION_ID)}`, {})
    assert(
      "R-07 直播间展示未成年人保护提示",
      roomHtml.status === 200 && roomHtml.raw.includes("未成年人请在监护人陪同下观看"),
      `HTTP ${roomHtml.status}`
    )
    const replayHtml = await req(`${STOREFRONT}/live/${encodeURIComponent(SESSION_ID)}/replay`, {})
    assert(
      "R-05 回放页可访问且含合规提示",
      replayHtml.status === 200 &&
        replayHtml.raw.includes("直播回放") &&
        replayHtml.raw.includes("留存不少于 3 年") &&
        (replayHtml.raw.includes("data-live-replay-video") || replayHtml.raw.includes("data-live-replay-empty")),
      `HTTP ${replayHtml.status}`
    )
  } finally {
    if (process.env.OFBIZ_DATABASE_URL) {
      const { Client } = require("pg")
      const client = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
      await client.connect()
      try {
        if (createdMessageIds.length) {
          await client.query("delete from carpai_live_message where live_message_id = ANY($1::varchar[])", [createdMessageIds])
        }
        if (tempSessionId) {
          await client.query("delete from carpai_live_session where live_session_id = $1", [tempSessionId])
        }
      } finally {
        await client.end()
      }
    }
  }

  console.log(`\n=== 合规回归结果: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
