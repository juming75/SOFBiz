/**
 * 增长域（growth）纯校验与脱敏函数。
 * 契约见 contracts/mappings/growth.md；所有函数不依赖数据库，便于表驱动单测。
 */

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; message: string }

/** 未显式指定店铺/卖家范围时的兜底 scope（历史数据与单商户部署均归于此 scope）。 */
export const DEFAULT_GROWTH_SCOPE_ID = "default"

export const CONTENT_TYPES = ["GUIDE", "CASE", "FAQ"] as const
export type ContentType = (typeof CONTENT_TYPES)[number]

export const CONTENT_STATUSES = ["DRAFT", "PUBLISHED"] as const
export type ContentStatus = (typeof CONTENT_STATUSES)[number]

export const RFQ_SOURCES = ["product", "content", "clip", "assistant", "quote"] as const
export type RfqSource = (typeof RFQ_SOURCES)[number]

export const RFQ_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "CLOSED"] as const
export type RfqStatus = (typeof RFQ_STATUSES)[number]

export const CLIP_STATUSES = ["DRAFT", "PUBLISHED"] as const
export type ClipStatus = (typeof CLIP_STATUSES)[number]

export const CLIP_PLATFORMS = ["douyin", "shipinhao", "xiaohongshu", "bilibili", "linkedin", "other"] as const
export type ClipPlatform = (typeof CLIP_PLATFORMS)[number]

export const EVENT_NAMES = [
  "page_view",
  "product_view",
  "search",
  "content_view",
  "rfq_submit",
  "assistant_chat",
  "clip_view",
  "live_view",
  "add_to_cart",
  "begin_checkout",
] as const
export type GrowthEventName = (typeof EVENT_NAMES)[number]

export const EVENT_OBJECT_TYPES = ["product", "content", "clip", "live", "rfq", "assistant"] as const

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,79}$/
const VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const SESSION_PATTERN = /^[A-Za-z0-9_-]{4,64}$/
const PHONE_PATTERN = /^[0-9+\-\s()]{6,20}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function boundedString(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) return null
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) return undefined
  return trimmed
}

function integerValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value)) return value
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value.trim())
  return undefined
}

function stringArray(
  value: unknown,
  options: { maxItems: number; maxLen: number; stripPrefix?: string }
): string[] | undefined | null {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value)) return undefined
  if (value.length > options.maxItems) return undefined
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== "string") return undefined
    let trimmed = item.trim()
    if (options.stripPrefix && trimmed.startsWith(options.stripPrefix)) {
      trimmed = trimmed.slice(options.stripPrefix.length).trim()
    }
    if (!trimmed || trimmed.length > options.maxLen) return undefined
    if (!result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

/** URL 白名单：仅 http(s):// 或站内绝对路径（以单个 / 开头），拒绝 javascript: 等协议 */
export function isAllowedUrl(value: unknown): boolean {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 1024) return false
  if (/[\s\u0000-\u001f]/.test(trimmed)) return false
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//")
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return parsed.protocol === "http:" || parsed.protocol === "https:"
    } catch {
      return false
    }
  }
  return false
}

export function maskPhone(value: string): string {
  const digits = value.replace(/\s+/g, "")
  if (/^1[3-9]\d{9}$/.test(digits)) {
    return `${digits.slice(0, 3)}****${digits.slice(7)}`
  }
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}****${digits.slice(-3)}`
  }
  return "***"
}

export function maskEmail(value: string): string {
  const trimmed = value.trim()
  const at = trimmed.indexOf("@")
  if (at <= 0) return "***"
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1)
  const head = local.slice(0, 1)
  return `${head}***@${domain}`
}

/** R-07 口径：手机号、身份证号（及邮箱）在落库/返回前掩码 */
export function maskSensitiveText(text: string): string {
  return text
    .replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, "$1****$2")
    .replace(/(?<!\d)(\d{6})\d{8}(\d{3}[\dXx])(?!\d)/g, "$1********$2")
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "$1***@$2")
}

export interface NormalizedRfqInput {
  scope_id: string
  name: string
  phone: string | null
  email: string | null
  company: string | null
  message: string
  items: Array<{ product_id?: string; title?: string; quantity?: number; note?: string }> | null
  delivery_date: string | null
  source: RfqSource
  source_ref: string | null
  consent: true
  utm: Record<string, string> | null
  visitor_id: string | null
}

const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const

export function normalizeUtm(value: unknown): Record<string, string> | null {
  if (!isPlainObject(value)) return null
  const result: Record<string, string> = {}
  for (const key of UTM_KEYS) {
    const raw = value[key]
    if (typeof raw !== "string") continue
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > 128) continue
    result[key] = trimmed
  }
  return Object.keys(result).length ? result : null
}

export function validateRfqInput(body: unknown, scopeId: string = DEFAULT_GROWTH_SCOPE_ID): ValidationResult<NormalizedRfqInput> {
  if (!isPlainObject(body)) return { ok: false, message: "请求体必须是 JSON 对象" }

  const name = trimmedString(body.name)
  if (!name || name.length < 2 || name.length > 64) {
    return { ok: false, message: "name 必填，长度 2-64" }
  }

  const phoneRaw = boundedString(body.phone, 32)
  if (phoneRaw === undefined) return { ok: false, message: "phone 格式非法" }
  if (phoneRaw && !PHONE_PATTERN.test(phoneRaw)) {
    return { ok: false, message: "phone 格式非法" }
  }

  const emailRaw = boundedString(body.email, 128)
  if (emailRaw === undefined) return { ok: false, message: "email 格式非法" }
  if (emailRaw && !EMAIL_PATTERN.test(emailRaw)) {
    return { ok: false, message: "email 格式非法" }
  }
  if (!phoneRaw && !emailRaw) {
    return { ok: false, message: "phone 与 email 至少填写一项" }
  }

  const company = boundedString(body.company, 128)
  if (company === undefined) return { ok: false, message: "company 长度不能超过 128" }

  const message = trimmedString(body.message)
  if (!message || message.length < 5 || message.length > 2000) {
    return { ok: false, message: "message 必填，长度 5-2000" }
  }

  let items: NormalizedRfqInput["items"] = null
  if (body.items !== undefined && body.items !== null) {
    if (!Array.isArray(body.items) || body.items.length > 20) {
      return { ok: false, message: "items 必须为数组且不超过 20 项" }
    }
    const normalizedItems: NonNullable<NormalizedRfqInput["items"]> = []
    for (const rawItem of body.items) {
      if (!isPlainObject(rawItem)) return { ok: false, message: "items 每项必须为对象" }
      const productId = boundedString(rawItem.product_id, 128)
      const title = boundedString(rawItem.title, 160)
      const note = boundedString(rawItem.note, 256)
      if (productId === undefined || title === undefined || note === undefined) {
        return { ok: false, message: "items 字段长度超限" }
      }
      if (!productId && !title) {
        return { ok: false, message: "items 每项至少提供 product_id 或 title" }
      }
      const item: { product_id?: string; title?: string; quantity?: number; note?: string } = {}
      if (productId) item.product_id = productId
      if (title) item.title = title
      if (rawItem.quantity !== undefined && rawItem.quantity !== null && rawItem.quantity !== "") {
        const quantity = integerValue(rawItem.quantity)
        if (quantity === undefined || quantity <= 0 || quantity > 1_000_000_000) {
          return { ok: false, message: "items.quantity 必须为正整数" }
        }
        item.quantity = quantity
      }
      if (note) item.note = note
      normalizedItems.push(item)
    }
    items = normalizedItems
  }

  const deliveryDate = boundedString(body.delivery_date, 64)
  if (deliveryDate === undefined) return { ok: false, message: "delivery_date 长度不能超过 64" }
  if (deliveryDate && DATE_PATTERN.test(deliveryDate)) {
    const parsed = new Date(`${deliveryDate}T00:00:00Z`)
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, message: "delivery_date 日期非法" }
    }
  }

  const sourceRaw = trimmedString(body.source) ?? "quote"
  if (!(RFQ_SOURCES as readonly string[]).includes(sourceRaw)) {
    return { ok: false, message: "source 必须为 product/content/clip/assistant/quote" }
  }
  const source = sourceRaw as RfqSource

  const sourceRef = boundedString(body.source_ref, 128)
  if (sourceRef === undefined) return { ok: false, message: "source_ref 长度不能超过 128" }

  if (body.consent !== true) {
    return { ok: false, message: "需勾选同意隐私说明（consent=true）" }
  }

  const visitorRaw = trimmedString(body.visitor_id)
  if (visitorRaw && !VISITOR_PATTERN.test(visitorRaw)) {
    return { ok: false, message: "visitor_id 格式非法" }
  }

  return {
    ok: true,
    value: {
      scope_id: scopeId,
      name,
      phone: phoneRaw ?? null,
      email: emailRaw ?? null,
      company: company ?? null,
      message,
      items,
      delivery_date: deliveryDate ?? null,
      source,
      source_ref: sourceRef ?? null,
      consent: true,
      utm: normalizeUtm(body.utm),
      visitor_id: visitorRaw ?? null,
    },
  }
}

const RFQ_TRANSITIONS: Record<RfqStatus, RfqStatus[]> = {
  NEW: ["CONTACTED", "CLOSED"],
  CONTACTED: ["QUALIFIED", "CLOSED"],
  QUALIFIED: ["CLOSED"],
  CLOSED: [],
}

export function isRfqStatus(value: unknown): value is RfqStatus {
  return typeof value === "string" && (RFQ_STATUSES as readonly string[]).includes(value)
}

/** 状态机：NEW→CONTACTED→QUALIFIED→CLOSED，且 NEW/CONTACTED/QUALIFIED 可直接 CLOSED；同状态视为幂等 */
export function canTransitionRfq(from: RfqStatus, to: RfqStatus): boolean {
  if (from === to) return true
  return RFQ_TRANSITIONS[from].includes(to)
}

export interface NormalizedContentInput {
  slug: string
  type: ContentType
  title: string
  excerpt: string | null
  body: string
  status: ContentStatus
  seo_title: string | null
  seo_description: string | null
  keywords: string[] | null
  related_product_ids: string[] | null
  faq: Array<{ question: string; answer: string }> | null
  published_at?: Date | null
}

export function normalizeSlug(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const slug = value.trim().toLowerCase()
  return SLUG_PATTERN.test(slug) ? slug : undefined
}

export function validateContentInput(body: unknown): ValidationResult<NormalizedContentInput> {
  if (!isPlainObject(body)) return { ok: false, message: "请求体必须是 JSON 对象" }

  const slug = normalizeSlug(body.slug)
  if (!slug) return { ok: false, message: "slug 必填，需为 2-80 位小写字母/数字/连字符" }

  const typeRaw = trimmedString(body.type)
  if (!typeRaw || !(CONTENT_TYPES as readonly string[]).includes(typeRaw)) {
    return { ok: false, message: "type 必须为 GUIDE/CASE/FAQ" }
  }

  const title = trimmedString(body.title)
  if (!title || title.length > 160) return { ok: false, message: "title 必填，长度 1-160" }

  const bodyText = typeof body.body === "string" ? body.body.trim() : ""
  if (!bodyText || bodyText.length > 20000) {
    return { ok: false, message: "body 必填，长度 1-20000" }
  }

  const excerpt = boundedString(body.excerpt, 300)
  if (excerpt === undefined) return { ok: false, message: "excerpt 长度不能超过 300" }

  const statusRaw = trimmedString(body.status) ?? "DRAFT"
  if (!(CONTENT_STATUSES as readonly string[]).includes(statusRaw)) {
    return { ok: false, message: "status 必须为 DRAFT/PUBLISHED" }
  }
  const status = statusRaw as ContentStatus

  const seoTitle = boundedString(body.seo_title, 160)
  if (seoTitle === undefined) return { ok: false, message: "seo_title 长度不能超过 160" }
  const seoDescription = boundedString(body.seo_description, 300)
  if (seoDescription === undefined) return { ok: false, message: "seo_description 长度不能超过 300" }

  const keywords = stringArray(body.keywords, { maxItems: 20, maxLen: 64 })
  if (keywords === undefined) return { ok: false, message: "keywords 必须为字符串数组且不超过 20 项" }
  const relatedProductIds = stringArray(body.related_product_ids, { maxItems: 20, maxLen: 128 })
  if (relatedProductIds === undefined) {
    return { ok: false, message: "related_product_ids 必须为字符串数组且不超过 20 项" }
  }

  let faq: NormalizedContentInput["faq"] = null
  if (body.faq !== undefined && body.faq !== null) {
    if (!Array.isArray(body.faq) || body.faq.length > 30) {
      return { ok: false, message: "faq 必须为数组且不超过 30 项" }
    }
    faq = []
    for (const rawFaq of body.faq) {
      if (!isPlainObject(rawFaq)) return { ok: false, message: "faq 每项必须为对象" }
      const question = trimmedString(rawFaq.question)
      const answer = trimmedString(rawFaq.answer)
      if (!question || question.length > 200 || !answer || answer.length > 2000) {
        return { ok: false, message: "faq 每项需包含 question(≤200) 与 answer(≤2000)" }
      }
      faq.push({ question, answer })
    }
  }

  return {
    ok: true,
    value: {
      slug,
      type: typeRaw as ContentType,
      title,
      excerpt: excerpt ?? null,
      body: bodyText,
      status,
      seo_title: seoTitle ?? null,
      seo_description: seoDescription ?? null,
      keywords: keywords ?? null,
      related_product_ids: relatedProductIds ?? null,
      faq,
    },
  }
}

export interface NormalizedClipInput {
  live_session_id: string
  title: string
  caption: string | null
  hashtags: string[] | null
  start_sec: number
  end_sec: number
  recording_url: string
  cover_url: string | null
  platforms: ClipPlatform[] | null
  product_ids: string[] | null
  status: ClipStatus
}

export function validateClipInput(body: unknown): ValidationResult<NormalizedClipInput> {
  if (!isPlainObject(body)) return { ok: false, message: "请求体必须是 JSON 对象" }

  const liveSessionId = boundedString(body.live_session_id, 128)
  if (!liveSessionId) return { ok: false, message: "live_session_id 必填" }

  const title = trimmedString(body.title)
  if (!title || title.length > 160) return { ok: false, message: "title 必填，长度 1-160" }

  const caption = boundedString(body.caption, 2000)
  if (caption === undefined) return { ok: false, message: "caption 长度不能超过 2000" }

  const hashtags = stringArray(body.hashtags, { maxItems: 20, maxLen: 64, stripPrefix: "#" })
  if (hashtags === undefined) return { ok: false, message: "hashtags 必须为字符串数组且不超过 20 项" }

  const startSec = integerValue(body.start_sec)
  if (startSec === undefined || startSec < 0) {
    return { ok: false, message: "start_sec 必须为 >=0 的整数" }
  }
  const endSec = integerValue(body.end_sec)
  if (endSec === undefined || endSec <= startSec) {
    return { ok: false, message: "end_sec 必须为大于 start_sec 的整数" }
  }

  if (!isAllowedUrl(body.recording_url)) {
    return { ok: false, message: "recording_url 仅允许 http(s):// 或站内绝对路径" }
  }
  const recordingUrl = String(body.recording_url).trim()

  let coverUrl: string | null = null
  if (body.cover_url !== undefined && body.cover_url !== null && body.cover_url !== "") {
    if (!isAllowedUrl(body.cover_url)) {
      return { ok: false, message: "cover_url 仅允许 http(s):// 或站内绝对路径" }
    }
    coverUrl = String(body.cover_url).trim()
  }

  let platforms: ClipPlatform[] | null = null
  if (body.platforms !== undefined && body.platforms !== null) {
    if (!Array.isArray(body.platforms) || body.platforms.length > 8) {
      return { ok: false, message: "platforms 必须为数组且不超过 8 项" }
    }
    platforms = []
    for (const raw of body.platforms) {
      if (typeof raw !== "string" || !(CLIP_PLATFORMS as readonly string[]).includes(raw)) {
        return { ok: false, message: `platforms 仅允许 ${CLIP_PLATFORMS.join("/")}` }
      }
      if (!platforms.includes(raw as ClipPlatform)) platforms.push(raw as ClipPlatform)
    }
  }

  const productIds = stringArray(body.product_ids, { maxItems: 20, maxLen: 128 })
  if (productIds === undefined) {
    return { ok: false, message: "product_ids 必须为字符串数组且不超过 20 项" }
  }

  const statusRaw = trimmedString(body.status) ?? "DRAFT"
  if (!(CLIP_STATUSES as readonly string[]).includes(statusRaw)) {
    return { ok: false, message: "status 必须为 DRAFT/PUBLISHED" }
  }

  return {
    ok: true,
    value: {
      live_session_id: liveSessionId,
      title,
      caption: caption ?? null,
      hashtags: hashtags ?? null,
      start_sec: startSec,
      end_sec: endSec,
      recording_url: recordingUrl,
      cover_url: coverUrl,
      platforms: platforms ?? null,
      product_ids: productIds ?? null,
      status: statusRaw as ClipStatus,
    },
  }
}

const METADATA_KEYS = new Set([
  "query",
  "duration_ms",
  "position",
  "result_count",
  "type",
  "product_id",
  "variant_id",
  "quantity",
  "content_id",
  "clip_id",
  "live_session_id",
  "source",
])

const SENSITIVE_METADATA_KEY = /(phone|mobile|email|mail|idcard|identity|password|passwd|token|cookie|authorization|secret|name)/i

/** 事件 metadata 白名单 + 敏感键/敏感值剥离（不允许明文联系方式/证件） */
export function sanitizeEventMetadata(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) return null
  const result: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (!METADATA_KEYS.has(key)) continue
    if (SENSITIVE_METADATA_KEY.test(key)) continue
    if (key === "duration_ms" || key === "position" || key === "result_count" || key === "quantity") {
      const num = integerValue(raw)
      if (num === undefined) continue
      if (key === "duration_ms" && (num < 0 || num > 3_600_000)) continue
      if (key === "quantity" && (num < 1 || num > 1_000_000_000)) continue
      result[key] = num
      continue
    }
    if (typeof raw === "string") {
      const trimmed = raw.trim()
      if (!trimmed || trimmed.length > 128) continue
      // 含手机号/邮箱/身份证形态的值直接丢弃
      if (maskSensitiveText(trimmed) !== trimmed) continue
      result[key] = trimmed
    }
  }
  return Object.keys(result).length ? result : null
}

export interface NormalizedEventInput {
  scope_id: string
  event_name: GrowthEventName
  visitor_id: string
  session_id: string | null
  path: string
  referrer: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_term: string | null
  utm_content: string | null
  object_type: string | null
  object_id: string | null
  metadata: Record<string, unknown> | null
  occurred_at: Date
}

export function validateEventInput(
  raw: unknown,
  now: Date = new Date(),
  scopeId: string = DEFAULT_GROWTH_SCOPE_ID
): ValidationResult<NormalizedEventInput> {
  if (!isPlainObject(raw)) return { ok: false, message: "事件必须为对象" }

  const eventName = trimmedString(raw.event_name)
  if (!eventName || !(EVENT_NAMES as readonly string[]).includes(eventName)) {
    return { ok: false, message: "event_name 不在白名单内" }
  }

  const visitorId = trimmedString(raw.visitor_id)
  if (!visitorId || !VISITOR_PATTERN.test(visitorId)) {
    return { ok: false, message: "visitor_id 格式非法" }
  }

  const path = trimmedString(raw.path)
  if (!path || path.length > 512 || !path.startsWith("/") || /[\s\u0000-\u001f]/.test(path)) {
    return { ok: false, message: "path 必须为以 / 开头的站内路径" }
  }

  let sessionId: string | null = null
  const sessionRaw = trimmedString(raw.session_id)
  if (sessionRaw) {
    if (!SESSION_PATTERN.test(sessionRaw)) return { ok: false, message: "session_id 格式非法" }
    sessionId = sessionRaw
  }

  let referrer: string | null = null
  const referrerRaw = trimmedString(raw.referrer)
  if (referrerRaw && referrerRaw.length <= 512) {
    if (/^https?:\/\//i.test(referrerRaw)) {
      try {
        const parsed = new URL(referrerRaw)
        referrer = parsed.origin
      } catch {
        referrer = null
      }
    } else if (/^[a-z0-9.-]+(:\d+)?$/i.test(referrerRaw)) {
      referrer = referrerRaw
    }
  }

  let objectType: string | null = null
  const objectTypeRaw = trimmedString(raw.object_type)
  if (objectTypeRaw && (EVENT_OBJECT_TYPES as readonly string[]).includes(objectTypeRaw)) {
    objectType = objectTypeRaw
  }
  const objectId = boundedString(raw.object_id, 128)
  if (objectId === undefined) return { ok: false, message: "object_id 长度不能超过 128" }

  const utm = normalizeUtm(raw.utm) ?? {}
  const utmField = (key: string): string | null => (typeof utm[key] === "string" ? utm[key] : null)

  let occurredAt = now
  if (raw.occurred_at !== undefined && raw.occurred_at !== null && raw.occurred_at !== "") {
    if (typeof raw.occurred_at !== "string") return { ok: false, message: "occurred_at 必须为 ISO 时间字符串" }
    const parsed = new Date(raw.occurred_at)
    if (Number.isNaN(parsed.getTime())) return { ok: false, message: "occurred_at 格式非法" }
    if (Math.abs(now.getTime() - parsed.getTime()) > 24 * 60 * 60 * 1000) {
      return { ok: false, message: "occurred_at 与服务端时间偏差超过 24 小时" }
    }
    occurredAt = parsed
  }

  return {
    ok: true,
    value: {
      scope_id: scopeId,
      event_name: eventName as GrowthEventName,
      visitor_id: visitorId,
      session_id: sessionId,
      path: maskSensitiveText(path),
      referrer,
      utm_source: utmField("source"),
      utm_medium: utmField("medium"),
      utm_campaign: utmField("campaign"),
      utm_term: utmField("term"),
      utm_content: utmField("content"),
      object_type: objectType,
      object_id: objectId ?? null,
      metadata: sanitizeEventMetadata(raw.metadata),
      occurred_at: occurredAt,
    },
  }
}

export function validateVisitorId(value: unknown): string | undefined {
  const trimmed = trimmedString(value)
  if (!trimmed || !VISITOR_PATTERN.test(trimmed)) return undefined
  return trimmed
}

export function validateAssistantMessage(value: unknown): string | undefined {
  const trimmed = trimmedString(value)
  if (!trimmed || trimmed.length > 1000) return undefined
  return trimmed
}

export function validateAssistantContext(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) return null
  const result: Record<string, unknown> = {}
  const path = boundedString(value.path, 512)
  if (path && path.startsWith("/")) result.path = path
  const productId = boundedString(value.product_id, 128)
  if (productId) result.product_id = productId
  const source = boundedString(value.source, 32)
  if (source && /^[A-Za-z0-9_-]+$/.test(source)) result.source = source
  return Object.keys(result).length ? result : null
}
