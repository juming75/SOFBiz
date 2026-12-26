/**
 * LIVE 频道服务端数据访问层。
 * 仅可在 Server Component / Server Action / Route Handler 中 import。
 * 真实模式（默认，OFBIZ_LIVE_MOCK 未显式为 true）通过服务端 fetch 访问 OFBiz /rest/carpai/live/*，并解包统一信封；
 * mock 模式（显式 OFBIZ_LIVE_MOCK=true）返回本地夹具。
 */
import "server-only"

import { LIVE_MOCK_MODE } from "./config"
import { OFBIZ_REST_BASE } from "./server-config"
import { canAutoRenewOfbizToken, getOfbizServiceToken, invalidateOfbizToken } from "./ofbiz-token"
import {
  mockClickProduct,
  mockGetState,
  mockListRooms,
  mockListSessions,
  mockAppendMessage,
} from "./mock"
import type {
  LiveApiEnvelope,
  LiveMessage,
  LiveRoomListResponse,
  LiveSession,
  LiveSessionState,
} from "./types"

export class LiveApiError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: number | string,
    message: string
  ) {
    super(message)
    this.name = "LiveApiError"
  }
}

async function liveFetch<T>(path: string, init?: RequestInit, authRetried = false): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set("Accept", "application/json")
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  // 令牌自动续期：服务账号换取短期 JWT，到期前主动刷新；静态 OFBIZ_SERVICE_TOKEN 仍兼容
  const token = await getOfbizServiceToken()
  if (token) {
    headers.set("Authorization", `Bearer ${token}`)
  }

  const res = await fetch(`${OFBIZ_REST_BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  })

  // 令牌被提前吊销/时钟偏差导致 401：清缓存重取一次令牌后重试（仅自动续期模式）
  if (res.status === 401 && !authRetried && canAutoRenewOfbizToken()) {
    invalidateOfbizToken()
    return liveFetch<T>(path, init, true)
  }

  let payload: LiveApiEnvelope<T> | null = null
  try {
    payload = (await res.json()) as LiveApiEnvelope<T>
  } catch {
    throw new LiveApiError(res.status, "NON_JSON_RESPONSE", `直播服务返回非 JSON（HTTP ${res.status}）`)
  }

  if (!res.ok || (payload.code !== 0 && payload.code !== undefined)) {
    throw new LiveApiError(
      payload.httpResponseStatus ?? res.status,
      payload.code,
      payload.message || `直播服务请求失败（HTTP ${res.status}）`
    )
  }
  return payload.data
}

export async function listLiveRooms(): Promise<LiveRoomListResponse> {
  if (LIVE_MOCK_MODE) return mockListRooms()
  return liveFetch<LiveRoomListResponse>("/live/rooms")
}

export async function listLiveSessions(
  liveRoomId: string,
  statusId?: string
): Promise<{ items: LiveSession[]; count: number }> {
  if (LIVE_MOCK_MODE) {
    const items = mockListSessions(liveRoomId).filter((s) => !statusId || s.statusId === statusId)
    return { items, count: items.length }
  }
  const qs = statusId ? `?statusId=${encodeURIComponent(statusId)}` : ""
  return liveFetch<{ items: LiveSession[]; count: number }>(
    `/live/rooms/${encodeURIComponent(liveRoomId)}/sessions${qs}`
  )
}

export async function getLiveSessionState(sessionId: string): Promise<LiveSessionState> {
  if (LIVE_MOCK_MODE) return mockGetState(sessionId)
  return liveFetch<LiveSessionState>(`/live/sessions/${encodeURIComponent(sessionId)}/state`)
}

/**
 * 消息列表（SSE 断线重连补拉专用，不依赖 /state 的消息窗口上限）。
 * OFBiz 侧 limit 上限 500，默认仅返回 MSG_VISIBLE。
 */
export async function listLiveMessages(
  sessionId: string,
  params: { limit?: number; auditStatusId?: string; liveMessageId?: string } = {}
): Promise<{ items: LiveMessage[]; count: number; total?: number }> {
  if (LIVE_MOCK_MODE) {
    const state = mockGetState(sessionId)
    const items = params.liveMessageId
      ? (state.messages ?? []).filter((m) => m.liveMessageId === params.liveMessageId)
      : (state.messages ?? []).slice(-(params.limit ?? 500))
    return { items, count: items.length, total: state.messages?.length ?? items.length }
  }
  const search = new URLSearchParams()
  search.set("limit", String(params.limit ?? 500))
  if (params.auditStatusId) search.set("auditStatusId", params.auditStatusId)
  if (params.liveMessageId) search.set("liveMessageId", params.liveMessageId)
  return liveFetch<{ items: LiveMessage[]; count: number; total?: number }>(
    `/live/sessions/${encodeURIComponent(sessionId)}/messages?${search.toString()}`
  )
}

export interface PostLiveMessageInput {
  liveSessionId: string
  content: string
  guestToken?: string | null
  clientIp?: string | null
  roleTypeId?: string
  productId?: string | null
  auditStatusId?: string
  filteredFlag?: string
}

export async function postLiveMessage(input: PostLiveMessageInput): Promise<LiveMessage> {
  if (LIVE_MOCK_MODE) {
    return mockAppendMessage({
      content: input.content,
      guestToken: input.guestToken,
      roleTypeId: input.roleTypeId,
      productId: input.productId,
      auditStatusId: input.auditStatusId,
      filteredFlag: input.filteredFlag,
    })
  }
  return liveFetch<LiveMessage>(
    `/live/sessions/${encodeURIComponent(input.liveSessionId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content: input.content,
        guestToken: input.guestToken ?? undefined,
        clientIp: input.clientIp ?? undefined,
        roleTypeId: input.roleTypeId ?? "VIEWER",
        productId: input.productId ?? undefined,
        auditStatusId: input.auditStatusId ?? undefined,
        filteredFlag: input.filteredFlag ?? undefined,
      }),
    }
  )
}

export async function recordProductClick(liveProductId: string, clientIp?: string | null): Promise<number> {
  if (LIVE_MOCK_MODE) return mockClickProduct(liveProductId)
  const data = await liveFetch<{ clickCount: number }>(
    `/live/products/${encodeURIComponent(liveProductId)}/click`,
    { method: "POST", body: JSON.stringify({ clientIp: clientIp ?? undefined }) }
  )
  return data?.clickCount ?? 0
}

export interface RobotReplyResult {
  liveSessionId: string
  replyMessageId: string
  reply: string
  provider: string
  fallback?: boolean
  fallbackReason?: string | null
  productId?: string | null
}

/**
 * 真实模式统一机器人应答入口（P2-6）：调用 OFBiz carpaiLiveRobotReply，
 * 由服务端单点完成 MCP/本地降级、敏感词过滤、AI 标识与 ROBOT 消息落库。
 * mock 模式不调用此接口（由本地 mock agent 生成）。
 */
export async function robotReply(input: {
  liveSessionId: string
  content: string
  provider?: "auto" | "local" | "mcp"
}): Promise<RobotReplyResult> {
  if (LIVE_MOCK_MODE) throw new Error("mock 模式由本地 agent 生成机器人回复")
  return liveFetch<RobotReplyResult>(
    `/live/sessions/${encodeURIComponent(input.liveSessionId)}/robot/reply`,
    {
      method: "POST",
      body: JSON.stringify({ content: input.content, provider: input.provider ?? "auto" }),
    }
  )
}
