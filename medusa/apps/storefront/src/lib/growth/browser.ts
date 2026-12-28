/**
 * 增长域浏览器端 API 封装（Store API + publishable key）。
 * 仅提交匿名访客 ID、路径与白名单事件字段，不发送个人敏感信息。
 */

import {
  captureUtmFromLocation,
  getConsent,
  getSessionId,
  getVisitorId,
  readClickIds,
  readUtm,
} from "./visitor"

export class GrowthClientError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
    this.name = "GrowthClientError"
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  }

  // 走同源 Next 代理（服务端注入 publishable key），避免 Medusa STORE_CORS 拦截浏览器请求
  const res = await fetch(`/api/growth${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    credentials: "omit",
  })
  const text = await res.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text) as unknown
    } catch {
      payload = null
    }
  }
  if (!res.ok) {
    const message =
      payload && typeof payload === "object" && typeof (payload as { message?: unknown }).message === "string"
        ? String((payload as { message?: string }).message)
        : `请求失败（HTTP ${res.status}）`
    throw new GrowthClientError(res.status, message)
  }
  return (payload ?? {}) as T
}

export interface RfqSubmitInput {
  name: string
  phone?: string
  email?: string
  company?: string
  message: string
  items?: Array<{ product_id?: string; title?: string; quantity?: number }>
  delivery_date?: string
  source?: "product" | "content" | "clip" | "assistant" | "quote"
  source_ref?: string
  consent: true
}

export interface RfqSubmitResult {
  id: string
  reference: string
  status: string
  created_at: string
  deduplicated?: boolean
}

/** 提交询价线索（仅线索，不生成报价单/订单） */
export async function submitRfq(input: RfqSubmitInput): Promise<RfqSubmitResult> {
  return post<RfqSubmitResult>("/rfq", {
    ...input,
    visitor_id: getVisitorId(),
    utm: readUtm() ?? undefined,
  })
}

export type GrowthEventName =
  | "page_view"
  | "product_view"
  | "search"
  | "content_view"
  | "rfq_submit"
  | "assistant_chat"
  | "clip_view"
  | "live_view"
  | "add_to_cart"
  | "begin_checkout"

export interface TrackEventInput {
  event_name: GrowthEventName
  object_type?: "product" | "content" | "clip" | "live" | "rfq" | "assistant"
  object_id?: string | null
  path?: string
  metadata?: Record<string, string | number>
}

/** 第一方事件上报：非必要追踪仅在同意后发送；不抛错阻塞页面 */
export function trackGrowthEvent(input: TrackEventInput): void {
  if (typeof window === "undefined") return
  if (getConsent() !== "granted") return
  captureUtmFromLocation()
  const path = input.path ?? window.location.pathname
  if (!path.startsWith("/")) return
  const event = {
    event_name: input.event_name,
    visitor_id: getVisitorId(),
    session_id: getSessionId(),
    path: path.slice(0, 512),
    referrer: document.referrer ? document.referrer.slice(0, 512) : undefined,
    utm: readUtm() ?? undefined,
    click_ids: readClickIds() ?? undefined,
    object_type: input.object_type,
    object_id: input.object_id ?? undefined,
    metadata: input.metadata,
    occurred_at: new Date().toISOString(),
  }
  void post("/events", { events: [event] }).catch(() => {
    // 埋点失败不影响页面
  })
}

export interface AssistantChatInput {
  message: string
  conversation_id?: string
  context?: { path?: string; product_id?: string; source?: string }
}

export interface AssistantChatResult {
  conversation_id: string
  provider: "local" | "mcp" | string
  degraded: boolean
  ai_generated: boolean
  ai_label: string
  message: {
    id: string
    role: "ASSISTANT"
    content: string
    provider: string
    model: string | null
    latency_ms: number | null
    ai_generated: boolean
    ai_label: string | null
  }
  suggested_actions?: Array<{ type: string; href: string; label: string }>
}

/** 助手对话：服务端固定本地 provider 时不得伪造 mcp */
export async function chatWithAssistant(input: AssistantChatInput): Promise<AssistantChatResult> {
  return post<AssistantChatResult>("/assistant/chat", {
    ...input,
    visitor_id: getVisitorId(),
  })
}
