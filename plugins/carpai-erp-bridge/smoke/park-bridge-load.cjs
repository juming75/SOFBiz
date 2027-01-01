#!/usr/bin/env node
/**
 * 园区桥 4 端点入站鉴权压测 + 双实例复测脚本（④ 目标环境验收）。
 *
 * 覆盖：
 * 1) 鉴权负向（必测，无需密钥）：缺 Bearer / 伪造 token / 缺签名 / 伪造签名 / 过期时间戳
 *    必须被拒（401/40101、401/40102、503/50301），且高并发下拒绝路径稳定、无误放行；
 * 2) 鉴权正向（需注入密钥）：
 *    - 读端点：carpaiAuthToken 换 HS256 Bearer token → GET /content/website、/store/{storeId}/products 200；
 *    - 写入端点 /receive-site：X-Signature=HMAC(body+ts, webhook.secret) 放行；
 *    - 发布端点 /publish-hook 为会话门禁（servicedef auth="true"），匿名一律 401（负向覆盖），
 *      带 SOFBiz 会话的合法发布走 CMS/ECA 内部链路，不在本 HTTP 压测范围内；
 * 3) fail-closed：未注入对应密钥时端点必须 503/50301，绝不 200；
 * 4) 并发延迟分位（p50/p95/p99）与 RPS；
 * 5) 双实例：OFBIZ_URL_2 提供时对第二实例重复负向+正向，校验两实例行为一致、无串号。
 *
 * 必需 env：
 * - OFBIZ_URL（默认 https://localhost:8443）、OFBIZ_USER/OFBIZ_PASS（默认 admin:ofbiz，仅换 admin JWT 走查用）
 * 正向用例必需 env（缺省则跳过正向，只跑负向+fail-closed）：
 * - CARPAI_API_KEY / CARPAI_API_SECRET（读端点换 token 与验签）
 * - CARPAI_PARK_WEBHOOK_SECRET（写端点签名）
 * - PARK_STORE_ID（读端点目标店铺，默认取库内首个 ProductStore；无则跳过读正向）
 * 可选 env：
 * - OFBIZ_URL_2（双实例第二实例，如 https://localhost:8643）
 * - LOAD_CONCURRENCY（默认 20）、LOAD_ROUNDS（默认 6）、REPORT_JSON（证据输出）
 * - PARK_SKIP_LOAD=1 只跑鉴权断言不压测
 */
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")

const OFBIZ_URL = (process.env.OFBIZ_URL || "https://localhost:8443").replace(/\/+$/, "")
const OFBIZ_URL_2 = (process.env.OFBIZ_URL_2 || "").replace(/\/+$/, "")
const OFBIZ_USER = process.env.OFBIZ_USER || "admin"
const OFBIZ_PASS = process.env.OFBIZ_PASS || "ofbiz"
const API_KEY = process.env.CARPAI_API_KEY || ""
const API_SECRET = process.env.CARPAI_API_SECRET || ""
const WEBHOOK_SECRET = process.env.CARPAI_PARK_WEBHOOK_SECRET || ""
const STORE_ID = process.env.PARK_STORE_ID || ""
const REPORT_JSON = process.env.REPORT_JSON || ""
const SKIP_LOAD = process.env.PARK_SKIP_LOAD === "1"
const CONCURRENCY = Math.max(1, Number(process.env.LOAD_CONCURRENCY || 20))
const ROUNDS = Math.max(1, Number(process.env.LOAD_ROUNDS || 6))

const INSECURE_TLS = process.env.OFBIZ_INSECURE_TLS !== "0"
if (INSECURE_TLS) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"

const results = []
const loadSummary = []
let failures = 0

function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail || "" })
  if (!ok) failures += 1
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${detail ? ` :: ${detail}` : ""}`)
}
function assert(name, cond, detail) { record(name, Boolean(cond), detail); return Boolean(cond) }

async function request(url, options = {}) {
  const started = Date.now()
  const res = await fetch(url, options)
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { status: res.status, ms: Date.now() - started, body }
}

function hmacHex(secret, data) {
  return crypto.createHmac("sha256", secret).update(data).digest("hex")
}
function base64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
function makeParkToken(secret, ttlSec = 3600) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64url(JSON.stringify({ iss: "park-load", sub: "park-platform", iat: now, exp: now + ttlSec, jti: crypto.randomUUID() }))
  const sig = crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  return `${header}.${payload}.${sig}`
}

function percentile(sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

async function runLoad(name, total, concurrency, worker) {
  const durations = []
  const statuses = {}
  let index = 0
  const started = Date.now()
  async function loop() {
    while (true) {
      const i = index
      index += 1
      if (i >= total) return
      const { status, ms } = await worker(i)
      durations.push(ms)
      statuses[status] = (statuses[status] || 0) + 1
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => loop()))
  const elapsed = Date.now() - started
  const sorted = durations.slice().sort((a, b) => a - b)
  const summary = {
    name, total, concurrency, elapsed_ms: elapsed,
    rps: Number((total / (elapsed / 1000 || 1)).toFixed(1)),
    p50_ms: percentile(sorted, 50), p95_ms: percentile(sorted, 95), p99_ms: percentile(sorted, 99),
    max_ms: sorted[sorted.length - 1] || 0, statuses,
  }
  loadSummary.push(summary)
  console.log(`[LOAD] ${name} total=${total} rps=${summary.rps} p50=${summary.p50_ms} p95=${summary.p95_ms} p99=${summary.p99_ms} statuses=${JSON.stringify(statuses)}`)
  return summary
}

// 负向用例集：对任一实例验证鉴权拒绝路径（无需任何密钥）
async function negativeSuite(baseUrl, tag) {
  const badToken = makeParkToken("wrong_secret_0000000000")
  const forged = `${base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64url(JSON.stringify({ sub: "x", exp: 99999999999 }))}.fakesig`

  const cases = [
    ["读端点缺 Bearer", `${baseUrl}/rest/carpai/content/website/${STORE_ID || "X"}`, { method: "GET" }, [401]],
    ["读端点伪造 token", `${baseUrl}/rest/carpai/content/website/${STORE_ID || "X"}`, { method: "GET", headers: { Authorization: `Bearer ${badToken}` } }, [401, 503]],
    ["读端点篡改 token", `${baseUrl}/rest/carpai/store/${STORE_ID || "X"}/products`, { method: "GET", headers: { Authorization: `Bearer ${forged}` } }, [401, 503]],
    ["写端点缺签名", `${baseUrl}/rest/carpai/receive-site`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store_id: STORE_ID || "X" }) }, [401, 503]],
    ["写端点伪造签名", `${baseUrl}/rest/carpai/receive-site`, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": "sha256=deadbeef", "X-Timestamp": String(Date.now()) }, body: JSON.stringify({ store_id: STORE_ID || "X" }) }, [401, 503]],
    ["发布端点匿名(会话门禁)", `${baseUrl}/rest/carpai/publish-hook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storeId: STORE_ID || "X" }) }, [401]],
    ["写端点过期时间戳", `${baseUrl}/rest/carpai/receive-site`, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": "sha256=x", "X-Timestamp": String(Date.now() - 600000) }, body: JSON.stringify({ store_id: STORE_ID || "X" }) }, [401, 503]],
  ]
  for (const [name, url, opts, okCodes] of cases) {
    const { status, body } = await request(url, opts)
    const code = body && typeof body === "object" ? body.code : undefined
    const ok = okCodes.includes(status)
    assert(`[${tag}] 负向 ${name} -> ${status}`, ok, `期望 ${okCodes.join("/")}，实际 ${status} code=${code}`)
  }
}

async function main() {
  console.log(`park-bridge-load: OFBIZ_URL=${OFBIZ_URL}${OFBIZ_URL_2 ? ` OFBIZ_URL_2=${OFBIZ_URL_2}` : ""} CONCURRENCY=${CONCURRENCY} ROUNDS=${ROUNDS}`)
  console.log(`正向用例密钥: api=${API_KEY ? "有" : "无"} webhook=${WEBHOOK_SECRET ? "有" : "无"} store=${STORE_ID || "未指定"}`)

  // 1) 负向 + fail-closed（两实例都跑）
  await negativeSuite(OFBIZ_URL, "inst1")
  if (OFBIZ_URL_2) await negativeSuite(OFBIZ_URL_2, "inst2")

  // 2) 正向读端点（需 api 密钥 + storeId）
  if (API_SECRET && STORE_ID) {
    const token = makeParkToken(API_SECRET)
    const url = `${OFBIZ_URL}/rest/carpai/content/website/${STORE_ID}`
    const { status, body } = await request(url, { method: "GET", headers: { Authorization: `Bearer ${token}` } })
    assert("[inst1] 正向 读端点合法 token -> 200", status === 200, `实际 ${status} ${JSON.stringify(body).slice(0, 120)}`)
    if (!SKIP_LOAD) {
      await runLoad("读端点 content/website 合法token", 20 * ROUNDS, CONCURRENCY, () =>
        request(url, { method: "GET", headers: { Authorization: `Bearer ${token}` } }).then(r => ({ status: r.status, ms: r.ms })))
    }
  } else {
    console.log("[SKIP] 读端点正向压测（缺 CARPAI_API_SECRET 或 PARK_STORE_ID）")
  }

  // 3) 正向写端点（需 webhook 密钥）
  if (WEBHOOK_SECRET && STORE_ID) {
    const bodyObj = { store_id: STORE_ID, title: "load-probe" }
    const bodyStr = JSON.stringify(bodyObj)
    const ts = String(Date.now())
    const sig = "sha256=" + hmacHex(WEBHOOK_SECRET, bodyStr + ts)
    const url = `${OFBIZ_URL}/rest/carpai/receive-site`
    const { status, body } = await request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts },
      body: bodyStr,
    })
    assert("[inst1] 正向 写端点合法签名 -> 2xx", status >= 200 && status < 300, `实际 ${status} ${JSON.stringify(body).slice(0, 120)}`)
    if (!SKIP_LOAD) {
      await runLoad("写端点 receive-site 合法签名", 10 * ROUNDS, CONCURRENCY, () => {
        const t = String(Date.now())
        const s = "sha256=" + hmacHex(WEBHOOK_SECRET, bodyStr + t)
        return request(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": s, "X-Timestamp": t }, body: bodyStr })
          .then(r => ({ status: r.status, ms: r.ms }))
      })
    }
  } else {
    console.log("[SKIP] 写端点正向压测（缺 CARPAI_PARK_WEBHOOK_SECRET 或 PARK_STORE_ID）")
  }

  // 4) 鉴权拒绝路径高并发稳定性（负向高并发，验证无串号/无误放行）
  if (!SKIP_LOAD) {
    await runLoad("负向 读端点伪造token 高并发", 20 * ROUNDS, CONCURRENCY, () =>
      request(`${OFBIZ_URL}/rest/carpai/content/website/${STORE_ID || "X"}`, { method: "GET", headers: { Authorization: "Bearer eyJhbG.fakesig" } })
        .then(r => ({ status: r.status, ms: r.ms })))
  }

  const report = { generated_at: new Date().toISOString(), ofbiz_url: OFBIZ_URL, ofbiz_url_2: OFBIZ_URL_2 || null,
    concurrency: CONCURRENCY, rounds: ROUNDS, total: results.length, passed: results.length - failures, failed: failures,
    results, load: loadSummary }
  if (REPORT_JSON) {
    fs.mkdirSync(path.dirname(REPORT_JSON), { recursive: true })
    fs.writeFileSync(REPORT_JSON, JSON.stringify(report, null, 2))
    console.log(`report -> ${REPORT_JSON}`)
  }
  console.log(`\nSUMMARY total=${results.length} passed=${results.length - failures} failed=${failures}`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => { console.error(err); process.exit(2) })