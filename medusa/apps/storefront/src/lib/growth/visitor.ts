/**
 * 匿名访客标识、追踪同意状态与归因信息（浏览器端，localStorage/sessionStorage + 同源 cookie）。
 * 不采集任何个人敏感信息；visitorId 仅用于第一方增长统计。
 * cookie 仅用于让服务端 Server Action（加购/下单）在同意后把匿名归因写入 cart metadata。
 */

export const CONSENT_STORAGE_KEY = "sofbiz_growth_consent"
export const VISITOR_STORAGE_KEY = "sofbiz_visitor_id"
export const SESSION_STORAGE_KEY = "sofbiz_growth_session"
export const UTM_STORAGE_KEY = "sofbiz_growth_utm"
export const CLICK_STORAGE_KEY = "sofbiz_growth_click"

export const VISITOR_COOKIE = "sofbiz_visitor_id"
export const SESSION_COOKIE = "sofbiz_growth_session"
export const CONSENT_COOKIE = "sofbiz_growth_consent"
export const ATTR_COOKIE = "sofbiz_growth_attr"

export type ConsentState = "granted" | "denied" | "unknown"

const VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const
export const CLICK_ID_KEYS = ["gclid", "fbclid", "ttclid", "msclkid"] as const
export type ClickIdType = (typeof CLICK_ID_KEYS)[number]
const CLICK_VALUE_PATTERN = /^[A-Za-z0-9_.-]{8,256}$/

function safeGet(storage: "local" | "session", key: string): string | null {
  if (typeof window === "undefined") return null
  try {
    return (storage === "local" ? window.localStorage : window.sessionStorage).getItem(key)
  } catch {
    return null
  }
}

function safeSet(storage: "local" | "session", key: string, value: string): void {
  if (typeof window === "undefined") return
  try {
    (storage === "local" ? window.localStorage : window.sessionStorage).setItem(key, value)
  } catch {
    // 隐私模式下存储不可用时静默降级
  }
}

function safeRemove(storage: "local" | "session", key: string): void {
  if (typeof window === "undefined") return
  try {
    ;(storage === "local" ? window.localStorage : window.sessionStorage).removeItem(key)
  } catch {
    // ignore
  }
}

function writeCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === "undefined") return
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`
  } catch {
    // ignore
  }
}

function clearCookie(name: string): void {
  writeCookie(name, "", 0)
}

export function getConsent(): ConsentState {
  const value = safeGet("local", CONSENT_STORAGE_KEY)
  return value === "granted" || value === "denied" ? value : "unknown"
}

export function setConsent(state: Exclude<ConsentState, "unknown">): void {
  safeSet("local", CONSENT_STORAGE_KEY, state)
  writeCookie(CONSENT_COOKIE, state, 60 * 60 * 24 * 180)
  if (state === "denied") {
    clearCookie(ATTR_COOKIE)
    safeRemove("session", UTM_STORAGE_KEY)
    safeRemove("session", CLICK_STORAGE_KEY)
  }
}

/** 获取或生成匿名访客 ID（32 位十六进制，满足服务端 8-64 位校验） */
export function getVisitorId(): string {
  const existing = safeGet("local", VISITOR_STORAGE_KEY)
  if (existing && VISITOR_PATTERN.test(existing)) {
    writeCookie(VISITOR_COOKIE, existing, 60 * 60 * 24 * 180)
    return existing
  }
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
  const visitorId = generated.slice(0, 32)
  safeSet("local", VISITOR_STORAGE_KEY, visitorId)
  writeCookie(VISITOR_COOKIE, visitorId, 60 * 60 * 24 * 180)
  return visitorId
}

export function getSessionId(): string {
  const existing = safeGet("session", SESSION_STORAGE_KEY)
  if (existing && VISITOR_PATTERN.test(existing)) {
    writeCookie(SESSION_COOKIE, existing, 60 * 60 * 24)
    return existing
  }
  const generated = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  safeSet("session", SESSION_STORAGE_KEY, generated)
  writeCookie(SESSION_COOKIE, generated, 60 * 60 * 24)
  return generated
}

export function readClickIds(): Partial<Record<ClickIdType, string>> | null {
  const raw = safeGet("session", CLICK_STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const result: Partial<Record<ClickIdType, string>> = {}
    for (const key of CLICK_ID_KEYS) {
      const value = (parsed as Record<string, unknown>)[key]
      if (typeof value === "string" && CLICK_VALUE_PATTERN.test(value.trim())) {
        result[key] = value.trim()
      }
    }
    return Object.keys(result).length ? result : null
  } catch {
    return null
  }
}

/**
 * 从当前 URL 捕获 utm_* 与广告点击 ID（gclid/fbclid/ttclid/msclkid），
 * 写入 sessionStorage 与归因 cookie（供服务端加购/下单时写入 cart metadata）。
 * 仅同意后由埋点/下单流程使用；不采集任何个人敏感信息。
 */
export function captureUtmFromLocation(): void {
  if (typeof window === "undefined") return
  const params = new URLSearchParams(window.location.search)
  const capturedUtm: Record<string, string> = {}
  for (const key of UTM_KEYS) {
    const value = params.get(`utm_${key}`)?.trim()
    if (value && value.length <= 128) capturedUtm[key] = value
  }
  const capturedClick: Partial<Record<ClickIdType, string>> = {}
  for (const key of CLICK_ID_KEYS) {
    const value = params.get(key)?.trim()
    if (value && CLICK_VALUE_PATTERN.test(value)) capturedClick[key] = value
  }
  const hasUtm = Object.keys(capturedUtm).length > 0
  const hasClick = Object.keys(capturedClick).length > 0
  if (hasUtm) {
    safeSet("session", UTM_STORAGE_KEY, JSON.stringify(capturedUtm))
  }
  if (hasClick) {
    safeSet("session", CLICK_STORAGE_KEY, JSON.stringify(capturedClick))
  }
  if (!hasUtm && !hasClick) return

  const utm = readUtm()
  const clicks = readClickIds()
  const clickEntry = clicks ? Object.entries(clicks)[0] : undefined
  const attr = {
    visitor_id: getVisitorId(),
    utm: utm ?? undefined,
    click_id_type: clickEntry?.[0],
    click_id_value: clickEntry?.[1],
    landing_path: window.location.pathname.slice(0, 512),
    captured_at: new Date().toISOString(),
  }
  writeCookie(ATTR_COOKIE, JSON.stringify(attr), 60 * 60 * 24 * 30)
}

export function readUtm(): Record<string, string> | null {
  const raw = safeGet("session", UTM_STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    const result: Record<string, string> = {}
    for (const key of UTM_KEYS) {
      const value = (parsed as Record<string, unknown>)[key]
      if (typeof value === "string" && value.trim()) result[key] = value.trim().slice(0, 128)
    }
    return Object.keys(result).length ? result : null
  } catch {
    return null
  }
}
