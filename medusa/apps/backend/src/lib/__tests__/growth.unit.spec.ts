import {
  canTransitionRfq,
  isAllowedUrl,
  maskEmail,
  maskPhone,
  maskSensitiveText,
  sanitizeEventMetadata,
  validateAssistantMessage,
  validateClipInput,
  validateContentInput,
  validateEventInput,
  validateRfqInput,
  validateVisitorId,
} from "../growth/validation"
import {
  createRateLimiter,
  createRedisRateLimiter,
  redisRateLimitKey,
  SLIDING_WINDOW_LUA,
} from "../growth/rate-limit"
import {
  ASSISTANT_AI_LABEL,
  createGrowthAssistantProvider,
  createLocalAssistantProvider,
} from "../growth/assistant"
import { buildOverview } from "../growth/overview"
import { GROWTH_SEED_CONTENTS } from "../growth/seed-content"

describe("growth validation: rfq", () => {
  const base = {
    name: "张三",
    phone: "13800138000",
    message: "需要 500 个五层瓦楞纸箱，请报价",
    consent: true,
  }

  it("accepts valid input and normalizes fields", () => {
    const result = validateRfqInput({
      ...base,
      email: "buyer@example.com",
      source: "product",
      source_ref: "prod_1",
      utm: { source: "google", medium: "cpc", ignored: "x" },
      items: [{ product_id: "prod_1", title: "五层纸箱", quantity: "100" }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.source).toBe("product")
    expect(result.value.utm).toEqual({ source: "google", medium: "cpc" })
    expect(result.value.items?.[0].quantity).toBe(100)
  })

  it.each([
    ["missing name", { ...base, name: "" }],
    ["missing message", { ...base, message: "" }],
    ["short message", { ...base, message: "abc" }],
    ["no contact", { ...base, phone: "", email: "" }],
    ["invalid phone", { ...base, phone: "abc" }],
    ["invalid email", { ...base, phone: "", email: "bad-email" }],
    ["consent missing", { ...base, consent: false }],
    ["invalid source", { ...base, source: "wechat" }],
    ["too many items", { ...base, items: Array.from({ length: 21 }, () => ({ title: "x" })) }],
    ["item without id/title", { ...base, items: [{ quantity: 1 }] }],
    ["item bad quantity", { ...base, items: [{ title: "x", quantity: 0 }] }],
    ["bad visitor", { ...base, visitor_id: "short" }],
    ["bad date", { ...base, delivery_date: "2026-13-45" }],
  ])("rejects %s", (_label, payload) => {
    const result = validateRfqInput(payload)
    expect(result.ok).toBe(false)
  })

  it("enforces rfq status machine", () => {
    expect(canTransitionRfq("NEW", "CONTACTED")).toBe(true)
    expect(canTransitionRfq("CONTACTED", "QUALIFIED")).toBe(true)
    expect(canTransitionRfq("QUALIFIED", "CLOSED")).toBe(true)
    expect(canTransitionRfq("NEW", "CLOSED")).toBe(true)
    expect(canTransitionRfq("NEW", "QUALIFIED")).toBe(false)
    expect(canTransitionRfq("CLOSED", "NEW")).toBe(false)
    expect(canTransitionRfq("CONTACTED", "CONTACTED")).toBe(true)
  })
})

describe("growth validation: clip", () => {
  const base = {
    live_session_id: "LS_1",
    title: "纸箱抗压讲解切片",
    start_sec: 10,
    end_sec: 40,
    recording_url: "https://cdn.example.com/live/replay.mp4",
  }

  it("accepts valid clip and normalizes hashtags", () => {
    const result = validateClipInput({
      ...base,
      hashtags: ["#纸箱", "包装"],
      platforms: ["douyin", "shipinhao"],
      cover_url: "/live/cover.png",
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.hashtags).toEqual(["纸箱", "包装"])
    expect(result.value.status).toBe("DRAFT")
  })

  it.each([
    ["negative start", { ...base, start_sec: -1 }],
    ["end <= start", { ...base, start_sec: 10, end_sec: 10 }],
    ["non-integer", { ...base, start_sec: 1.5 }],
    ["javascript url", { ...base, recording_url: "javascript:alert(1)" }],
    ["protocol-relative url", { ...base, recording_url: "//evil.example/x.mp4" }],
    ["bad cover", { ...base, cover_url: "data:text/html,<script>" }],
    ["bad platform", { ...base, platforms: ["tiktok"] }],
    ["missing title", { ...base, title: "" }],
    ["missing session", { ...base, live_session_id: "" }],
  ])("rejects %s", (_label, payload) => {
    expect(validateClipInput(payload).ok).toBe(false)
  })

  it("allows site-relative recording url", () => {
    expect(isAllowedUrl("/live/123/replay")).toBe(true)
    expect(isAllowedUrl("http://127.0.0.1:8089/replay.mp4")).toBe(true)
    expect(isAllowedUrl("ftp://example.com/a.mp4")).toBe(false)
  })
})

describe("growth validation: content", () => {
  const base = {
    slug: "guide-demo",
    type: "GUIDE",
    title: "演示指南",
    body: "## 标题\n\n正文",
  }

  it("accepts valid content with defaults", () => {
    const result = validateContentInput(base)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.status).toBe("DRAFT")
  })

  it.each([
    ["bad slug", { ...base, slug: "Bad Slug!" }],
    ["bad type", { ...base, type: "BLOG" }],
    ["missing body", { ...base, body: "" }],
    ["bad status", { ...base, status: "ARCHIVED" }],
    ["bad faq", { ...base, faq: [{ question: "", answer: "" }] }],
    ["bad keywords", { ...base, keywords: "a,b" }],
  ])("rejects %s", (_label, payload) => {
    expect(validateContentInput(payload).ok).toBe(false)
  })

  it("seed content has 6 unique valid entries covering GUIDE/CASE/FAQ", () => {
    expect(GROWTH_SEED_CONTENTS).toHaveLength(6)
    const slugs = new Set(GROWTH_SEED_CONTENTS.map((item) => item.slug))
    expect(slugs.size).toBe(6)
    const types = new Set(GROWTH_SEED_CONTENTS.map((item) => item.type))
    expect(types).toEqual(new Set(["GUIDE", "CASE", "FAQ"]))
    for (const content of GROWTH_SEED_CONTENTS) {
      expect(validateContentInput(content).ok).toBe(true)
    }
  })
})

describe("growth validation: events", () => {
  const now = new Date("2026-12-26T10:00:00.000Z")
  const base = {
    event_name: "product_view",
    visitor_id: "visitor_12345678",
    path: "/products/ctn-001",
    occurred_at: "2026-12-26T09:59:00.000Z",
  }

  it("accepts whitelisted event and strips sensitive metadata", () => {
    const result = validateEventInput(
      {
        ...base,
        utm: { source: "baidu", campaign: "q4" },
        object_type: "product",
        object_id: "prod_1",
        metadata: {
          query: "纸箱",
          duration_ms: 1200,
          phone: "13800138000",
          note: "13800138000",
          unknown: "drop-me",
        },
      },
      now
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.metadata).toEqual({ query: "纸箱", duration_ms: 1200 })
    expect(result.value.utm_source).toBe("baidu")
    expect(result.value.referrer).toBeNull()
  })

  it.each([
    ["unknown event", { ...base, event_name: "click_ads" }],
    ["bad visitor", { ...base, visitor_id: "bad" }],
    ["external path", { ...base, path: "https://evil.example/x" }],
    ["path with space", { ...base, path: "/products bad" }],
    ["too old", { ...base, occurred_at: "2026-12-20T00:00:00.000Z" }],
    ["bad occurred_at", { ...base, occurred_at: "not-a-date" }],
    ["bad session", { ...base, session_id: "!!" }],
  ])("rejects %s", (_label, payload) => {
    expect(validateEventInput(payload, now).ok).toBe(false)
  })

  it("sanitizeEventMetadata drops sensitive keys and values", () => {
    expect(sanitizeEventMetadata({ email: "a@b.com", query: "x" })).toEqual({ query: "x" })
    expect(sanitizeEventMetadata({ query: "13800138000" })).toBeNull()
    expect(sanitizeEventMetadata({ duration_ms: -1 })).toBeNull()
  })
})

describe("growth masking", () => {
  it("masks phone / email / id card", () => {
    expect(maskPhone("13800138000")).toBe("138****8000")
    expect(maskEmail("buyer@example.com")).toBe("b***@example.com")
    const masked = maskSensitiveText("联系 13800138000 或 buyer@example.com，身份证 110101199001011234")
    expect(masked).not.toContain("13800138000")
    expect(masked).not.toContain("buyer@example.com")
    expect(masked).not.toContain("110101199001011234")
    expect(masked).toContain("138****8000")
  })
})

describe("growth rate limiter", () => {
  it("blocks over limit and recovers after window", () => {
    const limiter = createRateLimiter({ windowMs: 1000, max: 2 })
    const t0 = 1_000_000
    expect(limiter.check("a", t0).allowed).toBe(true)
    expect(limiter.check("a", t0 + 100).allowed).toBe(true)
    const blocked = limiter.check("a", t0 + 200)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterMs).toBeGreaterThan(0)
    expect(limiter.check("b", t0 + 200).allowed).toBe(true)
    expect(limiter.check("a", t0 + 1100).allowed).toBe(true)
  })
})

describe("growth rate limiter: Redis sliding window", () => {
  it("hashes limit keys so raw IP/visitorId is not stored in Redis", () => {
    const key = redisRateLimitKey("growth:rl:rfq", "203.0.113.9|visitor_123")
    expect(key.startsWith("growth:rl:rfq:")).toBe(true)
    expect(key).not.toContain("203.0.113.9")
    expect(key).not.toContain("visitor_123")
    expect(key.split(":")[3]).toHaveLength(24)
    expect(key).toBe(redisRateLimitKey("growth:rl:rfq", "203.0.113.9|visitor_123"))
  })

  it("uses atomic Lua eval result from Redis", async () => {
    const evalMock = jest.fn().mockResolvedValue([1, 4, 0])
    const limiter = createRedisRateLimiter(
      { windowMs: 60_000, max: 5 },
      { name: "rfq", client: { eval: evalMock, del: jest.fn(), keys: jest.fn() } }
    )
    const result = await limiter.check("1.2.3.4|v1", 1_000_000)
    expect(result).toEqual({ allowed: true, remaining: 4, retryAfterMs: 0 })
    expect(evalMock).toHaveBeenCalledTimes(1)
    const [script, numKeys, redisKey, now, window, max, member] = evalMock.mock.calls[0]
    expect(script).toBe(SLIDING_WINDOW_LUA)
    expect(numKeys).toBe(1)
    expect(redisKey).toBe(redisRateLimitKey("growth:rl:rfq", "1.2.3.4|v1"))
    expect([now, window, max]).toEqual([1_000_000, 60_000, 5])
    expect(String(member).startsWith("1000000-")).toBe(true)
  })

  it("returns retryAfter from Redis when over limit", async () => {
    const limiter = createRedisRateLimiter(
      { windowMs: 60_000, max: 10 },
      { name: "rfq", client: { eval: jest.fn().mockResolvedValue([0, 0, 12_345]), del: jest.fn(), keys: jest.fn() } }
    )
    const result = await limiter.check("k", 2_000_000)
    expect(result).toEqual({ allowed: false, remaining: 0, retryAfterMs: 12_345 })
  })

  it("falls back to in-memory limiter when Redis is unavailable", async () => {
    const limiter = createRedisRateLimiter(
      { windowMs: 1000, max: 2 },
      { name: "events", client: { eval: jest.fn().mockRejectedValue(new Error("ECONNREFUSED")), del: jest.fn(), keys: jest.fn() } }
    )
    expect((await limiter.check("a", 1_000_000)).allowed).toBe(true)
    expect((await limiter.check("a", 1_000_100)).allowed).toBe(true)
    const blocked = await limiter.check("a", 1_000_200)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterMs).toBeGreaterThan(0)
    expect((await limiter.check("a", 1_001_300)).allowed).toBe(true)
  })

  it("uses in-memory limiter when no Redis client is configured", async () => {
    const limiter = createRedisRateLimiter({ windowMs: 1000, max: 1 }, { name: "assistant", client: null })
    expect((await limiter.check("v", 1_000_000)).allowed).toBe(true)
    expect((await limiter.check("v", 1_000_010)).allowed).toBe(false)
  })
})

describe("growth assistant provider", () => {
  const products = [
    { id: "p1", title: "五层瓦楞纸箱", handle: "ctn-5", description: "工业包装用纸箱" },
    { id: "p2", title: "工业线缆", handle: "cable-1", description: "铜芯线缆" },
  ]

  it("returns local provider with AI label and RFQ action", async () => {
    const provider = createGrowthAssistantProvider({})
    const answer = await provider.answer({
      message: "五层瓦楞纸箱多少钱，需要报价",
      conversationId: "gconv_1",
      context: { product_id: "p1" },
      products,
    })
    expect(answer.provider).toBe("local")
    expect(answer.degraded).toBe(false)
    expect(answer.content).toContain(ASSISTANT_AI_LABEL)
    expect(answer.content).toContain("五层瓦楞纸箱")
    expect(answer.content).toContain("以询价/下单确认为准")
    const rfqAction = answer.suggestedActions.find((action) => action.type === "rfq")
    expect(rfqAction?.href).toContain("/quote?")
    expect(rfqAction?.href).toContain("source=assistant")
    expect(rfqAction?.href).toContain("product=p1")
  })

  it("never reports mcp when only env url is configured", async () => {
    const provider = createGrowthAssistantProvider({ GROWTH_ASSISTANT_MCP_URL: "http://mcp.local" })
    const answer = await provider.answer({
      message: "你好",
      conversationId: "gconv_2",
      context: null,
      products: [],
    })
    expect(answer.provider).toBe("local")
    expect(answer.degraded).toBe(true)
  })

  it("masks sensitive info in answer and validates message length", async () => {
    const provider = createLocalAssistantProvider()
    const answer = await provider.answer({
      message: "我的手机 13800138000，五层瓦楞纸箱有货吗",
      conversationId: "gconv_3",
      context: null,
      products,
    })
    expect(answer.content).not.toContain("13800138000")
    expect(validateAssistantMessage("x".repeat(1001))).toBeUndefined()
    expect(validateAssistantMessage("你好")).toBe("你好")
    expect(validateVisitorId("visitor_12345678")).toBe("visitor_12345678")
    expect(validateVisitorId("bad")).toBeUndefined()
  })
})

describe("growth overview aggregation", () => {
  it("aggregates within range and returns empty-safe structure", () => {
    const now = new Date("2026-12-26T12:00:00.000Z")
    const overview = buildOverview({
      events: [
        { event_name: "page_view", utm_source: "google", occurred_at: "2026-12-26T10:00:00.000Z" },
        { event_name: "product_view", utm_source: null, occurred_at: "2026-12-25T10:00:00.000Z" },
        { event_name: "page_view", utm_source: "google", occurred_at: "2026-12-01T10:00:00.000Z" },
      ],
      rfqs: [
        { status: "NEW", source: "product", created_at: "2026-12-26T09:00:00.000Z" },
        { status: "CLOSED", source: "quote", created_at: "2026-12-20T09:00:00.000Z" },
      ],
      contents: [{ status: "PUBLISHED" }, { status: "DRAFT" }],
      clips: [{ status: "PUBLISHED" }, { status: "DRAFT" }],
      conversations: [{ degraded: true, created_at: "2026-12-26T09:00:00.000Z" }],
      messages: [{ role: "ASSISTANT", created_at: "2026-12-26T09:01:00.000Z" }],
      days: 7,
      now,
    })
    expect(overview.events.total).toBe(2)
    expect(overview.events.byName).toEqual({ page_view: 1, product_view: 1 })
    expect(overview.events.topUtmSources).toEqual(
      expect.arrayContaining([
        { source: "google", count: 1 },
        { source: "direct", count: 1 },
      ])
    )
    expect(overview.rfq.total).toBe(2)
    expect(overview.rfq.byStatus).toEqual({ NEW: 1, CLOSED: 1 })
    expect(overview.content).toEqual({ total: 2, published: 1, draft: 1 })
    expect(overview.clips).toEqual({ total: 2, published: 1 })
    expect(overview.assistant).toEqual({ conversations: 1, messages: 1, degraded: 1 })
    expect(Object.keys(overview.events.byDay)).toHaveLength(7)
  })

  it("returns zero values on empty data", () => {
    const overview = buildOverview({
      events: [],
      rfqs: [],
      contents: [],
      clips: [],
      conversations: [],
      messages: [],
      days: 7,
      now: new Date("2026-12-26T12:00:00.000Z"),
    })
    expect(overview.events.total).toBe(0)
    expect(overview.rfq.total).toBe(0)
    expect(overview.events.topUtmSources).toEqual([])
  })
})
