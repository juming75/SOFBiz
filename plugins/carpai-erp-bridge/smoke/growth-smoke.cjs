#!/usr/bin/env node
/**
 * growth 增长域写型冒烟（独立站 + 获客引流 P0）。
 *
 * 覆盖：sitemap/robots/JSON-LD、商品筛选、内容发布/草稿 404、RFQ 正负例与去重、
 * 助手标识/provider、切片创建/发布/公开可见、事件白名单、Admin 鉴权与增长概览。
 *
 * 必需 env：
 * - MEDUSA_URL（默认 http://127.0.0.1:9000）
 * - MEDUSA_PUBLISHABLE_KEY
 * - STOREFRONT_URL（默认 http://127.0.0.1:8123）
 * - MEDUSA_ADMIN_EMAIL / MEDUSA_ADMIN_PASSWORD
 * - SMOKE_ALLOW_WRITES=1 才执行写操作与清理
 * 可选：
 * - MEDUSA_DATABASE_URL：用于清理 smoke 产生的 RFQ/事件（pg 可用时）
 * - NODE_PATH 指向 medusa/node_modules（使用 pg 时需要）
 */
const { randomUUID } = require("crypto")

const MEDUSA_URL = (process.env.MEDUSA_URL || "http://127.0.0.1:9000").replace(/\/+$/, "")
const STOREFRONT_URL = (process.env.STOREFRONT_URL || "http://127.0.0.1:8123").replace(/\/+$/, "")
const PUBLISHABLE_KEY = process.env.MEDUSA_PUBLISHABLE_KEY || ""
const ADMIN_EMAIL = process.env.MEDUSA_ADMIN_EMAIL || ""
const ADMIN_PASSWORD = process.env.MEDUSA_ADMIN_PASSWORD || ""
const ALLOW_WRITES = process.env.SMOKE_ALLOW_WRITES === "1"
const RUN_ID = `GROWTH-SMOKE-${Date.now()}`
const VISITOR_ID = `smoke${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
const SUMMARY = `smoke ${RUN_ID}`
// 真实直播场次（可选）：提供后切片公开页可断言 200；否则跳过页面级断言，避免伪造场次
const SMOKE_SESSION_ID = process.env.SMOKE_LIVE_SESSION_ID || ""

const results = []
let failures = 0

function record(name, ok, detail) {
  results.push({ name, ok, detail })
  if (!ok) failures += 1
  const flag = ok ? "PASS" : "FAIL"
  console.log(`[${flag}] ${name}${detail ? ` :: ${detail}` : ""}`)
}

function assert(name, condition, detail) {
  record(name, Boolean(condition), detail)
  return Boolean(condition)
}

async function request(url, options = {}) {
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
  return { status: res.status, body, headers: res.headers }
}

function storeHeaders() {
  return {
    "Content-Type": "application/json",
    "x-publishable-api-key": PUBLISHABLE_KEY,
  }
}

async function adminToken() {
  const res = await request(`${MEDUSA_URL}/auth/user/emailpass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  if (res.status !== 200 || !res.body?.token) {
    throw new Error(`admin auth failed: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`)
  }
  return res.body.token
}

async function adminRequest(token, path, options = {}) {
  return request(`${MEDUSA_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  })
}

async function storeRequest(path, options = {}) {
  return request(`${MEDUSA_URL}${path}`, {
    ...options,
    headers: { ...storeHeaders(), ...(options.headers || {}) },
  })
}

async function main() {
  if (!PUBLISHABLE_KEY) throw new Error("缺少 MEDUSA_PUBLISHABLE_KEY")
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("缺少 MEDUSA_ADMIN_EMAIL/MEDUSA_ADMIN_PASSWORD")
  if (!ALLOW_WRITES) {
    console.log(`[warn] SMOKE_ALLOW_WRITES!=1：仅执行只读断言，写型用例跳过（Run ${RUN_ID}）`)
  }

  // 1. 公开站 SEO 基线
  const sitemap = await request(`${STOREFRONT_URL}/sitemap.xml`)
  assert("sitemap 200", sitemap.status === 200, `HTTP ${sitemap.status}`)
  const sitemapText = typeof sitemap.body === "string" ? sitemap.body : ""
  assert("sitemap 含商品目录", sitemapText.includes("/products"))
  assert("sitemap 排除账户页", !sitemapText.includes("/account"))

  const robots = await request(`${STOREFRONT_URL}/robots.txt`)
  const robotsText = typeof robots.body === "string" ? robots.body : ""
  assert("robots 200", robots.status === 200, `HTTP ${robots.status}`)
  assert("robots 指向 sitemap", robotsText.includes("Sitemap") && robotsText.includes("/sitemap.xml"))

  const productsPage = await request(`${STOREFRONT_URL}/products?sort=price_asc`)
  assert("商品列表页 200", productsPage.status === 200, `HTTP ${productsPage.status}`)
  const invalidProducts = await request(`${STOREFRONT_URL}/products?sort=evil&page=-2&collection=Bad%20Handle`)
  assert("非法筛选参数不 500", invalidProducts.status < 500, `HTTP ${invalidProducts.status}`)

  const productList = await storeRequest("/store/products?limit=1&fields=id,handle")
  const product = productList.body?.products?.[0]
  if (product?.handle) {
    const detail = await request(`${STOREFRONT_URL}/products/${encodeURIComponent(product.handle)}`)
    const html = typeof detail.body === "string" ? detail.body : ""
    assert("商品详情 200", detail.status === 200, `HTTP ${detail.status}`)
    assert("商品详情含 JSON-LD", html.includes("application/ld+json") && html.includes('"@type":"Product"'))
    assert("商品详情含 canonical", html.includes('rel="canonical"'))
  } else {
    record("商品详情 JSON-LD", true, "skip: 无已发布商品")
  }

  // 2. 内容 Store API 只返回 PUBLISHED
  const contentList = await storeRequest("/store/growth/content?limit=5")
  assert("内容列表 200", contentList.status === 200, `HTTP ${contentList.status}`)
  const badType = await storeRequest("/store/growth/content?type=BLOG")
  assert("内容类型非法 400/40003", badType.status === 400 && badType.body?.code === 40003, JSON.stringify(badType.body))
  const draftSlug = `${RUN_ID.toLowerCase()}-draft`
  if (ALLOW_WRITES) {
    const draft = await storeRequest(`/store/growth/content/${encodeURIComponent(draftSlug)}`)
    assert("未发布 slug 404/40413", draft.status === 404 && draft.body?.code === 40413, JSON.stringify(draft.body))
  }

  // 3. Admin 鉴权
  const unauth = await request(`${MEDUSA_URL}/admin/growth/overview`)
  assert("Admin 未认证 401/403", [401, 403].includes(unauth.status), `HTTP ${unauth.status}`)

  const token = await adminToken()
  const overview = await adminRequest(token, "/admin/growth/overview?days=7")
  assert("增长概览 200", overview.status === 200, `HTTP ${overview.status}`)
  assert(
    "概览结构完整",
    overview.body && overview.body.events && overview.body.rfq && overview.body.content && overview.body.assistant && overview.body.clips
  )

  // 4. RFQ 负例 + 正例 + 去重
  const rfqBase = {
    name: "冒烟测试",
    phone: "13800138000",
    message: `${SUMMARY} 需要 500 个纸箱`,
    consent: true,
    visitor_id: VISITOR_ID,
    source: "quote",
  }
  const noConsent = await storeRequest("/store/growth/rfq", {
    method: "POST",
    body: JSON.stringify({ ...rfqBase, consent: false }),
  })
  assert("RFQ 未同意 400/40003", noConsent.status === 400 && noConsent.body?.code === 40003, JSON.stringify(noConsent.body))
  const noContact = await storeRequest("/store/growth/rfq", {
    method: "POST",
    body: JSON.stringify({ ...rfqBase, phone: "", email: "" }),
  })
  assert("RFQ 无联系方式 400", noContact.status === 400, JSON.stringify(noContact.body))

  let rfqId = null
  if (ALLOW_WRITES) {
    const created = await storeRequest("/store/growth/rfq", {
      method: "POST",
      body: JSON.stringify(rfqBase),
    })
    rfqId = created.body?.id || null
    assert("RFQ 正例 201 且返回受理编号", created.status === 201 && Boolean(created.body?.reference), JSON.stringify(created.body))
    const dedup = await storeRequest("/store/growth/rfq", {
      method: "POST",
      body: JSON.stringify(rfqBase),
    })
    assert("RFQ 5 分钟内去重", dedup.status === 200 && dedup.body?.deduplicated === true, JSON.stringify(dedup.body))
    let saw429 = false
    for (let index = 0; index < 12; index += 1) {
      const burst = await storeRequest("/store/growth/rfq", {
        method: "POST",
        body: JSON.stringify({ ...rfqBase, message: `${SUMMARY} 限流用例 ${index}` }),
      })
      if (burst.status === 429) {
        saw429 = true
        break
      }
    }
    assert("RFQ 触发 429 限流", saw429, saw429 ? "收到 429" : "12 次内未触发 429")
    const missing = await adminRequest(token, "/admin/growth/rfq/does-not-exist")
    assert("RFQ 详情不存在 404/40415", missing.status === 404 && missing.body?.code === 40415, JSON.stringify(missing.body))
    if (rfqId) {
      const detail = await adminRequest(token, `/admin/growth/rfq/${rfqId}`)
      assert("Admin 线索详情 200", detail.status === 200 && detail.body?.rfq?.reference, `HTTP ${detail.status}`)
      const transition = await adminRequest(token, `/admin/growth/rfq/${rfqId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CONTACTED", note: `${RUN_ID} 首轮联系` }),
      })
      assert("线索状态 NEW→CONTACTED", transition.status === 200 && transition.body?.rfq?.status === "CONTACTED", JSON.stringify(transition.body))
      const invalid = await adminRequest(token, `/admin/growth/rfq/${rfqId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "NEW" }),
      })
      assert("非法状态回退 409/40906", invalid.status === 409 && invalid.body?.code === 40906, JSON.stringify(invalid.body))
    }
  }

  // 5. 事件白名单
  const badEvent = await storeRequest("/store/growth/events", {
    method: "POST",
    body: JSON.stringify({
      events: [
        {
          event_name: "click_ads",
          visitor_id: VISITOR_ID,
          path: "/products",
          occurred_at: new Date().toISOString(),
        },
      ],
    }),
  })
  assert("非法事件被拒", badEvent.status === 400, JSON.stringify(badEvent.body).slice(0, 160))
  const goodEvent = await storeRequest("/store/growth/events", {
    method: "POST",
    body: JSON.stringify({
      events: [
        {
          event_name: "page_view",
          visitor_id: VISITOR_ID,
          path: "/products",
          metadata: { query: "纸箱", phone: "13800138000" },
          occurred_at: new Date().toISOString(),
        },
      ],
    }),
  })
  assert("白名单事件被接收", goodEvent.status === 200 && goodEvent.body?.accepted === 1, JSON.stringify(goodEvent.body))

  // 6. 助手：provider 只能是 local
  const chat = await storeRequest("/store/growth/assistant/chat", {
    method: "POST",
    body: JSON.stringify({
      message: "五层瓦楞纸箱多少钱",
      visitor_id: VISITOR_ID,
      context: { path: "/products", source: "smoke" },
    }),
  })
  const chatBody = chat.body || {}
  assert("助手 200", chat.status === 200, `HTTP ${chat.status}`)
  assert("助手无 mcp 伪造", chatBody.provider === "local", String(chatBody.provider))
  assert("助手 AI 标识", chatBody.ai_generated === true && Boolean(chatBody.ai_label))
  assert("助手含转询价入口", Array.isArray(chatBody.suggested_actions) && chatBody.suggested_actions.some((item) => item.type === "rfq"))
  const badChat = await storeRequest("/store/growth/assistant/chat", {
    method: "POST",
    body: JSON.stringify({ message: "hi", visitor_id: "bad" }),
  })
  assert("助手 visitor 非法 400", badChat.status === 400, JSON.stringify(badChat.body))

  // 7. 切片：校验 + 发布可见
  let clipId = null
  if (ALLOW_WRITES) {
    const badClip = await storeRequest("/admin/growth/clips", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        live_session_id: "LS-SMOKE",
        title: "非法区间",
        start_sec: 20,
        end_sec: 20,
        recording_url: "https://example.com/replay.mp4",
      }),
    })
    assert("切片 end<=start 400", badClip.status === 400, JSON.stringify(badClip.body))

    const createdClip = await adminRequest(token, "/admin/growth/clips", {
      method: "POST",
      body: JSON.stringify({
        live_session_id: SMOKE_SESSION_ID || "LS-SMOKE",
        title: `${RUN_ID} 切片`,
        caption: "冒烟切片",
        hashtags: ["smoke"],
        start_sec: 0,
        end_sec: 30,
        recording_url: "https://example.com/replay.mp4",
        cover_url: "https://example.com/cover.png",
        platforms: ["douyin"],
      }),
    })
    clipId = createdClip.body?.clip?.id || null
    assert("切片创建 201", createdClip.status === 201 && Boolean(clipId), JSON.stringify(createdClip.body).slice(0, 160))
    if (clipId) {
      const hidden = await storeRequest(`/store/growth/clips/${clipId}`)
      assert("草稿切片不公开 404/40414", hidden.status === 404 && hidden.body?.code === 40414, JSON.stringify(hidden.body))
      const published = await adminRequest(token, `/admin/growth/clips/${clipId}/publish`, { method: "POST" })
      assert("切片发布 200", published.status === 200 && published.body?.clip?.status === "PUBLISHED", JSON.stringify(published.body).slice(0, 160))
      const visible = await storeRequest(`/store/growth/clips/${clipId}`)
      assert("已发布切片公开可见", visible.status === 200 && visible.body?.clip?.id === clipId, `HTTP ${visible.status}`)
      if (SMOKE_SESSION_ID) {
        const page = await request(`${STOREFRONT_URL}/live/${encodeURIComponent(SMOKE_SESSION_ID)}/clips/${clipId}`)
        assert("切片公开页 200", page.status === 200, `HTTP ${page.status}`)
        const html = String(page.body ?? "")
        assert("切片页含 VideoObject JSON-LD", html.includes('"VideoObject"'), "script[type=application/ld+json]")
        assert("切片页含 og:title", html.includes('property="og:title"'), "OG 元数据")
        const replay = await request(`${STOREFRONT_URL}/live/${encodeURIComponent(SMOKE_SESSION_ID)}/replay`)
        assert("回放页 200", replay.status === 200, `HTTP ${replay.status}`)
        const replayHtml = String(replay.body ?? "")
        assert("回放页含 VideoObject JSON-LD", replayHtml.includes('"VideoObject"'), "录制存在时输出")
        assert("回放页含 canonical", replayHtml.includes('rel="canonical"'), "canonical")
      } else {
        record("切片公开页 200", true, "skip: 未提供 SMOKE_LIVE_SESSION_ID（公开页要求场次真实存在）")
      }
      await adminRequest(token, `/admin/growth/clips/${clipId}/unpublish`, { method: "POST" })
      const afterUnpublish = await storeRequest(`/store/growth/clips/${clipId}`)
      assert("下架后 404/40414", afterUnpublish.status === 404, `HTTP ${afterUnpublish.status}`)
      const removedClip = await adminRequest(token, `/admin/growth/clips/${clipId}`, { method: "DELETE" })
      assert("切片删除清理", [200, 204].includes(removedClip.status), `HTTP ${removedClip.status}`)
    }
  }

  // 8. 内容全链路（创建→发布→Store 可见→下架→删除）
  let contentId = null
  if (ALLOW_WRITES) {
    const created = await adminRequest(token, "/admin/growth/content", {
      method: "POST",
      body: JSON.stringify({
        slug: `${RUN_ID.toLowerCase()}-guide`,
        type: "GUIDE",
        title: `${RUN_ID} 冒烟指南`,
        excerpt: "冒烟内容",
        body: "## 冒烟\n\n正文 <script>alert(1)</script>",
        status: "DRAFT",
      }),
    })
    contentId = created.body?.content?.id || null
    assert("内容创建 201", created.status === 201 && Boolean(contentId), JSON.stringify(created.body).slice(0, 160))
    if (contentId) {
      const draft = await storeRequest(`/store/growth/content/${RUN_ID.toLowerCase()}-guide`)
      assert("草稿内容 Store 404/40413", draft.status === 404 && draft.body?.code === 40413, JSON.stringify(draft.body))
      const published = await adminRequest(token, `/admin/growth/content/${contentId}/publish`, { method: "POST" })
      assert("内容发布 200", published.status === 200 && published.body?.content?.status === "PUBLISHED", JSON.stringify(published.body).slice(0, 160))
      const visible = await storeRequest(`/store/growth/content/${RUN_ID.toLowerCase()}-guide`)
      assert("已发布内容 Store 200", visible.status === 200 && visible.body?.content?.slug === `${RUN_ID.toLowerCase()}-guide`, `HTTP ${visible.status}`)
      const page = await request(`${STOREFRONT_URL}/guides/${RUN_ID.toLowerCase()}-guide`)
      const html = typeof page.body === "string" ? page.body : ""
      assert("内容公开页 200", page.status === 200, `HTTP ${page.status}`)
      assert("内容页脚本被清洗", !html.includes("<script>alert(1)</script>"))
      await adminRequest(token, `/admin/growth/content/${contentId}/unpublish`, { method: "POST" })
      const hidden = await storeRequest(`/store/growth/content/${RUN_ID.toLowerCase()}-guide`)
      assert("下架后内容 404/40413", hidden.status === 404, `HTTP ${hidden.status}`)
      await adminRequest(token, `/admin/growth/content/${contentId}`, { method: "DELETE" })
    }
  }

  // 9. 清理 RFQ / 事件（无删除 API 时走只读提示）
  if (ALLOW_WRITES && process.env.MEDUSA_DATABASE_URL) {
    try {
      const { Client } = require("pg")
      const client = new Client({ connectionString: process.env.MEDUSA_DATABASE_URL })
      await client.connect()
      const rfq = await client.query("delete from growth_rfq where visitor_id = $1", [VISITOR_ID])
      const events = await client.query("delete from growth_event where visitor_id = $1", [VISITOR_ID])
      const messages = await client.query(
        "delete from growth_assistant_message where conversation_id in (select id from growth_assistant_conversation where visitor_id = $1)",
        [VISITOR_ID]
      )
      const conversations = await client.query("delete from growth_assistant_conversation where visitor_id = $1", [VISITOR_ID])
      await client.end()
      record(
        "清理 smoke 数据",
        true,
        `rfq=${rfq.rowCount} events=${events.rowCount} messages=${messages.rowCount} conversations=${conversations.rowCount}`
      )
    } catch (error) {
      record("清理 smoke 数据", false, `pg 清理失败（可手工清理 VISITOR_ID=${VISITOR_ID}）：${error.message}`)
    }
  } else {
    console.log(`[warn] 未提供 MEDUSA_DATABASE_URL，RFQ/事件/助手数据需手工清理 VISITOR_ID=${VISITOR_ID}`)
  }

  const passed = results.filter((item) => item.ok).length
  console.log(`\n[growth-smoke] run=${RUN_ID} visitor=${VISITOR_ID} passed=${passed}/${results.length} failures=${failures}`)
  if (failures > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(`[growth-smoke] fatal: ${error.message}`)
  process.exitCode = 1
})
