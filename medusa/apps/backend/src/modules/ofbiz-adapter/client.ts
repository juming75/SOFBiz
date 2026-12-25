import { randomUUID } from 'crypto'
import type {
  ErpEnvelope,
  ErpInventoryAvailability,
  ErpOrderCreateRequest,
  ErpOrderCreateResponse,
  ErpPriceQuote,
  ErpProduct,
} from './types'
import type {
  LiveMessageDto,
  LiveOrderAttributionRequest,
  LiveOrderAttributionResult,
  LiveProductDto,
  LiveReconcileResult,
  LiveRoomDto,
  LiveSessionDto,
} from './live-types'

const REQUEST_TIMEOUT_MS = 5000
const RETRY_DELAYS_MS = [250, 750]

export class OfbizApiError extends Error {
  readonly code: number
  readonly httpStatus: number

  constructor(code: number, message: string, httpStatus: number) {
    super(message)
    this.name = 'OfbizApiError'
    this.code = code
    this.httpStatus = httpStatus
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST'
  path: string
  body?: unknown
  idempotencyKey?: string
}

/**
 * Minimal OFBiz REST client: Basic auth, timeout, retries and envelope unwrapping.
 */
export class OfbizClient {
  private get baseUrl(): string {
    const url = process.env.OFBIZ_REST_URL
    if (!url) {
      throw new OfbizApiError(50001, 'OFBIZ_REST_URL is not configured', 500)
    }
    return url.replace(/\/+$/, '')
  }

  private authHeader(): string {
    const user = process.env.OFBIZ_REST_USER
    const password = process.env.OFBIZ_REST_PASSWORD
    if (!user || !password) {
      throw new OfbizApiError(50001, 'OFBIZ_REST_USER / OFBIZ_REST_PASSWORD are not configured', 500)
    }
    return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
  }

  private async request<T>({ method = 'GET', path, body, idempotencyKey }: RequestOptions): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': 'zh-CN',
      'X-Trace-Id': randomUUID(),
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey
    }

    let attempt = 0
    let authRetried = false
    while (true) {
      headers.Authorization = `Bearer ${await this.getAccessToken(false)}`
      try {
        const response = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (response.status === 401 && !authRetried) {
          authRetried = true
          await this.getAccessToken(true)
          continue
        }
        const payload = await response.json().catch(() => null)
        if (response.status >= 500 && attempt < RETRY_DELAYS_MS.length) {
          await delay(RETRY_DELAYS_MS[attempt])
          attempt += 1
          continue
        }
        return unwrap<T>(payload, response.status)
      } catch (error) {
        if (error instanceof OfbizApiError) {
          throw error
        }
        if (attempt < RETRY_DELAYS_MS.length) {
          await delay(RETRY_DELAYS_MS[attempt])
          attempt += 1
          continue
        }
        throw error instanceof Error
          ? error
          : new OfbizApiError(50001, 'OFBiz request failed', 500)
      }
    }
  }

  private token: { value: string; expiresAt: number } | null = null

  private async getAccessToken(force: boolean): Promise<string> {
    if (!force && this.token && this.token.expiresAt - 60_000 > Date.now()) {
      return this.token.value
    }
    const response = await fetch(`${this.baseUrl}/auth/carpai/token`, {
      method: 'POST',
      headers: {
        Authorization: this.authHeader(),
        Accept: 'application/json',
        'Accept-Language': 'zh-CN',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const payload = await response.json().catch(() => null)
    const data = unwrap<{ access_token: string; expires_in?: number | string }>(payload, response.status)
    if (!data?.access_token) {
      throw new OfbizApiError(50001, 'OFBiz token response missing access_token', response.status)
    }
    const expiresIn = Number(data.expires_in ?? 1800)
    this.token = {
      value: data.access_token,
      expiresAt: Date.now() + expiresIn * 1000,
    }
    return this.token.value
  }

  getProduct(productId: string): Promise<ErpProduct> {
    return this.request<ErpProduct>({
      path: `/carpai/products/${encodeURIComponent(productId)}`,
    })
  }

  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]> {
    const query = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : ''
    return this.request<ErpInventoryAvailability[]>({
      path: `/carpai/inventory/${encodeURIComponent(productId)}${query}`,
    })
  }

  getPrice(productId: string, params: { partyId?: string; quantity?: number } = {}): Promise<ErpPriceQuote> {
    const search = new URLSearchParams()
    if (params.partyId) {
      search.set('partyId', params.partyId)
    }
    if (params.quantity !== undefined) {
      search.set('quantity', String(params.quantity))
    }
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpPriceQuote>({
      path: `/carpai/prices/${encodeURIComponent(productId)}${query}`,
    })
  }

  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse> {
    return this.request<ErpOrderCreateResponse>({
      method: 'POST',
      path: '/carpai/orders',
      body: payload,
      idempotencyKey: payload.channelOrderId,
    })
  }

  // ── M14 直播频道（/carpai/live/*）：管理端代理与订单归因 ──

  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: LiveOrderAttributionRequest
  ): Promise<LiveOrderAttributionResult> {
    return this.request<LiveOrderAttributionResult>({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/attribution`,
      body: payload,
    })
  }

  reconcileLiveCounts(liveSessionId: string): Promise<LiveReconcileResult> {
    return this.request<LiveReconcileResult>({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/reconcile`,
      body: {},
    })
  }

  listLiveRooms(params: { storeId?: string; statusId?: string } = {}): Promise<{ items: LiveRoomDto[]; count: number }> {
    const search = new URLSearchParams()
    if (params.storeId) search.set('storeId', params.storeId)
    if (params.statusId) search.set('statusId', params.statusId)
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request({ path: `/carpai/live/rooms${query}` })
  }

  listLiveSessions(liveRoomId: string): Promise<{ items: LiveSessionDto[]; count: number }> {
    return this.request({
      path: `/carpai/live/rooms/${encodeURIComponent(liveRoomId)}/sessions`,
    })
  }

  startLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.request({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/start`,
      body: {},
    })
  }

  endLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.request({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/end`,
      body: {},
    })
  }

  listLiveMessages(
    liveSessionId: string,
    params: { auditStatusId?: string; limit?: number } = {}
  ): Promise<{ items: LiveMessageDto[]; count: number }> {
    const search = new URLSearchParams()
    if (params.auditStatusId) search.set('auditStatusId', params.auditStatusId)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request({
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/messages${query}`,
    })
  }

  listLiveProducts(liveSessionId: string): Promise<{ items: LiveProductDto[]; count: number }> {
    return this.request({
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/products`,
    })
  }
}

function unwrap<T>(payload: unknown, httpStatus: number): T {
  if (payload && typeof payload === 'object') {
    const body = payload as Record<string, unknown>
    if (typeof body.code === 'number') {
      const envelope = payload as unknown as ErpEnvelope<T>
      if (envelope.code === 0) {
        return envelope.data
      }
      throw new OfbizApiError(envelope.code, envelope.message ?? 'OFBiz business error', httpStatus)
    }
    const legacyStatus = typeof body.statusCode === 'number' ? body.statusCode : httpStatus
    if (legacyStatus >= 200 && legacyStatus < 300) {
      return body.data as T
    }
    const message =
      (typeof body.errorDescription === 'string' && body.errorDescription) ||
      (typeof body.message === 'string' && body.message) ||
      'OFBiz request failed'
    throw new OfbizApiError(legacyStatus, message, legacyStatus)
  }
  if (httpStatus >= 200 && httpStatus < 300) {
    return payload as T
  }
  throw new OfbizApiError(httpStatus, 'OFBiz request failed', httpStatus)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
