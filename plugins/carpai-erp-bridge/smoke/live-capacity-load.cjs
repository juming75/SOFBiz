#!/usr/bin/env node
/**
 * 直播容量基线压测（可观测性 P3 / 容量 P4 / O-1 关闭工具）。
 *
 * 目的：把散落在 .trae/specs/live-commerce-channel/security-load-report.md §3 的手工压测
 * 收敛为可重放脚本，在**目标规格独立环境**跑一遍即可关闭 O-1（NFR-3 复测）。同时顺带验证：
 *   - P1 性能纪律：/cues、/products、/messages、/rooms 的分页上限（limit/offset/total）与 SQL 级封顶；
 *   - P3 可观测：OFBiz /rest/carpai/health/instance、Medusa /health-check 实例探针返回 200 且结构正确。
 *
 * 读为主、少量写：容量段打 /state（NFR-3 目标）、/messages、/cues 读接口；
 *   写段打 /validate（加购校验）与 POST /messages（弹幕），并发数默认较低，会向测试库写弹幕。
 *
 * 必需 env（禁止指向生产，脚本不提供内置凭据）：
 *   - OFBIZ_REST_USER / OFBIZ_REST_PASSWORD：换取 OFBiz REST JWT
 *   - SMOKE_ALLOW_WRITES=1：写段（弹幕/校验）开关；不设置则只跑只读段（健康+分页+读压测）
 * 可选 env：
 *   - SMOKE_OFBIZ_BASE（默认 http://127.0.0.1:8089）、SMOKE_MEDUSA_BASE（默认 http://127.0.0.1:9000）
 *   - LIVE_SESSION_ID（默认 LIVE-SES-9001）：需已种子的直播场次（含 cues/products/messages）
 *   - CONCURRENCY（默认 100）、ROUNDS（默认 3）：读压测并发与轮次
 *   - WRITE_CONCURRENCY（默认 20）：/validate 并发；DANMAKU_CONCURRENCY（默认 60）：弹幕并发
 *   - STATE_P95_MS（默认 500，NFR-3）、STATE_P99_MS（默认 800）、READ_P95_MS（默认 800）：SLO 阈值
 *   - CAPACITY_STRICT=1：SLO 未达时退出码 1（CI 门禁）；默认 report-only（共享 dev 机噪声下仍出报告）
 *   - CAPACITY_SKIP_LOAD=1：跳过压测，只跑健康+分页冒烟
 *   - REPORT_JSON：证据输出路径
 *
 * 运行示例（目标规格独立环境，O-1 关闭）：
 *   $env:OFBIZ_REST_USER="admin"; $env:OFBIZ_REST_PASSWORD="ofbiz"; $env:SMOKE_ALLOW_WRITES="1"
 *   $env:CAPACITY_STRICT="1"; $env:REPORT_JSON="runtime/tmp/capacity-report.json"
 *   node plugins/carpai-erp-bridge/smoke/live-capacity-load.cjs
 */
const fs = require("fs")
const path = require("path")

const OFBIZ_BASE = (process.env.SMOKE_OFBIZ_BASE || "http://127.0.0.1:8089").replace(/\/+$/, "")
const OFBIZ_REST = `${OFBIZ_BASE}/rest`
const MEDUSA_BASE = (process.env.SMOKE_MEDUSA_BASE || "http://127.0.0.1:9000").replace(/\/+$/, "")
const OFBIZ_USER = process.env.OFBIZ_REST_USER || ""
const OFBIZ_PASS = process.env.OFBIZ_REST_PASSWORD || ""
const SESSION_ID = process.env.LIVE_SESSION_ID || "LIVE-SES-9001"
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const STRICT = process.env.CAPACITY_STRICT === "1"
const SKIP_LOAD = process.env.CAPACITY_SKIP_LOAD === "1"
const REPORT_JSON = process.env.REPORT_JSON || ""

const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY || 100))
const ROUNDS = Math.max(1, Number(process.env.ROUNDS || 3))
const WRITE_CONCURRENCY = Math.max(1, Number(process.env.WRITE_CONCURRENCY || 20))
const DANMAKU_CONCURRENCY = Math.max(1, Number(process.env.DANMAKU_CONCURRENCY || 60))
const STATE_P95_MS = Number(process.env.STATE_P95_MS || 500)
const STATE_P99_MS = Number(process.env.STATE_P99_MS || 800)
const READ_P95_MS = Number(process.env.READ_P95_MS || 800)

const results = []
const loadSummary = []
let failures = 0

function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail || "" })
  if (!ok) failures += 1
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${detail ? ` :: ${detail}` : ""}`)
}

function assert(name, condition, detail) {
  const ok = Boolean(condition)
  record(name, ok, detail)
  return ok
}

async function request(url, options = {}) {
  const started = Date.now()
  const res = await fetch(url, options)
  const text = await res.text()
  let body = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  return { status: res.status, body, headers: res.headers, ms: Date.now() - started }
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
    for (;;) {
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
  const okCount = Object.entries(statuses)
    .filter(([code]) => Number(code) < 400)
    .reduce((sum, [, n]) => sum + n, 0)
  const summary = {
    name,
    total,
    concurrency,
    elapsed_ms: elapsed,
    rps: Number((total / (elapsed / 1000 || 1)).toFixed(1)),
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    p99_ms: percentile(sorted, 99),
    max_ms: sorted[sorted.length - 1] || 0,
    success: okCount,
    statuses,
  }
  loadSummary.push(summary)
  console.log(
    `[LOAD] ${name} total=${total} c=${concurrency} rps=${summary.rps} p50=${summary.p50_ms} p95=${summary.p95_ms} p99=${summary.p99_ms} max=${summary.max_ms} ok=${okCount}/${total} statuses=${JSON.stringify(statuses)}`
  )
  return summary
}

async function getOfbizToken() {
  const basic = "Basic " + Buffer.from(`${OFBIZ_USER}:${OFBIZ_PASS}`).toString("base64")
  const r = await request(`${OFBIZ_REST}/auth/carpai/token`, {
    method: "POST",
    headers: { Authorization: basic, "Content-Type": "application/json", "Accept-Language": "zh-CN" },
  })
  const token = r.body?.access_token ?? r.body?.data?.access_token ?? r.body?.token ?? null
  if (!token) throw new Error(`OFBiz JWT 签发失败：HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`)
  return token
}

// ── 1. P3 实例健康探针 ─────────────────────────────────────────────
async function probeHealth() {
  const ofbizH = await request(`${OFBIZ_REST}/carpai/health/instance`)
  assert(
    "P3-OFBiz 实例探针 /health/instance 返回 200",
    ofbizH.status === 200,
    `HTTP ${ofbizH.status}`
  )
  assert(
    "P3-OFBiz 探针 DB 可达（db=UP/DEGRADED 且 status=UP）",
    ofbizH.body?.data?.status === "UP" && ofbizH.body?.data?.db !== "DOWN",
    JSON.stringify(ofbizH.body?.data || {}).slice(0, 200)
  )

  if (MEDUSA_BASE) {
    const medusaH = await request(`${MEDUSA_BASE}/health-check`)
    assert("P3-Medusa readiness /health-check 返回 200", medusaH.status === 200, `HTTP ${medusaH.status}`)
    assert(
      "P3-Medusa readiness DB 就绪（db=UP）",
      medusaH.body?.db === "UP",
      JSON.stringify(medusaH.body || {}).slice(0, 200)
    )
    assert(
      "P3-Medusa readiness Redis 就绪或未配置（非 DOWN）",
      medusaH.body?.redis === "UP" || medusaH.body?.redis === "NOT_CONFIGURED",
      `redis=${medusaH.body?.redis} :: ${medusaH.body?.details?.redis}`
    )
  } else {
    record("P3-Medusa readiness", false, "未设置 SMOKE_MEDUSA_BASE，跳过")
  }
}

// ── 2. P1 分页上限冒烟 ─────────────────────────────────────────────
function verifyPaged(name, data) {
  // CarpAI 契约信封 {statusCode, data:{items,total,count}, ...}：分页字段在 data 层
  const payload = data?.data && typeof data.data === "object" ? data.data : data
  const items = Array.isArray(payload?.items) ? payload.items : null
  assert(`${name} 返回 items 数组`, Array.isArray(items), `type=${typeof payload?.items}`)
  assert(`${name} 返回 total 字段`, typeof payload?.total === "number", `total=${payload?.total}`)
  return items
}

async function capSmoke(auth) {
  const limit = 2
  // /cues（P1 新加分页）
  const cues = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/cues?limit=${limit}`, { headers: auth })
  assert(`P1-/cues?limit=${limit} 返回 200`, cues.status === 200, `HTTP ${cues.status}`)
  const cueItems = verifyPaged("P1-/cues", cues.body)
  assert(`P1-/cues 页大小受 limit 约束（≤${limit}）`, cueItems && cueItems.length <= limit, `len=${cueItems?.length}`)
  if (cues.body?.total > limit) {
    const page2 = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/cues?limit=${limit}&offset=${limit}`, { headers: auth })
    assert(
      "P1-/cues offset 翻页返回后续行",
      page2.status === 200 && Array.isArray(page2.body?.items) && page2.body.items.length >= 1,
      `page2 len=${page2.body?.items?.length}`
    )
  }

  // /products（P1 新加分页）
  const products = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/products?limit=${limit}`, { headers: auth })
  assert(`P1-/products?limit=${limit} 返回 200`, products.status === 200, `HTTP ${products.status}`)
  const prodItems = verifyPaged("P1-/products", products.body)
  assert(`P1-/products 页大小受 limit 约束（≤${limit}）`, prodItems && prodItems.length <= limit, `len=${prodItems?.length}`)

  // /messages（既有分页，回归）
  const messages = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/messages?limit=${limit}`, { headers: auth })
  assert(`P1-/messages?limit=${limit} 返回 200`, messages.status === 200, `HTTP ${messages.status}`)
  const msgItems = verifyPaged("P1-/messages", messages.body)
  assert(`P1-/messages 页大小受 limit 约束（≤${limit}）`, msgItems && msgItems.length <= limit, `len=${msgItems?.length}`)

  // /rooms（P1 新加分页）
  const rooms = await request(`${OFBIZ_REST}/carpai/live/rooms?limit=${limit}`, { headers: auth })
  assert(`P1-/rooms?limit=${limit} 返回 200`, rooms.status === 200, `HTTP ${rooms.status}`)
  const roomItems = verifyPaged("P1-/rooms", rooms.body)
  assert(`P1-/rooms 页大小受 limit 约束（≤${limit}）`, roomItems && roomItems.length <= limit, `len=${roomItems?.length}`)

  // /state 首屏聚合（P1 cues/products 封顶后仍应 200 且结构完整）
  const state = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/state`, { headers: auth })
  assert("P1-/state 返回 200（封顶后结构完整）", state.status === 200, `HTTP ${state.status}`)
  assert(
    "P1-/state 携带 cues+products+messages",
    Array.isArray(state.body?.data?.cues) && Array.isArray(state.body?.data?.products) && Array.isArray(state.body?.data?.messages),
    `cues=${state.body?.data?.cues?.length} products=${state.body?.data?.products?.length} messages=${state.body?.data?.messages?.length}`
  )
}

// ── 3. P4 容量基线（NFR-3）─────────────────────────────────────────
async function capacityLoad(auth) {
  const stateTotal = CONCURRENCY * ROUNDS
  const state = await runLoad(`GET /live/sessions/${SESSION_ID}/state（NFR-3 目标）`, stateTotal, CONCURRENCY, async () => {
    const res = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/state`, { headers: auth })
    return { status: res.status, ms: res.ms }
  })
  assert("容量-/state 成功率 100%", state.success === stateTotal, JSON.stringify(state.statuses))
  // SLO 判定（NFR-3：state P95 < 500ms）
  const stateP95Ok = state.p95_ms <= STATE_P95_MS
  record(
    `SLO-/state p95 ≤ ${STATE_P95_MS}ms（NFR-3）`,
    stateP95Ok,
    `p95=${state.p95_ms}ms p99=${state.p99_ms}ms max=${state.max_ms}ms`
  )
  const stateP99Ok = state.p99_ms <= STATE_P99_MS
  record(`SLO-/state p99 ≤ ${STATE_P99_MS}ms`, stateP99Ok, `p99=${state.p99_ms}ms`)

  const readTotal = CONCURRENCY * ROUNDS
  const messages = await runLoad(`GET /live/sessions/${SESSION_ID}/messages?limit=50`, readTotal, CONCURRENCY, async () => {
    const res = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/messages?limit=50`, { headers: auth })
    return { status: res.status, ms: res.ms }
  })
  assert("容量-/messages 成功率 100%", messages.success === readTotal, JSON.stringify(messages.statuses))
  record(`SLO-/messages p95 ≤ ${READ_P95_MS}ms`, messages.p95_ms <= READ_P95_MS, `p95=${messages.p95_ms}ms p99=${messages.p99_ms}ms`)

  const cues = await runLoad(`GET /live/sessions/${SESSION_ID}/cues`, readTotal, CONCURRENCY, async () => {
    const res = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/cues`, { headers: auth })
    return { status: res.status, ms: res.ms }
  })
  assert("容量-/cues 成功率 100%", cues.success === readTotal, JSON.stringify(cues.statuses))
  record(`SLO-/cues p95 ≤ ${READ_P95_MS}ms`, cues.p95_ms <= READ_P95_MS, `p95=${cues.p95_ms}ms p99=${cues.p99_ms}ms`)

  if (ALLOW_WRITES) {
    const validateTotal = WRITE_CONCURRENCY * 3
    const validate = await runLoad(`POST /live/sessions/${SESSION_ID}/validate（加购校验）`, validateTotal, WRITE_CONCURRENCY, async (i) => {
      const res = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/validate`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ productLiveId: `LOAD-VALIDATE-${i % 5}`, quantity: 1 }),
      })
      // validate 对无购物车/无商品返回 4xx 属预期业务拒绝；只关心不 5xx（服务可用）
      return { status: res.status, ms: res.ms }
    })
    const no5xx = Object.entries(validate.statuses).every(([code]) => Number(code) < 500)
    assert("容量-/validate 无 5xx（服务可用，业务拒绝允许 4xx）", no5xx, JSON.stringify(validate.statuses))

    const danmakuTotal = DANMAKU_CONCURRENCY
    const guest = `cap-load-${Date.now().toString(36)}`
    const danmaku = await runLoad(`POST /live/sessions/${SESSION_ID}/messages（弹幕 ${DANMAKU_CONCURRENCY} 观众）`, danmakuTotal, DANMAKU_CONCURRENCY, async (i) => {
      const res = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/messages`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ content: `容量压测弹幕 #${i} ${guest}`, guestToken: `${guest}-${i % 60}` }),
      })
      return { status: res.status, ms: res.ms }
    })
    // 弹幕允许被限流（429）；201 为成功，不允许 5xx
    const danmakuOk = danmaku.success >= Math.floor(danmakuTotal * 0.8)
    assert("容量-弹幕 ≥80% 成功（201；限流 429 允许）", danmakuOk, JSON.stringify(danmaku.statuses))
  } else {
    record("容量-写段", false, "SMOKE_ALLOW_WRITES!=1，跳过 /validate 与弹幕写段")
  }
}

async function main() {
  if (!OFBIZ_USER || !OFBIZ_PASS) {
    console.error("缺少 OFBIZ_REST_USER / OFBIZ_REST_PASSWORD（脚本不提供内置凭据，禁止指向生产）")
    process.exit(2)
  }

  console.log(`\n=== 直播容量基线压测 session=${SESSION_ID} c=${CONCURRENCY} rounds=${ROUNDS} strict=${STRICT} ===\n`)

  // 1. P3 健康探针（无需 JWT，先跑）
  await probeHealth()

  // 2. OFBiz JWT
  let auth
  try {
    const token = await getOfbizToken()
    auth = { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" }
    record("OFBiz JWT 签发", true, `token_len=${token.length}`)
  } catch (e) {
    record("OFBiz JWT 签发", false, e.message)
    finish()
    return
  }

  // 3. P1 分页上限冒烟（需可访问场次）
  const probe = await request(`${OFBIZ_REST}/carpai/live/sessions/${SESSION_ID}/state`, { headers: auth })
  if (probe.status === 404) {
    record("场次可达性", false, `场次 ${SESSION_ID} 不存在（404），跳过分页+容量段；先种子直播场次（见 runbook §5）`)
  } else {
    record("场次可达性", probe.status === 200, `state HTTP ${probe.status}`)
    if (probe.status === 200) {
      await capSmoke(auth)
      if (!SKIP_LOAD) await capacityLoad(auth)
      else record("容量段", false, "CAPACITY_SKIP_LOAD=1，跳过压测")
    }
  }

  finish()

  function finish() {
    if (REPORT_JSON) {
      fs.mkdirSync(path.dirname(REPORT_JSON), { recursive: true })
      fs.writeFileSync(
        REPORT_JSON,
        JSON.stringify(
          {
            generated_at: new Date().toISOString(),
            ofbiz_base: OFBIZ_BASE,
            medusa_base: MEDUSA_BASE || null,
            session_id: SESSION_ID,
            concurrency: CONCURRENCY,
            rounds: ROUNDS,
            slo: { state_p95_ms: STATE_P95_MS, state_p99_ms: STATE_P99_MS, read_p95_ms: READ_P95_MS },
            strict: STRICT,
            total_checks: results.length,
            failures,
            load: loadSummary,
            results,
          },
          null,
          2
        )
      )
      console.log(`[REPORT] ${REPORT_JSON}`)
    }
    console.log(`\nSUMMARY total=${results.length} pass=${results.length - failures} fail=${failures} strict=${STRICT}`)
    // report-only 默认不因业务断言失败退出；STRICT 模式下失败即退出码 1（CI 门禁）
    process.exitCode = STRICT && failures ? 1 : 0
  }
}

main().catch((error) => {
  console.error("[fatal]", error)
  process.exit(1)
})
