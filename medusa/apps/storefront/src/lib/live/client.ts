/**
 * LIVE 频道服务端数据访问层。
 * 仅可在 Server Component / Server Action / Route Handler 中 import。
 * mock 模式（默认，OFBIZ_LIVE_MOCK!="false"）返回本地夹具；
 * 真实模式通过服务端 fetch 访问 OFBiz /rest/carpai/live/*，并解包统一信封。
 */
import "server-only"

import { LIVE_MOCK_MODE } from "./config"
import { OFBIZ_REST_BASE, OFBIZ_SERVICE_TOKEN } from "./server-config"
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

async function liveFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set("Accept", "application/json")
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  if (OFBIZ_SERVICE_TOKEN) {
    headers.set("Authorization", `Bearer ${OFBIZ_SERVICE_TOKEN}`)
  }

  const res = await fetch(`${OFBIZ_REST_BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  })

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

export interface PostLiveMessageInput {
  liveSessionId: string
  content: string
  guestToken?: string | null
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
        roleTypeId: input.roleTypeId ?? "VIEWER",
        productId: input.productId ?? undefined,
        auditStatusId: input.auditStatusId ?? undefined,
        filteredFlag: input.filteredFlag ?? undefined,
      }),
    }
  )
}

export async function recordProductClick(liveProductId: string): Promise<number> {
  if (LIVE_MOCK_MODE) return mockClickProduct(liveProductId)
  const data = await liveFetch<{ clickCount: number }>(
    `/live/products/${encodeURIComponent(liveProductId)}/click`,
    { method: "POST", body: "{}" }
  )
  return data?.clickCount ?? 0
}
