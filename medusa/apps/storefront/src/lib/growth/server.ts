import { cookies } from "next/headers"
import { MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "@/lib/config"
import { authHeaders } from "@/lib/auth"
import { sdk } from "@/lib/medusa"
import {
  ATTR_COOKIE,
  CONSENT_COOKIE,
  CLICK_ID_KEYS,
  SESSION_COOKIE,
  VISITOR_COOKIE,
  type ClickIdType,
} from "./visitor"

/**
 * 服务端读取匿名归因（Server Action 用）。
 * 仅在同意（consent=granted）后返回数据；否则返回空，不采集。
 */
export interface ServerGrowthAttribution {
  consentGranted: boolean
  visitorId: string | null
  sessionId: string | null
  utm: Record<string, string> | null
  clickIdType: ClickIdType | null
  clickIdValue: string | null
  landingPath: string | null
}

const VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const SESSION_PATTERN = /^[A-Za-z0-9_-]{4,64}$/
const CLICK_VALUE_PATTERN = /^[A-Za-z0-9_.-]{8,256}$/
const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const

function emptyAttribution(consentGranted: boolean): ServerGrowthAttribution {
  return {
    consentGranted,
    visitorId: null,
    sessionId: null,
    utm: null,
    clickIdType: null,
    clickIdValue: null,
    landingPath: null,
  }
}

export async function readServerGrowthAttribution(): Promise<ServerGrowthAttribution> {
  const store = await cookies()
  const consentGranted = store.get(CONSENT_COOKIE)?.value === "granted"
  if (!consentGranted) return emptyAttribution(false)

  const result = emptyAttribution(true)
  const visitor = store.get(VISITOR_COOKIE)?.value
  if (visitor && VISITOR_PATTERN.test(visitor)) result.visitorId = visitor
  const session = store.get(SESSION_COOKIE)?.value
  if (session && SESSION_PATTERN.test(session)) result.sessionId = session

  const rawAttr = store.get(ATTR_COOKIE)?.value
  if (rawAttr) {
    try {
      const parsed = JSON.parse(decodeURIComponent(rawAttr)) as Record<string, unknown>
      if (parsed && typeof parsed === "object") {
        const utmRaw = parsed.utm
        if (utmRaw && typeof utmRaw === "object" && !Array.isArray(utmRaw)) {
          const utm: Record<string, string> = {}
          for (const key of UTM_KEYS) {
            const value = (utmRaw as Record<string, unknown>)[key]
            if (typeof value === "string" && value.trim()) utm[key] = value.trim().slice(0, 128)
          }
          if (Object.keys(utm).length) result.utm = utm
        }
        const clickType = parsed.click_id_type
        const clickValue = parsed.click_id_value
        if (
          typeof clickType === "string" &&
          (CLICK_ID_KEYS as readonly string[]).includes(clickType) &&
          typeof clickValue === "string" &&
          CLICK_VALUE_PATTERN.test(clickValue)
        ) {
          result.clickIdType = clickType as ClickIdType
          result.clickIdValue = clickValue
        }
        if (typeof parsed.landing_path === "string" && parsed.landing_path.startsWith("/")) {
          result.landingPath = parsed.landing_path.slice(0, 512)
        }
      }
    } catch {
      // 归因 cookie 非法时忽略，不影响主流程
    }
  }
  if (!result.visitorId) return emptyAttribution(true)
  return result
}

export function buildGrowthCartMetadata(
  attr: ServerGrowthAttribution
): Record<string, unknown> | null {
  if (!attr.consentGranted || !attr.visitorId) return null
  const metadata: Record<string, unknown> = { visitor_id: attr.visitorId }
  if (attr.utm) metadata.growth_utm = attr.utm
  if (attr.clickIdType && attr.clickIdValue) {
    metadata.growth_click_id_type = attr.clickIdType
    metadata.growth_click_id_value = attr.clickIdValue
  }
  if (attr.landingPath) metadata.growth_landing_path = attr.landingPath
  return metadata
}

/**
 * 同意后把匿名归因并入 cart metadata（幂等，失败只告警不阻断加购/下单）。
 * 与直播归因并存：先读取最新 cart.metadata 再合并，避免互相覆盖。
 */
export async function attachGrowthAttributionToCart(
  cartId: string,
  token: string | null
): Promise<void> {
  const attr = await readServerGrowthAttribution()
  const growthMeta = buildGrowthCartMetadata(attr)
  if (!growthMeta) return
  try {
    const { cart } = await sdk.store.cart.retrieve(cartId)
    const metadata = { ...(cart.metadata ?? {}), ...growthMeta }
    await sdk.store.cart.update(cartId, { metadata }, {}, authHeaders(token))
  } catch (error) {
    console.warn(
      `[growth-attribution] attach to cart failed | cart=${cartId}`,
      error instanceof Error ? error.message : String(error)
    )
  }
}

/** 服务端事件上报（加购/结算）：仅同意后发送，失败静默不影响主流程 */
export async function trackServerGrowthEvent(
  eventName: "add_to_cart" | "begin_checkout",
  input: { path?: string; object_id?: string; metadata?: Record<string, string | number> } = {}
): Promise<void> {
  const attr = await readServerGrowthAttribution()
  if (!attr.consentGranted || !attr.visitorId) return
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  }
  if (MEDUSA_PUBLISHABLE_KEY) headers["x-publishable-api-key"] = MEDUSA_PUBLISHABLE_KEY
  const path = (input.path ?? "/").slice(0, 512)
  const event = {
    event_name: eventName,
    visitor_id: attr.visitorId,
    session_id: attr.sessionId ?? undefined,
    path: path.startsWith("/") ? path : "/",
    utm: attr.utm ?? undefined,
    click_ids:
      attr.clickIdType && attr.clickIdValue
        ? { [attr.clickIdType]: attr.clickIdValue }
        : undefined,
    object_id: input.object_id,
    metadata: input.metadata,
    occurred_at: new Date().toISOString(),
  }
  try {
    await fetch(`${MEDUSA_BACKEND_URL}/store/growth/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({ events: [event] }),
      cache: "no-store",
    })
  } catch {
    // 埋点失败不影响页面/下单
  }
}

/** 登录/注册成功后把匿名 visitor 绑定到当前客户（best-effort，不阻断登录） */
export async function linkGrowthIdentity(token: string): Promise<void> {
  try {
    const attr = await readServerGrowthAttribution()
    if (!attr.consentGranted || !attr.visitorId) return
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    }
    if (MEDUSA_PUBLISHABLE_KEY) headers["x-publishable-api-key"] = MEDUSA_PUBLISHABLE_KEY
    await fetch(`${MEDUSA_BACKEND_URL}/store/growth/identity/link`, {
      method: "POST",
      headers,
      body: JSON.stringify({ visitor_id: attr.visitorId }),
      cache: "no-store",
    })
  } catch {
    // 归因绑定失败不影响登录
  }
}
