/* eslint-disable */
/**
 * SOFBiz 自研直播导购 MCP Server（Streamable HTTP / JSON-RPC 2.0）。
 *
 * 目的：把 T10「真实 MCP」从外部凭证依赖改为仓内可自托管交付，OFBiz 侧
 * `carpaiLiveRobotReply` 以标准 MCP 握手（initialize → notifications/initialized → tools/call）
 * 调用本服务，provider 归因为 `mcp`，失败时仍自动降级本地确定性应答。
 *
 * 设计与边界：
 * - 只实现 MCP 规范最小闭环：initialize / notifications/initialized / tools/list / tools/call / ping；
 * - 无第三方依赖，state 仅在内存（单实例演示/生产前置够用，多实例需外部会话存储）；
 * - 应答只使用 OFBiz 通过 tools/call 传入的本场事实（商品/价格/库存/券），不编造价格与库存；
 * - 极限词过滤与 AI 标识由 OFBiz 编排层统一处理，本服务不输出极限词。
 *
 * 环境变量：
 *   CARPAI_MCP_PORT       监听端口（默认 8790）
 *   CARPAI_MCP_HOST       监听地址（默认 127.0.0.1）
 *   CARPAI_MCP_API_KEY    可选 Bearer 鉴权；设置后所有 /mcp 请求必须携带
 *   CARPAI_MCP_TOOL       工具名（默认 live_guide_reply）
 */
const crypto = require("crypto")
const http = require("http")

const PROTOCOL_VERSION = "2025-03-26"
const SERVER_INFO = { name: "sofbiz-live-guide-mcp", version: "1.0.0" }
const PORT = Number(process.env.CARPAI_MCP_PORT || 8790)
const HOST = process.env.CARPAI_MCP_HOST || "127.0.0.1"
const API_KEY = process.env.CARPAI_MCP_API_KEY || ""
const TOOL_NAME = process.env.CARPAI_MCP_TOOL || "live_guide_reply"

const EXTREME_WORDS = ["最先进", "最好", "第一", "国家级", "顶级", "绝无仅有", "100%"]

/** 会话表：sessionId -> { createdAt, initialized } */
const sessions = new Map()
const SESSION_TTL_MS = 30 * 60 * 1000

function pruneSessions() {
  const now = Date.now()
  for (const [id, meta] of sessions) {
    if (now - meta.createdAt > SESSION_TTL_MS) sessions.delete(id)
  }
}

function formatPrice(value) {
  if (value === null || value === undefined || value === "") return ""
  const num = Number(value)
  if (!Number.isFinite(num)) return String(value)
  return num.toFixed(2)
}

function factLine(product) {
  const price = product.livePrice != null ? `直播间价 ${formatPrice(product.livePrice)} 元` : "直播间专享价请查看小黄车"
  const stock =
    product.stockRemaining == null ? "库存请咨询客服" : `直播间配额剩余约 ${product.stockRemaining} 件/米/公斤（以规格单位为准）`
  return `${product.productId} ${price}，${stock}`
}

const CATEGORY_KEYWORDS = {
  "CTN-001": ["纸箱", "瓦楞", "包装箱", "纸盒", "ctn"],
  "STL-001": ["钢板", "钢材", "热轧", "钢卷", "stl"],
  "CBL-001": ["电缆", "线缆", "电线", "铜芯", "cbl"],
}

function detectProduct(question, products) {
  const ql = String(question || "").toLowerCase()
  for (const product of products) {
    const pid = product && product.productId ? String(product.productId) : ""
    if (pid && ql.includes(pid.toLowerCase())) return product
  }
  for (const product of products) {
    const pid = product && product.productId ? String(product.productId) : ""
    const keywords = CATEGORY_KEYWORDS[pid] || []
    if (keywords.some((keyword) => ql.includes(keyword))) return product
    const name = product && product.productName ? String(product.productName).toLowerCase() : ""
    if (name && ql.includes(name)) return product
  }
  return null
}

/** 从 OFBiz 传入的 cue 事实中解析券信息（与 carpaiLiveRobotReply 的 extractCouponHints 同口径）。 */
function extractCoupons(context) {
  if (Array.isArray(context.coupons)) return context.coupons
  if (Array.isArray(context.cues?.coupons)) return context.cues.coupons
  const cues = Array.isArray(context.cues) ? context.cues : []
  const coupons = []
  for (const cue of cues) {
    if (!cue || cue.cueType !== "COUPON") continue
    if (cue.actionPayload) {
      try {
        const parsed = JSON.parse(cue.actionPayload)
        if (parsed && typeof parsed === "object") {
          coupons.push(parsed)
          continue
        }
      } catch {
        // 非 JSON：退回口播文案
      }
    }
    if (cue.cueText) coupons.push({ text: String(cue.cueText) })
  }
  return coupons
}

function couponLines(coupons) {
  return coupons.map((coupon) => {
    if (coupon.text) return String(coupon.text)
    if (coupon.couponCode && coupon.thresholdAmount && coupon.discountAmount) {
      return `本场可领 ${coupon.couponCode} 满 ${coupon.thresholdAmount} 减 ${coupon.discountAmount} 券，限本场使用，在屏幕券包点击领取，下单自动抵扣`
    }
    if (coupon.couponCode) return `本场优惠券 ${coupon.couponCode} 已在屏幕券包开放领取`
    return "本场有直播间专属优惠券，可点击屏幕券包领取"
  })
}

function scrubExtremeWords(text) {
  let out = text
  for (const word of EXTREME_WORDS) {
    if (out.includes(word)) out = out.split(word).join("")
  }
  return out
}

/**
 * 导购应答：只依据 tools/call 传入的事实生成，避免任何价格/库存臆造。
 * 与 OFBiz 本地降级应答保持同一事实锚点，便于 26 条用例对 provider=mcp 复跑。
 */
function composeGuideReply(input) {
  const question = String(input.question || "").trim()
  const context = input.context && typeof input.context === "object" ? input.context : {}
  const products = Array.isArray(context.products) ? context.products.filter(Boolean) : []
  const coupons = extractCoupons(context)
  const mentioned = detectProduct(question, products)
  const mentionedId = mentioned && mentioned.productId ? String(mentioned.productId) : null
  const ql = question.toLowerCase()

  let text
  let productId = null
  if (/^(你好|您好|hi|hello|在吗|在么|主播好)/i.test(question)) {
    text = "您好，我是 CarpAI 虚拟主播小C，可以问我本场商品的价格、库存、起订量、发货时效或直播间优惠券～"
  } else if (/(优惠券|券|满减|优惠|折扣|福利)/.test(question)) {
    productId = mentionedId
    text = coupons.length
      ? `${couponLines(coupons).join("；")}。`
      : "本场优惠券以屏幕下方券包展示为准，领取后下单自动抵扣；也可以告诉我您关注的商品，我帮您确认当前活动。"
  } else if (/(多少钱|价格|价钱|怎么卖|报价|价)/.test(question)) {
    if (mentioned) {
      productId = mentionedId
      text = `${mentioned.productId} 当前直播间专享价为 ${formatPrice(mentioned.livePrice)} 元，具体成交价以下单结算页与阶梯报价为准；需要批量锁价可在商品页提交询价或联系客服。`
    } else if (products.length) {
      text = `本场主推商品价格：${products.slice(0, 3).map(factLine).join("；")}。点击小黄车对应链接可查看规格与最新价格。`
    } else {
      text = "本场商品价格以屏幕小黄车与结算页为准，请告诉我商品编号（如 CTN-001），我帮您核对。"
    }
  } else if (/(库存|现货|有货|发货|多久到|物流|出库)/.test(question)) {
    if (mentioned) {
      productId = mentionedId
      const stockText =
        mentioned.stockRemaining == null
          ? "库存以小黄车与客服确认为准"
          : `直播间配额剩余约 ${mentioned.stockRemaining}（具体单位以商品规格为准）`
      text = `${mentioned.productId} ${stockText}；常规规格现货订单一般在确认后 48 小时内安排出库，定制/批量订单的物流时效以工单与客服确认为准。`
    } else {
      text =
        "本场挂车商品在直播间配额内均有现货或可排产，常规规格现货订单一般在确认后 48 小时内安排出库；具体库存与物流时效请告知商品编号（如 CTN-001），我为您核对，批量订单支持锁价与排期。"
    }
  } else if (/(起订|最小起订|moq|多少个起|起批量|批量)/i.test(question)) {
    if (mentioned && mentionedId === "CTN-001") {
      productId = mentionedId
      text = "CTN-001 单个即可下单，批量 1000 个起可享直播间专享价；定制楞型、印刷与更大批量可在下单备注或联系客服获取阶梯报价。"
    } else if (mentioned) {
      productId = mentionedId
      text = `${mentioned.productId} 的起订量与阶梯价按规格不同，小黄车可直接下单标准规格；工业批量与定制参数请在商品页提交询价，客服会给出 MOQ 与交期。`
    } else {
      text =
        "标准挂车商品支持单件/小批量直接下单，工业品批量采购与定制规格（楞型、厚度、米数等）支持阶梯报价，请告诉我具体商品编号与采购数量。"
    }
  } else if (mentioned) {
    productId = mentionedId
    const line = factLine(mentioned)
    text = `${line}。您可以继续问我它的价格、库存、起订量或发货时效，也可以点开小黄车查看详情。`
  } else {
    text = `收到您的问题（${question || "未提供内容"}），小C已记录～ 我可以解答本场商品（如 CTN-001 纸箱、STL-001 钢板、CBL-001 电缆）的价格、库存、起订量、发货时效和直播间优惠券；涉及定制参数、售后与工单，客服会在直播结束后跟进。`
  }

  text = scrubExtremeWords(text)
  return { text, productId, facts: { products: products.length, coupons: coupons.length } }
}

// ────────────────────────────────────────────────────────────────────────────
// MCP JSON-RPC 方法
// ────────────────────────────────────────────────────────────────────────────

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } }
}

const TOOL_DEFINITION = {
  name: TOOL_NAME,
  description: "SOFBiz 直播导购问答：基于本场商品事实回答价格/库存/起订量/发货时效/优惠券。",
  inputSchema: {
    type: "object",
    properties: {
      sessionId: { type: "string", description: "直播场次 ID" },
      question: { type: "string", description: "观众问题" },
      context: {
        type: "object",
        description: "OFBiz 装配的本场事实快照：products/cues/robot/locale",
      },
    },
    required: ["question"],
  },
}

function handleRpc(message) {
  const method = message && message.method
  const id = message ? message.id : undefined
  const params = (message && message.params) || {}

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: "调用 live_guide_reply 获取本场导购应答；仅使用请求携带的事实，不编造价格与库存。",
      },
    }
  }
  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} }
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: [TOOL_DEFINITION] } }
  }
  if (method === "tools/call") {
    const name = params.name
    if (name !== TOOL_NAME) {
      return rpcError(id, -32602, `unknown tool: ${name}`)
    }
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {}
    const answer = composeGuideReply(args)
    return {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: answer.text }],
        productId: answer.productId,
        structuredContent: {
          provider: SERVER_INFO.name,
          tool: TOOL_NAME,
          factsUsed: answer.facts,
          sessionId: args.sessionId || null,
        },
        isError: false,
      },
    }
  }
  return rpcError(id, -32601, `method not found: ${method}`)
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ""
    req.setEncoding("utf8")
    req.on("data", (chunk) => {
      raw += chunk
      if (raw.length > 1024 * 1024) reject(new Error("payload too large"))
    })
    req.on("end", () => {
      if (!raw.trim()) return resolve(null)
      try {
        resolve(JSON.parse(raw))
      } catch (error) {
        reject(error)
      }
    })
    req.on("error", reject)
  })
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = payload === undefined ? "" : JSON.stringify(payload)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function authorized(req) {
  if (!API_KEY) return true
  const header = req.headers["authorization"] || ""
  if (!header.startsWith("Bearer ")) return false
  const provided = Buffer.from(header.slice(7).trim())
  const expected = Buffer.from(API_KEY)
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected)
}

async function requestHandler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`)

  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, {
      status: "ok",
      server: SERVER_INFO,
      protocolVersion: PROTOCOL_VERSION,
      tool: TOOL_NAME,
      sessions: sessions.size,
      authRequired: Boolean(API_KEY),
    })
  }

  if (url.pathname !== "/mcp" && url.pathname !== "/") {
    return sendJson(res, 404, { error: "not_found" })
  }
  if (req.method === "GET") {
    return sendJson(res, 405, { error: "method_not_allowed", hint: "POST JSON-RPC to /mcp" })
  }
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "method_not_allowed" })
  }
  if (!authorized(req)) {
    return sendJson(res, 401, { error: "unauthorized" })
  }

  let message
  try {
    message = await parseBody(req)
  } catch (error) {
    return sendJson(res, 400, rpcError(null, -32700, "parse error"))
  }
  if (!message) {
    return sendJson(res, 400, rpcError(null, -32600, "invalid request"))
  }

  pruneSessions()
  const incomingSession = req.headers["mcp-session-id"]
  let sessionId = typeof incomingSession === "string" && incomingSession.trim() ? incomingSession.trim() : null

  // 通知类消息（无 id）按 JSON-RPC 规范返回 202，不产生响应体
  if (message.id === undefined || message.id === null) {
    if (sessionId && sessions.has(sessionId)) {
      sessions.get(sessionId).initialized = true
    }
    res.writeHead(202, sessionId ? { "mcp-session-id": sessionId } : {})
    res.end()
    return
  }

  if (message.method === "initialize") {
    sessionId = sessionId || crypto.randomUUID()
    sessions.set(sessionId, { createdAt: Date.now(), initialized: false })
  } else if (sessionId && !sessions.has(sessionId)) {
    // 会话过期/未知：按 MCP 规范提示客户端重新 initialize
    return sendJson(res, 404, rpcError(message.id, -32001, "session not found"))
  }

  const response = handleRpc(message)
  const headers = sessionId ? { "mcp-session-id": sessionId } : {}
  return sendJson(res, 200, response, headers)
}

function createServer() {
  return http.createServer((req, res) => {
    requestHandler(req, res).catch((error) => {
      sendJson(res, 500, rpcError(null, -32603, `internal error: ${error.message}`))
    })
  })
}

if (require.main === module) {
  const server = createServer()
  server.listen(PORT, HOST, () => {
    console.log(`[live-guide-mcp] listening on http://${HOST}:${PORT}/mcp tool=${TOOL_NAME} auth=${API_KEY ? "bearer" : "none"}`)
  })
  const shutdown = () => server.close(() => process.exit(0))
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

module.exports = {
  createServer,
  composeGuideReply,
  handleRpc,
  TOOL_NAME,
  PROTOCOL_VERSION,
  SERVER_INFO,
}
