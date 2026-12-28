import { createHash } from "crypto"
import {
  DEFAULT_GROWTH_SCOPE_ID,
  isPlainObject,
  maskSensitiveText,
  normalizeUtm,
  type NormalizedEventInput,
  type ValidationResult,
} from "./validation"

/**
 * 归因触达/身份缝合/转化的纯函数（无 DB 依赖，便于表驱动单测）。
 * 契约见 contracts/mappings/seller-data.md §2、§7。
 */

export const CLICK_ID_KEYS = ["gclid", "fbclid", "ttclid", "msclkid"] as const
export type ClickIdType = (typeof CLICK_ID_KEYS)[number]

export const CLICK_ID_SOURCE: Record<ClickIdType, string> = {
  gclid: "google",
  fbclid: "facebook",
  ttclid: "tiktok",
  msclkid: "bing",
}

const VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const SESSION_PATTERN = /^[A-Za-z0-9_-]{4,64}$/
const CLICK_VALUE_PATTERN = /^[A-Za-z0-9_.-]{8,256}$/
const SCOPE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const CURRENCY_PATTERN = /^[A-Za-z]{3}$/

export function isValidVisitorId(value: unknown): value is string {
  return typeof value === "string" && VISITOR_PATTERN.test(value)
}

export function isValidScopeId(value: unknown): value is string {
  return typeof value === "string" && SCOPE_ID_PATTERN.test(value)
}

function trimmed(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const text = value.trim()
  return text ? text : undefined
}

export function normalizeReferrerHost(value: unknown): string | null {
  const raw = trimmed(value)
  if (!raw || raw.length > 512) return null
  if (/^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw).hostname.toLowerCase()
    } catch {
      return null
    }
  }
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(raw)) return raw.toLowerCase()
  return null
}

export interface ClickIdPair {
  type: ClickIdType
  value: string
}

/** 点击 ID 白名单校验：未知键忽略；已知键出现但值非法直接拒绝，避免脏数据落库 */
export function validateClickIds(value: unknown): ValidationResult<ClickIdPair | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (!isPlainObject(value)) return { ok: false, message: "click_ids 必须为对象" }
  let picked: ClickIdPair | null = null
  for (const key of CLICK_ID_KEYS) {
    const raw = value[key]
    if (raw === undefined || raw === null || raw === "") continue
    if (typeof raw !== "string") return { ok: false, message: `click_ids.${key} 必须为字符串` }
    const text = raw.trim()
    if (!CLICK_VALUE_PATTERN.test(text)) {
      return { ok: false, message: `click_ids.${key} 格式非法` }
    }
    if (!picked) picked = { type: key, value: text }
  }
  return { ok: true, value: picked }
}

export function deriveAttributionSource(input: {
  utmSource?: string | null
  clickIdType?: string | null
  referrer?: string | null
}): string {
  const utm = trimmed(input.utmSource)
  if (utm) return utm.slice(0, 128)
  const type = trimmed(input.clickIdType)
  if (type && (CLICK_ID_KEYS as readonly string[]).includes(type)) {
    return CLICK_ID_SOURCE[type as ClickIdType]
  }
  const host = normalizeReferrerHost(input.referrer)
  if (host) return host
  return "direct"
}

export interface TouchDedupeParts {
  visitor_id: string
  session_id?: string | null
  landing_path: string
  utm_source?: string | null
  utm_medium?: string | null
  utm_campaign?: string | null
  click_id_type?: string | null
  click_id_value?: string | null
}

/** 触达去重键：同一会话同一落地页同一 UTM/点击 ID 只记一条 */
export function buildTouchDedupeKey(parts: TouchDedupeParts): string {
  const material = [
    parts.visitor_id,
    parts.session_id ?? "",
    parts.landing_path,
    parts.utm_source ?? "",
    parts.utm_medium ?? "",
    parts.utm_campaign ?? "",
    parts.click_id_type ?? "",
    parts.click_id_value ?? "",
  ].join("|")
  return `gt_${createHash("sha256").update(material).digest("hex").slice(0, 32)}`
}

export interface NormalizedTouchInput {
  scope_id: string
  visitor_id: string
  session_id: string | null
  landing_path: string
  referrer: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_term: string | null
  utm_content: string | null
  click_id_type: ClickIdType | null
  click_id_value: string | null
  consent: true
  dedupe_key: string
  occurred_at: Date
}

function normalizeOccurredAt(value: unknown, now: Date): ValidationResult<Date> {
  if (value === undefined || value === null || value === "") return { ok: true, value: now }
  if (typeof value !== "string") return { ok: false, message: "occurred_at 必须为 ISO 时间字符串" }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return { ok: false, message: "occurred_at 格式非法" }
  if (Math.abs(now.getTime() - parsed.getTime()) > 24 * 60 * 60 * 1000) {
    return { ok: false, message: "occurred_at 与服务端时间偏差超过 24 小时" }
  }
  return { ok: true, value: parsed }
}

export function validateTouchInput(
  raw: unknown,
  now: Date = new Date(),
  scopeId: string = DEFAULT_GROWTH_SCOPE_ID
): ValidationResult<NormalizedTouchInput> {
  if (!isPlainObject(raw)) return { ok: false, message: "touch 必须为对象" }
  const visitorId = trimmed(raw.visitor_id)
  if (!visitorId || !VISITOR_PATTERN.test(visitorId)) {
    return { ok: false, message: "visitor_id 格式非法" }
  }
  const path = trimmed(raw.path ?? raw.landing_path)
  if (!path || path.length > 512 || !path.startsWith("/") || /[\s\u0000-\u001f]/.test(path)) {
    return { ok: false, message: "landing_path 必须为以 / 开头的站内路径" }
  }
  let sessionId: string | null = null
  const sessionRaw = trimmed(raw.session_id)
  if (sessionRaw) {
    if (!SESSION_PATTERN.test(sessionRaw)) return { ok: false, message: "session_id 格式非法" }
    sessionId = sessionRaw
  }
  const clickResult = validateClickIds(raw.click_ids)
  if (!clickResult.ok) return clickResult
  const click = clickResult.value
  const utm = normalizeUtm(raw.utm) ?? {}
  const utmField = (key: string): string | null =>
    typeof utm[key] === "string" ? utm[key] : null
  const occurred = normalizeOccurredAt(raw.occurred_at, now)
  if (!occurred.ok) return occurred

  const referrer = normalizeReferrerHost(raw.referrer)
  const landingPath = maskSensitiveText(path)
  const touch: NormalizedTouchInput = {
    scope_id: scopeId,
    visitor_id: visitorId,
    session_id: sessionId,
    landing_path: landingPath,
    referrer,
    utm_source: utmField("source"),
    utm_medium: utmField("medium"),
    utm_campaign: utmField("campaign"),
    utm_term: utmField("term"),
    utm_content: utmField("content"),
    click_id_type: click?.type ?? null,
    click_id_value: click?.value ?? null,
    consent: true,
    dedupe_key: "",
    occurred_at: occurred.value,
  }
  touch.dedupe_key = buildTouchDedupeKey(touch)
  return { ok: true, value: touch }
}

/** 从已通过白名单校验的事件 + 原始 click_ids 构造触达（无 UTM/点击 ID/referrer 时不记触达） */
export function buildTouchFromEvent(
  event: NormalizedEventInput,
  click: ClickIdPair | null
): NormalizedTouchInput | null {
  const hasSignal = Boolean(
    event.utm_source ||
      event.utm_medium ||
      event.utm_campaign ||
      event.referrer ||
      click
  )
  if (!hasSignal) return null
  const touch: NormalizedTouchInput = {
    scope_id: event.scope_id,
    visitor_id: event.visitor_id,
    session_id: event.session_id,
    landing_path: event.path,
    referrer: event.referrer,
    utm_source: event.utm_source,
    utm_medium: event.utm_medium,
    utm_campaign: event.utm_campaign,
    utm_term: event.utm_term,
    utm_content: event.utm_content,
    click_id_type: click?.type ?? null,
    click_id_value: click?.value ?? null,
    consent: true,
    dedupe_key: "",
    occurred_at: event.occurred_at,
  }
  touch.dedupe_key = buildTouchDedupeKey(touch)
  return touch
}

export interface NormalizedIdentityLinkInput {
  scope_id: string
  visitor_id: string | null
  customer_id: string | null
  order_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  link_type: "LOGIN" | "ORDER"
  source: string | null
  idempotency_key: string
  linked_at: Date
}

export function buildLoginIdentityLink(
  visitorId: string,
  customerId: string,
  now: Date = new Date(),
  scopeId: string = DEFAULT_GROWTH_SCOPE_ID
): ValidationResult<NormalizedIdentityLinkInput> {
  if (!isValidVisitorId(visitorId)) return { ok: false, message: "visitor_id 格式非法" }
  const customer = trimmed(customerId)
  if (!customer || customer.length > 128) return { ok: false, message: "customer_id 缺失或非法" }
  return {
    ok: true,
    value: {
      scope_id: scopeId,
      visitor_id: visitorId,
      customer_id: customer,
      order_id: null,
      channel_order_id: null,
      ofbiz_order_id: null,
      link_type: "LOGIN",
      source: "server",
      idempotency_key: `login:${visitorId}:${customer}`,
      linked_at: now,
    },
  }
}

export function buildOrderIdentityLink(input: {
  orderId: string
  visitorId?: string | null
  customerId?: string | null
  channelOrderId?: string | null
  ofbizOrderId?: string | null
  scopeId?: string
  now?: Date
}): ValidationResult<NormalizedIdentityLinkInput> {
  const orderId = trimmed(input.orderId)
  if (!orderId || orderId.length > 128) return { ok: false, message: "order_id 缺失或非法" }
  const visitorId = input.visitorId && isValidVisitorId(input.visitorId) ? input.visitorId : null
  const customerId = trimmed(input.customerId) ?? null
  const scopeId = input.scopeId && isValidScopeId(input.scopeId) ? input.scopeId : DEFAULT_GROWTH_SCOPE_ID
  return {
    ok: true,
    value: {
      scope_id: scopeId,
      visitor_id: visitorId,
      customer_id: customerId && customerId.length <= 128 ? customerId : null,
      order_id: orderId,
      channel_order_id: trimmed(input.channelOrderId) ?? null,
      ofbiz_order_id: trimmed(input.ofbizOrderId) ?? null,
      link_type: "ORDER",
      source: "order.placed",
      idempotency_key: `order:${orderId}`,
      linked_at: input.now ?? new Date(),
    },
  }
}

export function formatMoneyAmount(value: unknown): string | null {
  const num = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(num) || num < 0) return null
  return num.toFixed(2)
}

export interface NormalizedConversionInput {
  scope_id: string
  order_id: string
  visitor_id: string | null
  customer_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  amount: string
  currency_code: string
  item_count: number
  status: string
  refund_amount: string | null
  attribution_source: string | null
  first_touch_id: string | null
  last_touch_id: string | null
  occurred_at: Date
}

export function validateConversionInput(
  raw: unknown,
  now: Date = new Date(),
  scopeId: string = DEFAULT_GROWTH_SCOPE_ID
): ValidationResult<NormalizedConversionInput> {
  if (!isPlainObject(raw)) return { ok: false, message: "conversion 必须为对象" }
  const orderId = trimmed(raw.order_id)
  if (!orderId || orderId.length > 128) return { ok: false, message: "order_id 缺失或非法" }
  const amount = formatMoneyAmount(raw.amount)
  if (amount === null) return { ok: false, message: "amount 必须为非负数值" }
  const currency = trimmed(raw.currency_code)
  if (!currency || !CURRENCY_PATTERN.test(currency)) {
    return { ok: false, message: "currency_code 必须为 3 位字母币种" }
  }
  let itemCount = 0
  if (raw.item_count !== undefined && raw.item_count !== null) {
    const parsed = Math.floor(Number(raw.item_count))
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
      return { ok: false, message: "item_count 必须为非负整数" }
    }
    itemCount = parsed
  }
  let occurredAt = now
  if (raw.occurred_at !== undefined && raw.occurred_at !== null && raw.occurred_at !== "") {
    if (typeof raw.occurred_at !== "string") {
      return { ok: false, message: "occurred_at 必须为 ISO 时间字符串" }
    }
    const parsed = new Date(raw.occurred_at)
    if (Number.isNaN(parsed.getTime())) return { ok: false, message: "occurred_at 格式非法" }
    occurredAt = parsed
  }
  const visitorRaw = trimmed(raw.visitor_id)
  const visitorId = visitorRaw && VISITOR_PATTERN.test(visitorRaw) ? visitorRaw : null
  const refundRaw = raw.refund_amount
  const refundAmount = refundRaw === undefined || refundRaw === null ? null : formatMoneyAmount(refundRaw)
  return {
    ok: true,
    value: {
      scope_id: scopeId,
      order_id: orderId,
      visitor_id: visitorId,
      customer_id: trimmed(raw.customer_id)?.slice(0, 128) ?? null,
      channel_order_id: trimmed(raw.channel_order_id)?.slice(0, 64) ?? null,
      ofbiz_order_id: trimmed(raw.ofbiz_order_id)?.slice(0, 64) ?? null,
      amount,
      currency_code: currency.toLowerCase(),
      item_count: itemCount,
      status: trimmed(raw.status)?.slice(0, 32) ?? "PLACED",
      refund_amount: refundAmount,
      attribution_source: trimmed(raw.attribution_source)?.slice(0, 128) ?? null,
      first_touch_id: trimmed(raw.first_touch_id)?.slice(0, 64) ?? null,
      last_touch_id: trimmed(raw.last_touch_id)?.slice(0, 64) ?? null,
      occurred_at: occurredAt,
    },
  }
}

/** 从订单 metadata 提取归因信息（storefront 在同意后写入 cart metadata，随订单复制） */
export interface OrderMetadataAttribution {
  visitorId: string | null
  utm: Record<string, string> | null
  clickIdType: ClickIdType | null
  clickIdValue: string | null
  landingPath: string | null
}

export function parseOrderMetadataAttribution(
  metadata: Record<string, unknown> | null | undefined
): OrderMetadataAttribution {
  const meta = metadata ?? {}
  const visitorRaw = trimmed(meta.visitor_id)
  const visitorId = visitorRaw && VISITOR_PATTERN.test(visitorRaw) ? visitorRaw : null
  const utmRaw = meta.growth_utm
  const utm = isPlainObject(utmRaw) ? normalizeUtm(utmRaw) : null
  const typeRaw = trimmed(meta.growth_click_id_type)
  const valueRaw = trimmed(meta.growth_click_id_value)
  const clickType =
    typeRaw && (CLICK_ID_KEYS as readonly string[]).includes(typeRaw)
      ? (typeRaw as ClickIdType)
      : null
  const clickValue =
    clickType && valueRaw && CLICK_VALUE_PATTERN.test(valueRaw) ? valueRaw : null
  const landingRaw = trimmed(meta.growth_landing_path)
  const landingPath =
    landingRaw && landingRaw.startsWith("/") && landingRaw.length <= 512 ? landingRaw : null
  return {
    visitorId,
    utm,
    clickIdType: clickValue ? clickType : null,
    clickIdValue: clickValue,
    landingPath,
  }
}
