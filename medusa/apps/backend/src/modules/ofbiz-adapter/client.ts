import { randomUUID } from 'crypto'
import type {
  ErpChannelAllocationCreateRequest,
  ErpChannelAllocationDocument,
  ErpChannelAllocationList,
  ErpChannelAllocationReleaseRequest,
  ErpChannelInventoryResponse,
  ErpChannelReconcileResponse,
  ErpUnifiedAccountsResponse,
  ErpEnvelope,
  ErpInventoryAvailability,
  ErpInventoryTransferRequest,
  ErpInventoryTransferResult,
  ErpOrderCreateRequest,
  ErpOrderCreateResponse,
  ErpPriceException,
  ErpPriceExceptionRequest,
  ErpPriceGuardRequest,
  ErpPriceGuardResult,
  ErpPriceQuote,
  ErpProduct,
  ErpProductCost,
  ErpReturnReceiptRequest,
  ErpReturnReceiptResult,
  ErpSalesDeductionDocument,
} from './types'
import type {
  LiveCheckoutValidateRequest,
  LiveCheckoutValidateResult,
  LiveCouponGrantDto,
  LiveCueDto,
  LiveMessageDto,
  LiveOrderAttributionRequest,
  LiveOrderAttributionResult,
  LiveOverviewAnalytics,
  LiveProductDto,
  LiveReconcileResult,
  LiveRobotConfigDto,
  LiveRoomDto,
  LiveSessionAnalytics,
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
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  idempotencyKey?: string
  timeoutMs?: number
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

  private async request<T>({
    method = 'GET',
    path,
    body,
    idempotencyKey,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: RequestOptions): Promise<T> {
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
          signal: AbortSignal.timeout(timeoutMs),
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

  // ── SOFBiz 统一登录收敛（Phase 2）：OFBiz ↔ Medusa 身份绑定 ──

  bindMedusaIdentity(payload: {
    userLoginId: string
    medusaUserId: string
  }): Promise<{
    identityId: string
    userLoginId: string
    partyId?: string
    roleTypeId: string
    medusaUserId: string
  }> {
    return this.request({
      method: 'POST',
      path: '/carpai/auth/bind-medusa',
      body: payload,
    })
  }

  getOrderInventoryDeduction(orderId: string): Promise<ErpSalesDeductionDocument> {
    return this.request<ErpSalesDeductionDocument>({
      path: `/carpai/orders/${encodeURIComponent(orderId)}/inventory-deduction`,
    })
  }

  deductOrderInventory(orderId: string): Promise<ErpSalesDeductionDocument> {
    return this.request<ErpSalesDeductionDocument>({
      method: 'POST',
      path: `/carpai/orders/${encodeURIComponent(orderId)}/inventory-deduct`,
      body: {},
      timeoutMs: 15_000,
    })
  }

  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]> {
    const query = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : ''
    return this.request<ErpInventoryAvailability[]>({
      path: `/carpai/inventory/${encodeURIComponent(productId)}${query}`,
    })
  }

  transferInventory(payload: ErpInventoryTransferRequest): Promise<ErpInventoryTransferResult> {
    return this.request<ErpInventoryTransferResult>({
      method: 'POST',
      path: '/carpai/inventory/transfer',
      body: payload,
      idempotencyKey: payload.requestId,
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

  // ── 多渠道协同（Task 4/5）：渠道库存分配桶与可售快照 ──

  getChannelInventory(
    channelCode: string,
    productId: string,
    params: { facilityId?: string; buffer?: number; inventoryMode?: string } = {}
  ): Promise<ErpChannelInventoryResponse> {
    const search = new URLSearchParams()
    if (params.facilityId) search.set('facilityId', params.facilityId)
    if (params.buffer !== undefined && Number.isFinite(params.buffer)) {
      search.set('buffer', String(params.buffer))
    }
    if (params.inventoryMode) search.set('inventoryMode', params.inventoryMode)
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpChannelInventoryResponse>({
      path: `/carpai/channels/${encodeURIComponent(channelCode)}/inventory/${encodeURIComponent(productId)}${query}`,
    })
  }

  listChannelAllocations(
    channelCode: string,
    params: { productId?: string; facilityId?: string; statusId?: string; limit?: number } = {}
  ): Promise<ErpChannelAllocationList> {
    const search = new URLSearchParams()
    if (params.productId) search.set('productId', params.productId)
    if (params.facilityId) search.set('facilityId', params.facilityId)
    if (params.statusId) search.set('statusId', params.statusId)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpChannelAllocationList>({
      path: `/carpai/channels/${encodeURIComponent(channelCode)}/allocations${query}`,
    })
  }

  createChannelAllocation(
    channelCode: string,
    payload: ErpChannelAllocationCreateRequest
  ): Promise<ErpChannelAllocationDocument> {
    return this.request<ErpChannelAllocationDocument>({
      method: 'POST',
      path: `/carpai/channels/${encodeURIComponent(channelCode)}/allocations`,
      body: payload,
      idempotencyKey: payload.requestId,
      timeoutMs: 15_000,
    })
  }

  releaseChannelAllocation(
    channelCode: string,
    allocationId: string,
    payload: ErpChannelAllocationReleaseRequest
  ): Promise<ErpChannelAllocationDocument> {
    return this.request<ErpChannelAllocationDocument>({
      method: 'POST',
      path: `/carpai/channels/${encodeURIComponent(channelCode)}/allocations/${encodeURIComponent(allocationId)}/release`,
      body: payload,
      idempotencyKey: payload.requestId,
      timeoutMs: 15_000,
    })
  }

  listUnifiedAccounts(): Promise<ErpUnifiedAccountsResponse> {
    return this.request<ErpUnifiedAccountsResponse>({
      path: "/carpai/auth/unified-accounts",
    })
  }

  reconcileChannel(
    channelCode: string,
    params: { productId?: string } = {}
  ): Promise<ErpChannelReconcileResponse> {
    const search = new URLSearchParams()
    if (params.productId) search.set('productId', params.productId)
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpChannelReconcileResponse>({
      path: `/carpai/channels/${encodeURIComponent(channelCode)}/reconcile${query}`,
    })
  }

  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse> {
    return this.request<ErpOrderCreateResponse>({
      method: 'POST',
      path: '/carpai/orders',
      body: payload,
      idempotencyKey: payload.channelOrderId,
      // OFBiz 首次建单需要创建订单头、行、角色、地址和状态；本地冷启动实测可超过 5 秒。
      // 服务端按 channelOrderId 串行化并发重试，因此延长超时不会削弱幂等保证。
      timeoutMs: 20_000,
    })
  }

  // ── M4 售后与日对账 ──

  createAfterSale(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const key = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey : undefined
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: '/carpai/after-sales',
      body: payload,
      idempotencyKey: key,
    })
  }

  getAfterSale(channelAfterSaleId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      path: `/carpai/after-sales/${encodeURIComponent(channelAfterSaleId)}`,
    })
  }

  updateAfterSaleStatus(
    channelAfterSaleId: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/carpai/after-sales/${encodeURIComponent(channelAfterSaleId)}/status`,
      body: payload,
      idempotencyKey: typeof payload.eventId === 'string' ? payload.eventId : undefined,
    })
  }

  receiveReturn(
    channelAfterSaleId: string,
    payload: ErpReturnReceiptRequest
  ): Promise<ErpReturnReceiptResult> {
    return this.request<ErpReturnReceiptResult>({
      method: 'POST',
      path: `/carpai/after-sales/${encodeURIComponent(channelAfterSaleId)}/receive`,
      body: payload,
      idempotencyKey: payload.requestId,
      timeoutMs: 15_000,
    })
  }

  // ── F3 进货价成本模型与低价守卫 ──

  getProductCost(productId: string, currencyUomId?: string): Promise<ErpProductCost> {
    const query = currencyUomId ? `?currencyUomId=${encodeURIComponent(currencyUomId)}` : ''
    return this.request<ErpProductCost>({
      path: `/carpai/costs/${encodeURIComponent(productId)}${query}`,
    })
  }

  evaluatePrice(payload: ErpPriceGuardRequest): Promise<ErpPriceGuardResult> {
    return this.request<ErpPriceGuardResult>({
      method: 'POST',
      path: '/carpai/prices/guard',
      body: payload,
    })
  }

  requestPriceException(payload: ErpPriceExceptionRequest): Promise<ErpPriceException> {
    return this.request<ErpPriceException>({
      method: 'POST',
      path: '/carpai/prices/exceptions',
      body: payload,
    })
  }

  approvePriceException(
    exceptionId: string,
    payload: { decision: 'APPROVED' | 'REJECTED'; validFrom?: string; validTo?: string; note?: string }
  ): Promise<ErpPriceException> {
    return this.request<ErpPriceException>({
      method: 'POST',
      path: `/carpai/prices/exceptions/${encodeURIComponent(exceptionId)}/approve`,
      body: payload,
    })
  }

  getDailyReconciliation(params: {
    date?: string
    windowStart?: string
    windowEnd?: string
    limit?: number
  }): Promise<Record<string, unknown>> {
    const search = new URLSearchParams()
    if (params.date) search.set('date', params.date)
    if (params.windowStart) search.set('windowStart', params.windowStart)
    if (params.windowEnd) search.set('windowEnd', params.windowEnd)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request<Record<string, unknown>>({
      path: `/carpai/reconciliation/daily${query}`,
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

  getLiveRoom(liveRoomId: string): Promise<LiveRoomDto> {
    return this.request({ path: `/carpai/live/rooms/${encodeURIComponent(liveRoomId)}` })
  }

  getLiveSessionState(liveSessionId: string): Promise<{
    session?: { liveSessionId?: string; storeId?: string; liveRoomId?: string }
    room?: { liveRoomId?: string; storeId?: string }
  }> {
    return this.request({ path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/state` })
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
    params: { auditStatusId?: string; limit?: number; liveMessageId?: string } = {}
  ): Promise<{ items: LiveMessageDto[]; count: number; total?: number }> {
    const search = new URLSearchParams()
    if (params.liveMessageId) search.set('liveMessageId', params.liveMessageId)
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

  validateLiveCheckout(
    liveSessionId: string,
    payload: LiveCheckoutValidateRequest
  ): Promise<LiveCheckoutValidateResult> {
    return this.request<LiveCheckoutValidateResult>({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/validate`,
      body: payload,
    })
  }

  // ── M14 直播管理端（T17/T21/T22）：房间/场次/脚本/小黄车/审核/机器人/看板 ──

  createLiveRoom(payload: Record<string, unknown>): Promise<LiveRoomDto> {
    return this.request<LiveRoomDto>({
      method: 'POST',
      path: '/carpai/live/rooms',
      body: payload,
    })
  }

  updateLiveRoom(liveRoomId: string, payload: Record<string, unknown>): Promise<LiveRoomDto> {
    return this.request<LiveRoomDto>({
      method: 'PATCH',
      path: `/carpai/live/rooms/${encodeURIComponent(liveRoomId)}`,
      body: payload,
    })
  }

  createLiveSession(payload: Record<string, unknown>): Promise<LiveSessionDto> {
    return this.request<LiveSessionDto>({
      method: 'POST',
      path: '/carpai/live/sessions',
      body: payload,
    })
  }

  listLiveCues(liveSessionId: string): Promise<{ items: LiveCueDto[]; count: number }> {
    return this.request({
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/cues`,
    })
  }

  createLiveCue(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveCueDto> {
    return this.request<LiveCueDto>({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/cues`,
      body: payload,
    })
  }

  updateLiveCue(scriptCueId: string, payload: Record<string, unknown>): Promise<LiveCueDto> {
    return this.request<LiveCueDto>({
      method: 'PATCH',
      path: `/carpai/live/cues/${encodeURIComponent(scriptCueId)}`,
      body: payload,
    })
  }

  deleteLiveCue(scriptCueId: string): Promise<{ deleted: string }> {
    return this.request({
      method: 'DELETE',
      path: `/carpai/live/cues/${encodeURIComponent(scriptCueId)}`,
    })
  }

  runLiveCue(
    liveSessionId: string,
    scriptCueId: string,
    payload: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    return this.request({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/cues/${encodeURIComponent(scriptCueId)}/run`,
      body: payload,
    })
  }

  addLiveProduct(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveProductDto> {
    return this.request<LiveProductDto>({
      method: 'POST',
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/products`,
      body: payload,
    })
  }

  updateLiveProduct(liveProductId: string, payload: Record<string, unknown>): Promise<LiveProductDto> {
    return this.request<LiveProductDto>({
      method: 'PATCH',
      path: `/carpai/live/products/${encodeURIComponent(liveProductId)}`,
      body: payload,
    })
  }

  removeLiveProduct(liveProductId: string): Promise<{ deleted: string }> {
    return this.request({
      method: 'DELETE',
      path: `/carpai/live/products/${encodeURIComponent(liveProductId)}`,
    })
  }

  moderateLiveMessage(
    liveMessageId: string,
    payload: { action?: string; auditStatusId?: string }
  ): Promise<LiveMessageDto> {
    return this.request<LiveMessageDto>({
      method: 'POST',
      path: `/carpai/live/messages/${encodeURIComponent(liveMessageId)}/moderate`,
      body: payload,
    })
  }

  listLiveRobotConfigs(params: { storeId?: string } = {}): Promise<{ items: LiveRobotConfigDto[]; count: number }> {
    const query = params.storeId ? `?storeId=${encodeURIComponent(params.storeId)}` : ''
    return this.request({ path: `/carpai/live/robot-configs${query}` })
  }

  createLiveRobotConfig(payload: Record<string, unknown>): Promise<LiveRobotConfigDto> {
    return this.request<LiveRobotConfigDto>({
      method: 'POST',
      path: '/carpai/live/robot-configs',
      body: payload,
    })
  }

  listLiveCouponGrants(liveSessionId: string): Promise<{ items: LiveCouponGrantDto[]; count: number }> {
    return this.request({
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/coupons`,
    })
  }

  getLiveSessionAnalytics(liveSessionId: string): Promise<LiveSessionAnalytics> {
    return this.request<LiveSessionAnalytics>({
      path: `/carpai/live/sessions/${encodeURIComponent(liveSessionId)}/analytics`,
    })
  }

  getLiveOverviewAnalytics(params: { storeId?: string; liveRoomId?: string } = {}): Promise<LiveOverviewAnalytics> {
    const search = new URLSearchParams()
    if (params.storeId) search.set('storeId', params.storeId)
    if (params.liveRoomId) search.set('liveRoomId', params.liveRoomId)
    const query = search.toString() ? `?${search.toString()}` : ''
    return this.request({ path: `/carpai/live/analytics/overview${query}` })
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
