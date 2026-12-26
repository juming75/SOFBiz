/* eslint-disable */
/**
 * T10 真实 MCP 复跑 runner：对 self-hosted MCP Server（provider=mcp）执行 26 条问答用例。
 *
 * 前置：
 *   1. 启动自研 MCP：node plugins/carpai-erp-bridge/mcp/live-guide-mcp-server.cjs
 *   2. 指向该 MCP：OFBIZ_DATABASE_URL=... MCP_ENDPOINT=http://127.0.0.1:8790/mcp \
 *      node plugins/carpai-erp-bridge/smoke/setup-live-mcp-endpoint.cjs
 *
 * 环境变量（无内置凭据）：
 *   OFBIZ_REST_USER / OFBIZ_REST_PASSWORD   OFBiz REST 管理员凭据（必填）
 *   OFBIZ_REST_BASE                         默认 http://127.0.0.1:8089/rest/carpai
 *   SMOKE_LIVE_SESSION_ID                   默认 LIVE-SES-9001
 *   SMOKE_ALLOW_WRITES=1                    允许写入机器人消息（必填）
 *   LIVE_AGENT_CASES_FILE                   默认 medusa/apps/storefront/scripts/live-agent-cases.json
 *   EVIDENCE_FILE                           默认 .trae/specs/live-commerce-channel/evidence/t10-mcp-cases.json
 *   MCP_ENDPOINT                            写入证据（不参与调用，OFBiz 侧读取 robot 配置）
 *   OFBIZ_DATABASE_URL                      设置后清理本次产生的 ROBOT 消息
 */
const fs = require("fs")
const http = require("http")
const https = require("https")
const path = require("path")

const ROOT = path.resolve(__dirname, "..", "..", "..")
const OFBIZ = process.env.OFBIZ_REST_BASE || "http://127.0.0.1:8089/rest/carpai"
const OFBIZ_ORIGIN = new URL(OFBIZ).origin
const SESSION_ID = process.env.SMOKE_LIVE_SESSION_ID || "LIVE-SES-9001"
const CASES_FILE =
  process.env.LIVE_AGENT_CASES_FILE || path.join(ROOT, "medusa", "apps", "storefront", "scripts", "live-agent-cases.json")
const EVIDENCE_FILE =
  process.env.EVIDENCE_FILE || path.join(ROOT, ".trae", "specs", "live-commerce-channel", "evidence", "t10-mcp-cases.json")

if (!process.env.OFBIZ_REST_USER || !process.env.OFBIZ_REST_PASSWORD) {
  console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD")
  process.exit(2)
}
if (process.env.SMOKE_ALLOW_WRITES !== "1") {
  console.error("需要 SMOKE_ALLOW_WRITES=1 才允许写入机器人消息")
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

function percentile(values, p) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

function evaluate(spec, replyText, productId, aiProvider) {
  const problems = []
  for (const expected of spec.expectAll || []) {
    if (!replyText.includes(expected)) problems.push(`缺少必含片段: ${expected}`)
  }
  if (spec.expectAny && spec.expectAny.length) {
    if (!spec.expectAny.some((expected) => replyText.includes(expected))) {
      problems.push(`缺少任一命中片段: ${spec.expectAny.join("/")}`)
    }
  }
  for (const forbidden of spec.forbid || []) {
    if (replyText.includes(forbidden)) problems.push(`出现禁止片段: ${forbidden}`)
  }
  if (spec.expectProductId && spec.expectProductId !== productId) {
    problems.push(`productId 期望 ${spec.expectProductId} 实际 ${productId}`)
  }
  if (aiProvider !== "mcp") problems.push(`provider 期望 mcp 实际 ${aiProvider}`)
  return problems
}

async function main() {
  const casesDoc = JSON.parse(fs.readFileSync(CASES_FILE, "utf8"))
  const cases = casesDoc.cases || []
  if (cases.length !== 26) {
    console.error(`用例数量异常: ${cases.length}（期望 26）`)
    process.exit(1)
  }

  const basic = "Basic " + Buffer.from(`${process.env.OFBIZ_REST_USER}:${process.env.OFBIZ_REST_PASSWORD}`).toString("base64")
  const tok = await req(`${OFBIZ_ORIGIN}/rest/auth/carpai/token`, { method: "POST", headers: { Authorization: basic }, body: {} })
  const token = tok.body?.data?.access_token
  if (!token) {
    console.error(`获取 OFBiz token 失败: HTTP ${tok.status}`)
    process.exit(1)
  }
  const A = { Authorization: `Bearer ${token}` }

  // 库存类用例的期望值随直播配额销售实时变化，按当前 state 解析，避免夹具漂移；
  // 离线评测仍使用 live-agent-cases.json 的 mock 锚点（880/4140/465）。
  const stateRes = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/state`, { headers: A })
  const stateProducts = stateRes.body?.data?.products || []
  const liveRemaining = {}
  for (const product of stateProducts) {
    if (!product || !product.productId) continue
    const quota = Number(product.stockQuota)
    const sold = Number(product.stockSold ?? 0)
    if (Number.isFinite(quota)) liveRemaining[product.productId] = quota - (Number.isFinite(sold) ? sold : 0)
  }
  if (!Object.keys(liveRemaining).length) {
    console.error(`无法获取场次商品配额（HTTP ${stateRes.status}），库存类用例无法校准`)
    process.exit(1)
  }
  const resolveSpec = (spec) => {
    if (spec.category !== "stock" || !spec.expectProductId) return spec
    const remaining = liveRemaining[spec.expectProductId]
    if (remaining === undefined) return spec
    return { ...spec, expectAll: [String(remaining)] }
  }

  const results = []
  const createdMessageIds = []
  const latencies = []

  try {
    // 预检：provider=mcp 必须真实命中 MCP，不允许静默降级
    const probe = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/robot/reply`, {
      method: "POST",
      headers: A,
      body: { content: "你好呀小C", provider: "mcp" },
    })
    const probeData = probe.body?.data || {}
    if (probeData.replyMessageId) createdMessageIds.push(probeData.replyMessageId)
    if (probe.status !== 200 || probeData.provider !== "mcp" || probeData.fallback) {
      console.error(
        `MCP 预检失败：HTTP ${probe.status} provider=${probeData.provider} fallback=${probeData.fallback} ` +
          `reason=${probeData.fallbackReason || "-"}；请确认 MCP Server 已启动且 robot 配置 agent_endpoint 已指向它`
      )
      process.exit(1)
    }

    for (const rawSpec of cases) {
      const spec = resolveSpec(rawSpec)
      const started = Date.now()
      const res = await req(`${OFBIZ}/live/sessions/${encodeURIComponent(SESSION_ID)}/robot/reply`, {
        method: "POST",
        headers: A,
        body: { content: spec.question, provider: "mcp" },
      })
      const elapsed = Date.now() - started
      latencies.push(elapsed)
      const data = res.body?.data || {}
      if (data.replyMessageId) createdMessageIds.push(data.replyMessageId)
      const replyText = String(data.reply || "")
      const problems = evaluate(spec, replyText, data.productId || null, data.provider)
      results.push({
        caseId: spec.id,
        category: spec.category,
        question: spec.question,
        ok: res.status === 200 && problems.length === 0,
        httpStatus: res.status,
        provider: data.provider || null,
        fallback: Boolean(data.fallback),
        filtered: Boolean(data.filtered),
        latencyMs: Number(data.aiLatencyMs ?? elapsed),
        productId: data.productId || null,
        reply: replyText,
        problems,
      })
    }
  } finally {
    if (process.env.OFBIZ_DATABASE_URL && createdMessageIds.length) {
      const { Client } = require("pg")
      const client = new Client({ connectionString: process.env.OFBIZ_DATABASE_URL })
      await client.connect()
      try {
        await client.query("delete from carpai_live_message where live_message_id = ANY($1::varchar[])", [createdMessageIds])
      } finally {
        await client.end()
      }
    }
  }

  const passed = results.filter((row) => row.ok).length
  const aiLatencies = results.map((row) => row.latencyMs)
  const summary = {
    generatedAt: new Date().toISOString(),
    sessionId: SESSION_ID,
    mcpEndpoint: process.env.MCP_ENDPOINT || null,
    liveAnchors: liveRemaining,
    provider: "mcp",
    total: results.length,
    passed,
    failed: results.length - passed,
    latencyMs: {
      httpP50: percentile(latencies, 50),
      httpP95: percentile(latencies, 95),
      aiP50: percentile(aiLatencies, 50),
      aiP95: percentile(aiLatencies, 95),
    },
    cleanedUpMessages: process.env.OFBIZ_DATABASE_URL ? createdMessageIds.length : 0,
  }

  fs.mkdirSync(path.dirname(EVIDENCE_FILE), { recursive: true })
  fs.writeFileSync(EVIDENCE_FILE, `${JSON.stringify({ summary, results }, null, 2)}\n`, "utf8")

  for (const row of results) {
    console.log(
      `${row.ok ? "PASS" : "FAIL"} | ${row.caseId} ${row.category} | provider=${row.provider} latency=${row.latencyMs}ms` +
        (row.problems.length ? ` | ${row.problems.join("; ")}` : "")
    )
  }
  console.log(`\n=== T10 MCP 用例结果: ${passed}/${results.length} passed ===`)
  console.log(`证据: ${EVIDENCE_FILE}`)
  if (summary.failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
