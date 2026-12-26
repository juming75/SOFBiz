/**
 * 匿名访客标识与追踪同意状态（浏览器端，localStorage/sessionStorage）。
 * 不采集任何个人敏感信息；visitorId 仅用于第一方增长统计。
 */

export const CONSENT_STORAGE_KEY = "sofbiz_growth_consent"
export const VISITOR_STORAGE_KEY = "sofbiz_visitor_id"
export const SESSION_STORAGE_KEY = "sofbiz_growth_session"
export const UTM_STORAGE_KEY = "sofbiz_growth_utm"

export type ConsentState = "granted" | "denied" | "unknown"

const VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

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

export function getConsent(): ConsentState {
  const value = safeGet("local", CONSENT_STORAGE_KEY)
  return value === "granted" || value === "denied" ? value : "unknown"
}

export function setConsent(state: Exclude<ConsentState, "unknown">): void {
  safeSet("local", CONSENT_STORAGE_KEY, state)
}

/** 获取或生成匿名访客 ID（32 位十六进制，满足服务端 8-64 位校验） */
export function getVisitorId(): string {
  const existing = safeGet("local", VISITOR_STORAGE_KEY)
  if (existing && VISITOR_PATTERN.test(existing)) return existing
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
  const visitorId = generated.slice(0, 32)
  safeSet("local", VISITOR_STORAGE_KEY, visitorId)
  return visitorId
}

export function getSessionId(): string {
  const existing = safeGet("session", SESSION_STORAGE_KEY)
  if (existing && VISITOR_PATTERN.test(existing)) return existing
  const generated = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  safeSet("session", SESSION_STORAGE_KEY, generated)
  return generated
}

const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const

/** 从当前 URL 捕获 utm_* 并写入 sessionStorage（同会话内保持） */
export function captureUtmFromLocation(): void {
  if (typeof window === "undefined") return
  const params = new URLSearchParams(window.location.search)
  const captured: Record<string, string> = {}
  for (const key of UTM_KEYS) {
    const value = params.get(`utm_${key}`)?.trim()
    if (value && value.length <= 128) captured[key] = value
  }
  if (Object.keys(captured).length) {
    safeSet("session", UTM_STORAGE_KEY, JSON.stringify(captured))
  }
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
