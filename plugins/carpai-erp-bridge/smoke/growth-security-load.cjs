#!/usr/bin/env node
/**
 * growth 增长域安全专项 + 压测（上线门禁）。
 *
 * 覆盖：
 * 1) 越权：Admin 增长接口匿名/伪造 Bearer/仅 publishable key 访问必须 401/403；Store 侧不存在 admin 路由；
 * 2) 限流（Redis 滑动窗口）：RFQ 10/min、events 60/min、assistant 20/min 超限返回 429/42902 + Retry-After，
 *    不同 IP/visitor 桶隔离；如提供 REDIS_URL，额外校验 `growth:rl:*` key 已落 Redis、key 不含原始 IP/visitorId、TTL>0；
 * 3) PII：RFQ 列表手机号/邮箱/自由文本脱敏、详情完整（管理员边界）；助手与埋点落库/返回不含明文手机号/邮箱/身份证；
 * 4) 压测：Store 读接口与 Storefront 页面（sitemap/robots/guides）并发延迟分位；RFQ/助手写接口并发吞吐（每请求独立 IP/visitor）。
 *
 * 必需 env：
 * - MEDUSA_PUBLISHABLE_KEY
 * - MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD
 * - SMOKE_ALLOW_WRITES=1（写测试与清理）
 * 可选 env：
 * - MEDUSA_URL（默认 http://127.0.0.1:9000）、STOREFRONT_URL（默认 http://127.0.0.1:8123）
 * - MEDUSA_DATABASE_URL（PII 落库核验与清理，需要 NODE_PATH 指向 medusa/node_modules）
 * - REDIS_URL（Redis key 核验，需要 NODE_PATH 指向 medusa/node_modules）
 * - REPORT_JSON（证据输出路径）、LOAD_CONCURRENCY（默认 20）、LOAD_ROUNDS（默认 8）
 * - GROWTH_SKIP_LOAD=1 跳过压测
 */
const fs = require("fs")
const path = require("path")

const MEDUSA_URL = (process.env.MEDUSA_URL || "http://127.0.0.1:9000").replace(/\/+$/, "")
const STOREFRONT_URL = (process.env.STOREFRONT_URL || "http://127.0.0.1:8123").replace(/\/+$/, "")
const PUBLISHABLE_KEY = process.env.MEDUSA_PUBLISHABLE_KEY || ""
const ADMIN_EMAIL = process.env.MEDUSA_ADMIN_EMAIL || ""
const ADMIN_PASSWORD = process.env.MEDUSA_ADMIN_PASSWORD || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const DATABASE_URL = process.env.MEDUSA_DATABASE_URL || ""
const REDIS_URL = process.env.REDIS_URL || ""
const REPORT_JSON = process.env.REPORT_JSON || ""
const SKIP_LOAD = process.env.GROWTH_SKIP_LOAD === "1"
const CONCURRENCY = Math.max(1, Number(process.env.LOAD_CONCURRENCY || 20))
const ROUNDS = Math.max(1, Number(process.env.LOAD_ROUNDS || 8))

const RUN_TAG = `sl${Date.now().toString(36)}`
const VISITOR_PREFIX = `sl-${RUN_TAG}`
const RAW_PHONE = "13800138000"
const RAW_EMAIL = "buyer.sec@example.com"
const RAW_IDCARD = "110101199001011234"
const MASKED_PHONE = "138****8000"
const MASKED_EMAIL = "b***@example.com"
const MASKED_IDCARD = "110101********1234"

const results = []
const loadSummary = []
let failures = 0

function record(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail || "" })
  if (!ok) failures += 1
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${detail ? ` :: ${detail}` : ""}`)
}

function assert(name, condition, detail) {
  record(name, Boolean(condition), detail)
  return Boolean(condition)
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

function storeHeaders(ip, visitorId) {
  const headers = {
    "Content-Type": "application/json",
    "x-publishable-api-key": PUBLISHABLE_KEY,
  }
  if (ip) headers["x-forwarded-for"] = ip
  if (visitorId) headers["x-visitor-id"] = visitorId
  return headers
}

function storePost(pathName, body, ip) {
  return request(`${MEDUSA_URL}${pathName}`, {
    method: "POST",
    headers: storeHeaders(ip),
    body: JSON.stringify(body),
  })
}

async function adminToken() {
  const res = await request(`${MEDUSA_URL}/auth/user/emailpass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  if (res.status !== 200 || !res.body?.token) {
    throw new Error(`admin auth failed: HTTP ${res.status}`)
  }
  return res.body.token
}

function adminHeaders(token) {
  return { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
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
    name,
    total,
    concurrency,
    elapsed_ms: elapsed,
    rps: Number((total / (elapsed / 1000 || 1)).toFixed(1)),
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    p99_ms: percentile(sorted, 99),
    max_ms: sorted[sorted.length - 1] || 0,
    statuses,
  }
  loadSummary.push(summary)
  console.log(`[LOAD] ${name} total=${total} rps=${summary.rps} p50=${summary.p50_ms} p95=${summary.p95_ms} p99=${summary.p99_ms} statuses=${JSON.stringify(statuses)}`)
  return summary
}

function piiFree(text) {
  if (typeof text !== "string") return true
  return !text.includes(RAW_PHONE) && !text.includes(RAW_EMAIL) && !text.includes(RAW_IDCARD)
}

async function pgClient() {
  if (!DATABASE_URL) return null
  try {
    const { Client } = require("pg")
    const client = new Client({ connectionString: DATABASE_URL })
    await client.connect()
    return client
  } catch (error) {
    console.warn(`[warn] pg 不可用，跳过落库核验/清理: ${error.message}`)
    return null
  }
}

async function cleanupSynthetic(db) {
  if (!db) return null
  const counts = {}
  const like = `${VISITOR_PREFIX}%`
  const queries = [
    ["growth_event", "delete from growth_event where visitor_id like $1", [like]],
    [
      "growth_assistant_message",
      "delete from growth_assistant_message where conversation_id in (select id from growth_assistant_conversation where visitor_id like $1)",
      [like],
    ],
    ["growth_assistant_conversation", "delete from growth_assistant_conversation where visitor_id like $1", [like]],
    ["growth_rfq", "delete from growth_rfq where visitor_id like $1", [like]],
  ]
  for (const [table, sql, params] of queries) {
    const r = await db.query(sql, params)
    counts[table] = r.rowCount
  }
  return counts
}

async function main() {
  if (!PUBLISHABLE_KEY) throw new Error("缺少 MEDUSA_PUBLISHABLE_KEY")
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("缺少 MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD")

  const db = await pgClient()
  let redis = null
  if (REDIS_URL) {
    try {
      const Redis = require("ioredis")
      redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 })
      await redis.ping()
      // 测试环境重置限流桶，避免上次运行的 60s 窗口影响本次断言
      const stale = await redis.keys("growth:rl:*")
      if (stale.length) await redis.del(...stale)
    } catch (error) {
      console.warn(`[warn] Redis 不可用: ${error.message}`)
      redis = null
    }
  }

  const token = await adminToken()
  const admin = adminHeaders(token)
  const authOk = token.length > 20
  assert("admin 登录获取 token", authOk, `token_len=${token.length}`)

  // ── 1. 越权专项 ─────────────────────────────────────────────
  const adminPaths = [
    ["GET", "/admin/growth/overview"],
    ["GET", "/admin/growth/rfq"],
    ["GET", "/admin/growth/content"],
    ["GET", "/admin/growth/clips"],
    ["GET", "/admin/growth/assistant/conversations"],
    ["POST", "/admin/growth/content"],
    ["POST", "/admin/growth/clips"],
  ]
  for (const [method, pathName] of adminPaths) {
    const body = method === "POST" ? JSON.stringify({ title: "unauth-probe" }) : undefined
    const anon = await request(`${MEDUSA_URL}${pathName}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body,
    })
    assert(`越权-匿名 ${method} ${pathName} 被拒`, [401, 403].includes(anon.status), `HTTP ${anon.status}`)

    const pubOnly = await request(`${MEDUSA_URL}${pathName}`, {
      method,
      headers: storeHeaders("203.0.113.10"),
      body,
    })
    assert(
      `越权-publishableKey ${method} ${pathName} 被拒`,
      [401, 403].includes(pubOnly.status),
      `HTTP ${pubOnly.status}`
    )

    const forged = await request(`${MEDUSA_URL}${pathName}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer forged.invalid.token" },
      body,
    })
    assert(`越权-伪造Bearer ${method} ${pathName} 被拒`, [401, 403].includes(forged.status), `HTTP ${forged.status}`)
  }

  for (const pathName of ["/store/growth/overview", "/store/growth/rfq", "/store/growth/assistant/conversations"]) {
    const res = await request(`${MEDUSA_URL}${pathName}`, { headers: storeHeaders("203.0.113.11") })
    assert(`越权-Store 不暴露 ${pathName}`, [404, 405].includes(res.status), `HTTP ${res.status}`)
  }

  if (!ALLOW_WRITES) {
    record("写测试开关", false, "SMOKE_ALLOW_WRITES!=1，跳过写测试（PII/限流/写压测未执行）")
  } else {
    // ── 2. PII 专项 ────────────────────────────────────────────
    const rfqVisitor = `${VISITOR_PREFIX}-pii-rfq`
    const rfqMessage = `需要报价，联系 ${RAW_PHONE} 或 ${RAW_EMAIL}，身份证 ${RAW_IDCARD}`
    const rfqRes = await storePost(
      "/store/growth/rfq",
      {
        name: "安全测试采购",
        phone: RAW_PHONE,
        email: RAW_EMAIL,
        message: rfqMessage,
        items: [{ title: "安全测试物料", quantity: 2, note: `备注电话 ${RAW_PHONE}` }],
        source: "product",
        consent: true,
        visitor_id: rfqVisitor,
      },
      "203.0.113.20"
    )
    const rfqId = rfqRes.body?.id
    assert("PII-RFQ 创建成功", rfqRes.status === 201 && Boolean(rfqId), `HTTP ${rfqRes.status}`)
    assert(
      "PII-RFQ 创建响应不回显联系方式/证件",
      piiFree(JSON.stringify(rfqRes.body)),
      JSON.stringify(rfqRes.body).slice(0, 160)
    )

    const listRes = await request(`${MEDUSA_URL}/admin/growth/rfq?limit=100`, { headers: admin })
    const listed = Array.isArray(listRes.body?.items)
      ? listRes.body.items.find((item) => item.id === rfqId)
      : null
    assert("PII-Admin RFQ 列表命中测试记录", listRes.status === 200 && Boolean(listed), `HTTP ${listRes.status}`)
    if (listed) {
      assert("PII-Admin 列表手机号脱敏", listed.phone === MASKED_PHONE, `phone=${listed.phone}`)
      assert("PII-Admin 列表邮箱脱敏", listed.email === MASKED_EMAIL, `email=${listed.email}`)
      assert(
        "PII-Admin 列表自由文本脱敏（message/items.note 无明文手机号/邮箱/身份证）",
        piiFree(JSON.stringify({ message: listed.message, items: listed.items })),
        `message=${String(listed.message).slice(0, 80)}`
      )
      assert(
        "PII-Admin 列表 message 保留掩码形态",
        String(listed.message).includes(MASKED_PHONE) && String(listed.message).includes(MASKED_IDCARD),
        String(listed.message).slice(0, 100)
      )
    }

    const detailRes = await request(`${MEDUSA_URL}/admin/growth/rfq/${rfqId}`, { headers: admin })
    assert(
      "PII-Admin RFQ 详情（管理员边界）返回完整联系方式",
      detailRes.status === 200 &&
        detailRes.body?.rfq?.phone === RAW_PHONE &&
        detailRes.body?.rfq?.email === RAW_EMAIL,
      `HTTP ${detailRes.status}`
    )
    if (db && rfqId) {
      const stored = await db.query("select phone, email, message, items from growth_rfq where id = $1", [rfqId])
      const row = stored.rows[0]
      assert(
        "PII-RFQ 落库保留业务联系方式（供管理员跟进）且列表不直接透出",
        Boolean(row && row.phone === RAW_PHONE && row.email === RAW_EMAIL),
        row ? `phone=${row.phone}` : "no row"
      )
    }

    // 助手 PII：用户消息含手机号/邮箱/身份证，返回与落库都必须掩码
    const assistantVisitor = `${VISITOR_PREFIX}-pii-assistant`
    const chatRes = await storePost(
      "/store/growth/assistant/chat",
      {
        message: `我的电话 ${RAW_PHONE}，邮箱 ${RAW_EMAIL}，身份证 ${RAW_IDCARD}，想了解工业机器人`,
        visitor_id: assistantVisitor,
      },
      "203.0.113.21"
    )
    const chatText = JSON.stringify(chatRes.body || {})
    assert("PII-助手对话成功", chatRes.status === 200 && Boolean(chatRes.body?.conversation_id), `HTTP ${chatRes.status}`)
    assert("PII-助手响应不回显明文 PII", piiFree(chatText), chatText.slice(0, 160))
    assert(
      "PII-助手保留 AI 生成标识",
      chatRes.body?.ai_generated === true && String(chatRes.body?.ai_label || "").length > 0,
      `ai_label=${chatRes.body?.ai_label}`
    )
    if (db && chatRes.body?.conversation_id) {
      const msgs = await db.query(
        "select role, content from growth_assistant_message where conversation_id = $1",
        [chatRes.body.conversation_id]
      )
      const joined = msgs.rows.map((m) => m.content).join("\n")
      assert("PII-助手消息落库已掩码", msgs.rows.length >= 2 && piiFree(joined), `rows=${msgs.rows.length}`)
      const maskedUser = msgs.rows.find((m) => m.role === "USER" || m.role === "CUSTOMER")
      if (maskedUser) {
        assert(
          "PII-助手用户消息落库含掩码形态",
          maskedUser.content.includes(MASKED_PHONE) && maskedUser.content.includes(MASKED_IDCARD),
          maskedUser.content.slice(0, 100)
        )
      }
    }

    // 埋点 PII：metadata 敏感键/值被丢弃，path/referrer 中 PII 被掩码
    const eventVisitor = `${VISITOR_PREFIX}-pii-event`
    const eventRes = await storePost(
      "/store/growth/events",
      {
        events: [
          {
            event_name: "page_view",
            visitor_id: eventVisitor,
            path: `/products?phone=${RAW_PHONE}&email=${RAW_EMAIL}`,
            referrer: `https://example.com/?id=${RAW_IDCARD}`,
            metadata: {
              phone: RAW_PHONE,
              email: RAW_EMAIL,
              id_card: RAW_IDCARD,
              note: `联系 ${RAW_PHONE}`,
              product_id: "prod_123",
            },
          },
        ],
      },
      "203.0.113.22"
    )
    assert("PII-埋点上报成功", eventRes.status === 200 && eventRes.body?.accepted === 1, `HTTP ${eventRes.status}`)
    if (db) {
      const ev = await db.query(
        "select path, referrer, metadata from growth_event where visitor_id = $1 order by created_at desc limit 1",
        [eventVisitor]
      )
      const row = ev.rows[0]
      const serialized = JSON.stringify(row || {})
      assert("PII-埋点落库 path/referrer/metadata 无明文 PII", Boolean(row) && piiFree(serialized), serialized.slice(0, 160))
      assert(
        "PII-埋点 metadata 丢弃敏感键",
        Boolean(row) && !("phone" in (row.metadata || {})) && !("email" in (row.metadata || {})) && !("id_card" in (row.metadata || {})),
        JSON.stringify(row?.metadata || {})
      )
    }

    // ── 3. 限流专项（Redis 滑动窗口）───────────────────────────
    // RFQ：同 IP+visitor 10 次/分钟；第 11 次 429/42902
    const rfqIp = "203.0.113.30"
    const rfqLimitVisitor = `${VISITOR_PREFIX}-rl-rfq`
    let rfqAllowed = 0
    let rfqFirstBlocked = null
    for (let i = 0; i < 12; i += 1) {
      const res = await storePost(
        "/store/growth/rfq",
        {
          name: "限流测试采购",
          phone: RAW_PHONE,
          message: `限流测试消息 ${RUN_TAG} 第 ${i} 条，用于验证 RFQ 每分钟上限`,
          consent: true,
          visitor_id: rfqLimitVisitor,
        },
        rfqIp
      )
      if (res.status === 201 || res.status === 200) rfqAllowed += 1
      else if (res.status === 429 && !rfqFirstBlocked) rfqFirstBlocked = res
    }
    assert("限流-RFQ 前 10 次允许", rfqAllowed === 10, `allowed=${rfqAllowed}`)
    assert(
      "限流-RFQ 超限返回 429/42902 且带 Retry-After",
      Boolean(rfqFirstBlocked) &&
        rfqFirstBlocked.body?.code === 42902 &&
        Number(rfqFirstBlocked.headers.get("retry-after")) > 0,
      rfqFirstBlocked
        ? `HTTP ${rfqFirstBlocked.status} code=${rfqFirstBlocked.body?.code} retry-after=${rfqFirstBlocked.headers.get("retry-after")}`
        : "no 429"
    )
    const rfqOtherVisitor = await storePost(
      "/store/growth/rfq",
      {
        name: "限流隔离采购",
        phone: RAW_PHONE,
        message: `限流隔离测试 ${RUN_TAG} 不同 visitor 应独立计数`,
        consent: true,
        visitor_id: `${VISITOR_PREFIX}-rl-rfq-other`,
      },
      rfqIp
    )
    assert(
      "限流-RFQ 同 IP 不同 visitor 独立桶（不被连带限流）",
      rfqOtherVisitor.status === 201 || rfqOtherVisitor.status === 200,
      `HTTP ${rfqOtherVisitor.status}`
    )

    // Events：同 IP 60 次/分钟（每次 1 条）
    const evIp = "203.0.113.31"
    let evAllowed = 0
    let evBlocked = null
    for (let i = 0; i < 62; i += 1) {
      const res = await storePost(
        "/store/growth/events",
        {
          events: [
            {
              event_name: "page_view",
              visitor_id: `${VISITOR_PREFIX}-rl-ev`,
              path: "/products",
            },
          ],
        },
        evIp
      )
      if (res.status === 200) evAllowed += 1
      else if (res.status === 429 && !evBlocked) evBlocked = res
    }
    assert("限流-events 前 60 次允许", evAllowed === 60, `allowed=${evAllowed}`)
    assert(
      "限流-events 超限返回 429/42902",
      Boolean(evBlocked) && evBlocked.body?.code === 42902,
      evBlocked ? `HTTP ${evBlocked.status} code=${evBlocked.body?.code}` : "no 429"
    )

    // Assistant：同 IP+visitor 20 次/分钟
    const asIp = "203.0.113.32"
    const asVisitor = `${VISITOR_PREFIX}-rl-assistant`
    let asAllowed = 0
    let asBlocked = null
    for (let i = 0; i < 22; i += 1) {
      const res = await storePost(
        "/store/growth/assistant/chat",
        { message: `限流测试 ${i}：请介绍工业机器人选型`, visitor_id: asVisitor },
        asIp
      )
      if (res.status === 200) asAllowed += 1
      else if (res.status === 429 && !asBlocked) asBlocked = res
    }
    assert("限流-assistant 前 20 次允许", asAllowed === 20, `allowed=${asAllowed}`)
    assert(
      "限流-assistant 超限返回 429/42902",
      Boolean(asBlocked) && asBlocked.body?.code === 42902,
      asBlocked ? `HTTP ${asBlocked.status} code=${asBlocked.body?.code}` : "no 429"
    )

    if (redis) {
      const keys = await redis.keys("growth:rl:*")
      assert("Redis-限流 key 已落 Redis（growth:rl:*）", keys.length > 0, `keys=${keys.length}`)
      const leaked = keys.filter(
        (key) =>
          key.includes("203.0.113.") ||
          key.includes(VISITOR_PREFIX) ||
          key.includes(RAW_PHONE) ||
          key.includes(RAW_EMAIL)
      )
      assert("Redis-限流 key 不含原始 IP/visitor/联系方式", leaked.length === 0, leaked.slice(0, 3).join(","))
      const sample = keys.find((k) => k.startsWith("growth:rl:rfq:")) || keys[0]
      const ttl = await redis.ttl(sample)
      assert("Redis-限流 key 设置 TTL", ttl > 0, `sample=${sample} ttl=${ttl}`)
      const members = await redis.zcard(sample)
      assert("Redis-限流 key 使用 ZSET 滑动窗口", members > 0, `zcrad=${members}`)
    } else {
      record("Redis-限流 key 核验", false, "未提供 REDIS_URL，无法证明限流已迁移到 Redis")
    }

    // ── 4. 写接口并发压测（每请求独立 IP/visitor，避免被限流误伤）──
    if (!SKIP_LOAD) {
      const writeRfqTotal = 60
      const rfqLoad = await runLoad("POST /store/growth/rfq", writeRfqTotal, CONCURRENCY, async (i) => {
        const res = await storePost(
          "/store/growth/rfq",
          {
            name: "压测采购",
            phone: RAW_PHONE,
            message: `压测询价 ${RUN_TAG} #${i} 工业机器人本体与控制器批量报价`,
            consent: true,
            visitor_id: `${VISITOR_PREFIX}-load-rfq-${i}`,
          },
          `198.51.100.${(i % 200) + 1}`
        )
        return { status: res.status, ms: res.ms }
      })
      assert(
        "压测-RFQ 写接口全部成功",
        (rfqLoad.statuses[201] || 0) + (rfqLoad.statuses[200] || 0) === writeRfqTotal,
        JSON.stringify(rfqLoad.statuses)
      )

      const writeChatTotal = 40
      const chatLoad = await runLoad("POST /store/growth/assistant/chat", writeChatTotal, CONCURRENCY, async (i) => {
        const res = await storePost(
          "/store/growth/assistant/chat",
          {
            message: `压测对话 ${i}：六轴工业机器人负载 20kg 推荐型号`,
            visitor_id: `${VISITOR_PREFIX}-load-chat-${i}`,
          },
          `198.51.100.${(i % 200) + 50}`
        )
        return { status: res.status, ms: res.ms }
      })
      assert(
        "压测-助手写接口全部成功",
        (chatLoad.statuses[200] || 0) === writeChatTotal,
        JSON.stringify(chatLoad.statuses)
      )
    }
  }

  // ── 5. 读接口压测（不限流；写开关无关）──────────────────────
  if (!SKIP_LOAD) {
    const total = CONCURRENCY * ROUNDS
    const contentList = await request(`${MEDUSA_URL}/store/growth/content?limit=12`, {
      headers: storeHeaders("198.51.100.200"),
    })
    const firstSlug = Array.isArray(contentList.body?.items)
      ? contentList.body.items[0]?.slug
      : Array.isArray(contentList.body?.content)
        ? contentList.body.content[0]?.slug
        : null

    const readTargets = [
      ["GET /store/growth/content", `${MEDUSA_URL}/store/growth/content?limit=12`],
      ["GET /store/growth/clips", `${MEDUSA_URL}/store/growth/clips?limit=12`],
      ["GET storefront /sitemap.xml", `${STOREFRONT_URL}/sitemap.xml`],
      ["GET storefront /robots.txt", `${STOREFRONT_URL}/robots.txt`],
      ["GET storefront /guides", `${STOREFRONT_URL}/guides`],
    ]
    if (firstSlug) {
      readTargets.push(["GET /store/growth/content/[slug]", `${MEDUSA_URL}/store/growth/content/${encodeURIComponent(firstSlug)}`])
      readTargets.push(["GET storefront /guides/[slug]", `${STOREFRONT_URL}/guides/${encodeURIComponent(firstSlug)}`])
    }
    for (const [name, url] of readTargets) {
      const summary = await runLoad(name, total, CONCURRENCY, async () => {
        const res = await request(url, { headers: storeHeaders("198.51.100.201") })
        return { status: res.status, ms: res.ms }
      })
      const okCount = Object.entries(summary.statuses)
        .filter(([code]) => Number(code) < 400)
        .reduce((sum, [, n]) => sum + n, 0)
      assert(`压测-${name} 成功率 100%`, okCount === total, JSON.stringify(summary.statuses))
    }
  }

  // ── 6. 清理本次合成数据 ─────────────────────────────────────
  const cleanup = await cleanupSynthetic(db)
  if (cleanup) console.log(`[CLEANUP] ${JSON.stringify(cleanup)}`)
  if (db) {
    const leftovers = await db.query(
      "select (select count(*) from growth_rfq where visitor_id like $1)::int as rfq, (select count(*) from growth_event where visitor_id like $1)::int as events, (select count(*) from growth_assistant_conversation where visitor_id like $1)::int as conversations",
      [`${VISITOR_PREFIX}%`]
    )
    const l = leftovers.rows[0]
    assert(
      "清理-本次合成数据零残留",
      l.rfq === 0 && l.events === 0 && l.conversations === 0,
      JSON.stringify(l)
    )
  }

  if (redis) {
    try {
      await redis.quit()
    } catch {
      // ignore
    }
  }
  if (db) await db.end()

  const summary = {
    run_tag: RUN_TAG,
    generated_at: new Date().toISOString(),
    medusa_url: MEDUSA_URL,
    storefront_url: STOREFRONT_URL,
    concurrency: CONCURRENCY,
    rounds: ROUNDS,
    total_checks: results.length,
    failures,
    cleanup,
    load: loadSummary,
    results,
  }
  if (REPORT_JSON) {
    fs.mkdirSync(path.dirname(REPORT_JSON), { recursive: true })
    fs.writeFileSync(REPORT_JSON, JSON.stringify(summary, null, 2))
    console.log(`[REPORT] ${REPORT_JSON}`)
  }
  console.log(`\nSUMMARY total=${results.length} pass=${results.length - failures} fail=${failures}`)
  process.exitCode = failures ? 1 : 0
}

main().catch((error) => {
  console.error("[fatal]", error)
  process.exit(1)
})
