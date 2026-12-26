/**
 * LIVE 频道基础埋点（T18）：
 * - 事件写入 window.__sofbizLiveEvents（环形缓冲，便于浏览器/自动化验收）
 * - 控制台打印 `[live-track]` + 派发 `sofbiz:live-track` 自定义事件（便于接入任意分析方案）
 * - 默认 POST 到同源 mock 接收端 /api/live/track（结构化日志）；可用 NEXT_PUBLIC_LIVE_TRACK_ENDPOINT 指向真实分析端点，
 *   设为 "off"/"none" 可关闭上报。
 */

export type LiveTrackEventName =
  | "live_view"
  | "live_product_click"
  | "live_add_to_cart"
  | "live_chat_send"
  | "live_order"
  | "live_share"

export interface LiveTrackEvent {
  name: LiveTrackEventName
  ts: string
  payload: Record<string, unknown>
}

declare global {
  interface Window {
    __sofbizLiveEvents?: LiveTrackEvent[]
  }
}

const MAX_BUFFER = 200
const DEFAULT_ENDPOINT = "/api/live/track"

function resolveEndpoint(): string {
  const configured = process.env.NEXT_PUBLIC_LIVE_TRACK_ENDPOINT
  if (configured === "off" || configured === "none") return ""
  return configured?.trim() || DEFAULT_ENDPOINT
}

export function trackLiveEvent(
  name: LiveTrackEventName,
  payload: Record<string, unknown> = {}
): void {
  if (typeof window === "undefined") return
  const event: LiveTrackEvent = { name, ts: new Date().toISOString(), payload }
  if (!window.__sofbizLiveEvents) window.__sofbizLiveEvents = []
  const buffer = window.__sofbizLiveEvents
  buffer.push(event)
  if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER)
  console.info(`[live-track] ${name}`, event.payload)
  window.dispatchEvent(new CustomEvent("sofbiz:live-track", { detail: event }))
  const endpoint = resolveEndpoint()
  if (!endpoint) return
  try {
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    // 埋点失败不影响业务
  }
}

/** 读取分享/邀请来源参数（from / inviter / ref），均截断到 64 字符 */
export function readInviteSource(): { source?: string; inviter?: string; ref?: string } {
  if (typeof window === "undefined") return {}
  const params = new URLSearchParams(window.location.search)
  const pick = (key: string) => {
    const value = params.get(key)?.trim()
    return value ? value.slice(0, 64) : undefined
  }
  return { source: pick("from"), inviter: pick("inviter"), ref: pick("ref") }
}

/** 生成带 sessionId 与邀请来源的分享链接 */
export function buildLiveShareUrl(input: {
  sessionId: string
  inviter?: string | null
  channel?: string
}): string {
  if (typeof window === "undefined") return `/live/${input.sessionId}`
  const url = new URL(`/live/${encodeURIComponent(input.sessionId)}`, window.location.origin)
  url.searchParams.set("from", input.channel ?? "share")
  if (input.inviter) url.searchParams.set("inviter", input.inviter.slice(0, 64))
  return url.toString()
}
