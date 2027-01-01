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
  ErpFacilityMapping,
  ErpFacilityMappingList,
  ErpFacilityMappingListQuery,
  ErpFacilityMappingResolveRequest,
  ErpFacilityMappingResolveResult,
  ErpFacilityMappingStatusRequest,
  ErpFacilityMappingUpsertRequest,
  ErpOrderCreateRequest,
  ErpOrderCreateResponse,
  ErpPriceException,
  ErpPriceExceptionRequest,
  ErpPriceGuardRequest,
  ErpPriceGuardResult,
  ErpPriceQuote,
  ErpProduct,
  ErpProductCost,
  ErpCostSnapshot,
  ErpCostSnapshotListQuery,
  ErpPurchaseCostBackfillRetryRequest,
  ErpReturnReceiptRequest,
  ErpReturnReceiptResult,
  ErpSalesDeductionDocument,
  ErpSalesDeductionReversalCreateRequest,
  ErpSalesDeductionReversalDocument,
  ErpSalesDeductionReversalList,
  ErpSalesDeductionReversalListQuery,
  OrgCreatePartyRequest,
  OrgCreateUserLoginRequest,
  OrgPartyDetail,
  OrgPartyList,
  OrgPartyListQuery,
  OrgRoleTypeList,
  OrgUpdatePartyRequest,
  OrgUserLoginView,
  MesDashboardData,
  MesDashboardQuery,
  MesReportQuery,
  MesReportsData,
  MesSpcData,
  MesSpcQuery,
  BomExplodeResult,
  BomRoutingResult,
  BomWhereUsedResult,
  EfficiencyStationResult,
  EfficiencyOverviewResult,
  ReportEfficiencyResult,
  ReportQualityResult,
  ReportCostResult,
  SchedulingWindow,
  SchedulingLoadResult,
  SchedulingWarningsResult,
  SchedulingBoardResult,
  SchedulingRiskResult,
  SchedulingAssignSaveRequest,
  SchedulingAssignSaveResult,
  SchedulingWorkstationSaveRequest,
  SchedulingWorkstationSaveResult,
  SchedulingShiftSaveRequest,
  SchedulingShiftSaveResult,
  SchedulePlanList,
  SchedulePlanDetail,
  SchedulePlanTransitionResult,
  QcAqlLookupResult,
  QcCapabilityData,
  QcCapabilityQuery,
  QcControlChartData,
  QcControlChartQuery,
  QcDashboardData,
  QcDashboardQuery,
  QcLotJudgeRequest,
  QcLotJudgeResult,
  QcLotJudgesQuery,
  QcLotJudgesResult,
  QcDispositionCreateRequest,
  QcDispositionCreateResult,
  QcDispositionDecideRequest,
  QcDispositionExecuteRequest,
  QcDispositionList,
  QcDispositionResult,
  QcPlanDetail,
  QcPlanList,
  QcPlanSaveRequest,
  QcPlanSaveResult,
  QcPlanView,
  QcOrderActionResult,
  QcOrderList,
  QcOrderCreateRequest,
  QcOrderCreateResult,
  QcOrderDetail,
  QcOrderSubmitRequest,
  QcOrderSubmitResult,
  QcCheckSheetResult,
  QcHistogramQuery,
  IeLineList,
  IeLineListQuery,
  IeLineSaveRequest,
  IeLineSaveResult,
  IeLineBalanceData,
  IeLineDetail,
  IeOeeData,
  IeOeeQuery,
  IeLaborEfficiencyData,
  IeLaborEfficiencyQuery,
  IeCostVarianceList,
  IeCostVarianceQuery,
  IePokaYokeList,
  IePokaYokeQuery,
  IeInspectionList,
  IeInspectionQuery,
  IeDowntimeList,
  IeDowntimeQuery,
  IeUtilizationData,
  IeErgoAssessmentList,
  IeErgoAssessmentQuery,
  QcHistogramResult,
  QcParetoQuery,
  QcParetoResult,
  QcStatsQuery,
  QcStratifyQuery,
  QcStratifResult,
  QcPlanRevisionDetail,
  QcPlanRevisionList,
  QcPlanRevisionPublishResult,
} from './types'
import type {
  CostRateListResult,
  FxRateListResult,
  MarginComputeResult,
  MarginGapsResult,
  MarginSummaryData,
  MarginWaterfallResult,
} from './seller-profit-types'
import type {
  StockingAdviceComputeResult,
  StockingAdviceQueryResult,
  StockingConfirmResult,
  StockingConfirmationListResult,
  StockingInboundCreateResult,
  StockingInboundListResult,
  StockingParamCreateResult,
  StockingParamListResult,
  StockingRuleActivateResult,
  StockingRuleCreateResult,
  StockingRuleListResult,
  StockingWarehouseCreateResult,
  StockingWarehouseListResult,
} from './seller-stocking-types'
import type {
  ComplianceEvidenceCreateResult,
  ComplianceEvidenceListResult,
  ComplianceGateCheckListResult,
  ComplianceGateCheckResult,
  ComplianceLookupResult,
  ComplianceRuleCreateResult,
  ComplianceRuleDetailResult,
  ComplianceRuleListResult,
  ComplianceRuleTransitionResult,
} from './seller-compliance-types'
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
  LiveStockPolicy,
  LiveStockPolicyUpsertRequest,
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
 * Minimal OFBiz REST client: all business calls use a short-lived Bearer JWT
 * obtained via HTTP Basic against /rest/auth/carpai/token, with proactive
 * refresh, single-flight token exchange, one 401 retry, timeout and retries.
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
  /** 冷启动/过期瞬间的并发请求共享同一次换票，避免并发 Basic 登录打爆 UserLoginHistory */
  private tokenInflight: Promise<string> | null = null

  private async getAccessToken(force: boolean): Promise<string> {
    if (!force && this.token && this.token.expiresAt - 60_000 > Date.now()) {
      return this.token.value
    }
    if (!force && this.tokenInflight) {
      return this.tokenInflight
    }
    const inflight = this.fetchAccessToken()
    if (!force) {
      this.tokenInflight = inflight
      try {
        return await inflight
      } finally {
        this.tokenInflight = null
      }
    }
    return inflight
  }

  private async fetchAccessToken(): Promise<string> {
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

  listSalesDeductionReversals(
    query: ErpSalesDeductionReversalListQuery = {}
  ): Promise<ErpSalesDeductionReversalList> {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value))
      }
    }
    const queryString = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpSalesDeductionReversalList>({
      path: `/carpai/sales-deduction-reversals${queryString}`,
    })
  }

  createSalesDeductionReversal(
    payload: ErpSalesDeductionReversalCreateRequest
  ): Promise<ErpSalesDeductionReversalDocument> {
    return this.request<ErpSalesDeductionReversalDocument>({
      method: 'POST',
      path: '/carpai/sales-deduction-reversals',
      body: payload,
      idempotencyKey: payload.requestId,
      timeoutMs: 15_000,
    })
  }

  getSalesDeductionReversal(reversalId: string): Promise<ErpSalesDeductionReversalDocument> {
    return this.request<ErpSalesDeductionReversalDocument>({
      path: `/carpai/sales-deduction-reversals/${encodeURIComponent(reversalId)}`,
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

  // ── D2 主体-店铺-商品-仓库角色映射（OFBiz 权威，Medusa 仅代理/投影） ──

  listFacilityMappings(
    query: ErpFacilityMappingListQuery = {}
  ): Promise<ErpFacilityMappingList> {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value))
      }
    }
    const queryString = search.toString() ? `?${search.toString()}` : ''
    return this.request<ErpFacilityMappingList>({
      path: `/carpai/facility-mappings${queryString}`,
    })
  }

  upsertFacilityMapping(
    payload: ErpFacilityMappingUpsertRequest
  ): Promise<ErpFacilityMapping> {
    return this.request<ErpFacilityMapping>({
      method: 'POST',
      path: '/carpai/facility-mappings',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  resolveFacilityMapping(
    payload: ErpFacilityMappingResolveRequest
  ): Promise<ErpFacilityMappingResolveResult> {
    return this.request<ErpFacilityMappingResolveResult>({
      method: 'POST',
      path: '/carpai/facility-mappings/resolve',
      body: payload,
    })
  }

  setFacilityMappingStatus(
    mappingId: string,
    payload: ErpFacilityMappingStatusRequest
  ): Promise<ErpFacilityMapping> {
    return this.request<ErpFacilityMapping>({
      method: 'POST',
      path: `/carpai/facility-mappings/${encodeURIComponent(mappingId)}/status`,
      body: payload,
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

  async listCostSnapshots(
    productIdOrQuery: string | ErpCostSnapshotListQuery = {},
    params: Omit<ErpCostSnapshotListQuery, 'productId'> = {}
  ): Promise<ErpCostSnapshot[]> {
    const query: ErpCostSnapshotListQuery = typeof productIdOrQuery === 'string'
      ? { productId: productIdOrQuery, ...params }
      : productIdOrQuery
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value))
      }
    }
    const queryString = search.toString() ? `?${search.toString()}` : ''
    const result = await this.request<{ items: ErpCostSnapshot[]; count: number }>({
      path: `/carpai/cost-snapshots${queryString}`,
    })
    return Array.isArray(result?.items) ? result.items : []
  }

  retryPurchaseCostBackfill(
    backfillId: string,
    payload: ErpPurchaseCostBackfillRetryRequest = {}
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/carpai/purchase-cost-backfills/${encodeURIComponent(backfillId)}/retry`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  retryPurchaseReceiptCostBackfill(
    receiptId: string,
    payload: ErpPurchaseCostBackfillRetryRequest = {}
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/carpai/purchase-receipts/${encodeURIComponent(receiptId)}/cost-backfill`,
      body: payload,
      timeoutMs: 15_000,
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

  getLiveProductStockPolicy(liveProductId: string): Promise<LiveStockPolicy> {
    return this.request<LiveStockPolicy>({
      path: `/carpai/live/products/${encodeURIComponent(liveProductId)}/stock-policy`,
    })
  }

  upsertLiveProductStockPolicy(
    liveProductId: string,
    payload: LiveStockPolicyUpsertRequest
  ): Promise<LiveStockPolicy> {
    return this.request<LiveStockPolicy>({
      method: 'POST',
      path: `/carpai/live/products/${encodeURIComponent(liveProductId)}/stock-policy`,
      body: payload,
      timeoutMs: 15_000,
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

  // ── P1a 利润瀑布与落地成本（/carpai/costs/*、/carpai/margin/*） ──

  listCostRates(params: Record<string, string | number | undefined> = {}): Promise<CostRateListResult> {
    return this.request<CostRateListResult>({
      path: `/carpai/costs/rates${buildQuery(params)}`,
    })
  }

  createCostRate(payload: Record<string, unknown>): Promise<{ rate: Record<string, unknown>; replayed: boolean }> {
    return this.request<{ rate: Record<string, unknown>; replayed: boolean }>({
      method: 'POST',
      path: '/carpai/costs/rates',
      body: payload,
    })
  }

  disableCostRate(rateId: string, payload: { note?: string } = {}): Promise<{ rateId: string; statusId: string; replayed: boolean }> {
    return this.request<{ rateId: string; statusId: string; replayed: boolean }>({
      method: 'POST',
      path: `/carpai/costs/rates/${encodeURIComponent(rateId)}/disable`,
      body: payload,
    })
  }

  listFxRates(params: Record<string, string | number | undefined> = {}): Promise<FxRateListResult> {
    return this.request<FxRateListResult>({
      path: `/carpai/costs/fx-rates${buildQuery(params)}`,
    })
  }

  createFxRate(payload: Record<string, unknown>): Promise<{ fxRate: Record<string, unknown>; replayed: boolean }> {
    return this.request<{ fxRate: Record<string, unknown>; replayed: boolean }>({
      method: 'POST',
      path: '/carpai/costs/fx-rates',
      body: payload,
    })
  }

  computeMarginWaterfall(payload: {
    orderId?: string
    orderIds?: string[]
    recalculate?: boolean
  }): Promise<MarginComputeResult> {
    return this.request<MarginComputeResult>({
      method: 'POST',
      path: '/carpai/margin/waterfall/compute',
      body: payload,
      timeoutMs: 20_000,
    })
  }

  queryMarginWaterfall(params: Record<string, string | number | undefined> = {}): Promise<MarginWaterfallResult> {
    return this.request<MarginWaterfallResult>({
      path: `/carpai/margin/waterfall${buildQuery(params)}`,
    })
  }

  getMarginSummary(params: {
    from: string
    to: string
    storeId?: string
    groupBy?: string
    currencyUomId?: string
  }): Promise<MarginSummaryData> {
    return this.request<MarginSummaryData>({
      path: `/carpai/margin/summary${buildQuery(params)}`,
    })
  }

  listMarginGaps(params: Record<string, string | number | undefined> = {}): Promise<MarginGapsResult> {
    return this.request<MarginGapsResult>({
      path: `/carpai/margin/gaps${buildQuery(params)}`,
    })
  }

  // ── P1b 海外仓备货决策 ──

  listOverseasWarehouses(params: Record<string, string | number | undefined> = {}): Promise<StockingWarehouseListResult> {
    return this.request<StockingWarehouseListResult>({
      path: `/carpai/warehouses/overseas${buildQuery(params)}`,
    })
  }

  createOverseasWarehouse(payload: Record<string, unknown>): Promise<StockingWarehouseCreateResult> {
    return this.request<StockingWarehouseCreateResult>({
      method: 'POST',
      path: '/carpai/warehouses/overseas',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listStockingParams(params: Record<string, string | number | undefined> = {}): Promise<StockingParamListResult> {
    return this.request<StockingParamListResult>({
      path: `/carpai/stocking/params${buildQuery(params)}`,
    })
  }

  createStockingParam(payload: Record<string, unknown>): Promise<StockingParamCreateResult> {
    return this.request<StockingParamCreateResult>({
      method: 'POST',
      path: '/carpai/stocking/params',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listStockingInbounds(params: Record<string, string | number | undefined> = {}): Promise<StockingInboundListResult> {
    return this.request<StockingInboundListResult>({
      path: `/carpai/stocking/inbounds${buildQuery(params)}`,
    })
  }

  createStockingInbound(payload: Record<string, unknown>): Promise<StockingInboundCreateResult> {
    return this.request<StockingInboundCreateResult>({
      method: 'POST',
      path: '/carpai/stocking/inbounds',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listStockingRules(params: Record<string, string | number | undefined> = {}): Promise<StockingRuleListResult> {
    return this.request<StockingRuleListResult>({
      path: `/carpai/stocking/rules${buildQuery(params)}`,
    })
  }

  createStockingRule(payload: Record<string, unknown>): Promise<StockingRuleCreateResult> {
    return this.request<StockingRuleCreateResult>({
      method: 'POST',
      path: '/carpai/stocking/rules',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  activateStockingRule(ruleVersionId: string): Promise<StockingRuleActivateResult> {
    return this.request<StockingRuleActivateResult>({
      method: 'POST',
      path: `/carpai/stocking/rules/${encodeURIComponent(ruleVersionId)}/activate`,
      body: {},
      timeoutMs: 15_000,
    })
  }

  computeStockingAdvice(payload: Record<string, unknown>): Promise<StockingAdviceComputeResult> {
    return this.request<StockingAdviceComputeResult>({
      method: 'POST',
      path: '/carpai/stocking/advice/compute',
      body: payload,
      timeoutMs: 30_000,
    })
  }

  queryStockingAdvice(params: Record<string, string | number | undefined> = {}): Promise<StockingAdviceQueryResult> {
    return this.request<StockingAdviceQueryResult>({
      path: `/carpai/stocking/advice${buildQuery(params)}`,
    })
  }

  confirmStockingAdvice(adviceId: string, payload: Record<string, unknown>): Promise<StockingConfirmResult> {
    return this.request<StockingConfirmResult>({
      method: 'POST',
      path: `/carpai/stocking/advice/${encodeURIComponent(adviceId)}/confirm`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listStockingConfirmations(adviceId: string): Promise<StockingConfirmationListResult> {
    return this.request<StockingConfirmationListResult>({
      path: `/carpai/stocking/advice/${encodeURIComponent(adviceId)}/confirmations`,
    })
  }

  // ── P1c 合规知识库与门禁 ──

  listComplianceRules(params: Record<string, string | number | undefined> = {}): Promise<ComplianceRuleListResult> {
    return this.request<ComplianceRuleListResult>({
      path: `/carpai/compliance/rules${buildQuery(params)}`,
    })
  }

  getComplianceRule(ruleId: string): Promise<ComplianceRuleDetailResult> {
    return this.request<ComplianceRuleDetailResult>({
      path: `/carpai/compliance/rules/${encodeURIComponent(ruleId)}`,
    })
  }

  createComplianceRule(payload: Record<string, unknown>): Promise<ComplianceRuleCreateResult> {
    return this.request<ComplianceRuleCreateResult>({
      method: 'POST',
      path: '/carpai/compliance/rules',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  submitComplianceRule(ruleId: string): Promise<ComplianceRuleTransitionResult> {
    return this.request<ComplianceRuleTransitionResult>({
      method: 'POST',
      path: `/carpai/compliance/rules/${encodeURIComponent(ruleId)}/submit-review`,
      body: {},
      timeoutMs: 15_000,
    })
  }

  reviewComplianceRule(ruleId: string, payload: Record<string, unknown>): Promise<ComplianceRuleTransitionResult> {
    return this.request<ComplianceRuleTransitionResult>({
      method: 'POST',
      path: `/carpai/compliance/rules/${encodeURIComponent(ruleId)}/review`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  expireComplianceRule(ruleId: string, payload: Record<string, unknown> = {}): Promise<ComplianceRuleTransitionResult> {
    return this.request<ComplianceRuleTransitionResult>({
      method: 'POST',
      path: `/carpai/compliance/rules/${encodeURIComponent(ruleId)}/expire`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listComplianceEvidence(params: Record<string, string | number | undefined> = {}): Promise<ComplianceEvidenceListResult> {
    return this.request<ComplianceEvidenceListResult>({
      path: `/carpai/compliance/evidence${buildQuery(params)}`,
    })
  }

  createComplianceEvidence(payload: Record<string, unknown>): Promise<ComplianceEvidenceCreateResult> {
    return this.request<ComplianceEvidenceCreateResult>({
      method: 'POST',
      path: '/carpai/compliance/evidence',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  lookupCompliance(params: Record<string, string | number | undefined> = {}): Promise<ComplianceLookupResult> {
    return this.request<ComplianceLookupResult>({
      path: `/carpai/compliance/lookup${buildQuery(params)}`,
    })
  }

  checkComplianceGate(payload: Record<string, unknown>): Promise<ComplianceGateCheckResult> {
    return this.request<ComplianceGateCheckResult>({
      method: 'POST',
      path: '/carpai/compliance/gate/check',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  listComplianceGateChecks(params: Record<string, string | number | undefined> = {}): Promise<ComplianceGateCheckListResult> {
    return this.request<ComplianceGateCheckListResult>({
      path: `/carpai/compliance/gate/checks${buildQuery(params)}`,
    })
  }

  // ── 组织/人员管理（Party 模型，/carpai/org/v1/*，Medusa 仅代理） ──

  listOrgParties(query: OrgPartyListQuery = {}): Promise<OrgPartyList> {
    return this.request<OrgPartyList>({
      path: `/carpai/org/v1/parties${buildQuery(query)}`,
    })
  }

  getOrgParty(partyId: string): Promise<OrgPartyDetail> {
    return this.request<OrgPartyDetail>({
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}`,
    })
  }

  createOrgParty(payload: OrgCreatePartyRequest): Promise<OrgPartyDetail> {
    return this.request<OrgPartyDetail>({
      method: 'POST',
      path: '/carpai/org/v1/parties',
      body: payload,
      timeoutMs: 15_000,
    })
  }

  updateOrgParty(partyId: string, payload: OrgUpdatePartyRequest): Promise<OrgPartyDetail> {
    return this.request<OrgPartyDetail>({
      method: 'POST',
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  setOrgPartyStatus(partyId: string, statusId: string): Promise<OrgPartyDetail> {
    return this.request<OrgPartyDetail>({
      method: 'POST',
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}/status`,
      body: { statusId },
      timeoutMs: 15_000,
    })
  }

  assignOrgRole(partyId: string, roleTypeId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}/roles`,
      body: { roleTypeId },
      timeoutMs: 15_000,
    })
  }

  revokeOrgRole(partyId: string, roleTypeId: string): Promise<OrgPartyDetail> {
    return this.request<OrgPartyDetail>({
      method: 'POST',
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}/roles/${encodeURIComponent(roleTypeId)}/revoke`,
      timeoutMs: 15_000,
    })
  }

  createOrgUserLogin(partyId: string, payload: OrgCreateUserLoginRequest): Promise<OrgUserLoginView> {
    return this.request<OrgUserLoginView>({
      method: 'POST',
      path: `/carpai/org/v1/parties/${encodeURIComponent(partyId)}/user-logins`,
      body: payload,
      timeoutMs: 15_000,
    })
  }

  enableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView> {
    return this.request<OrgUserLoginView>({
      method: 'POST',
      path: `/carpai/org/v1/user-logins/${encodeURIComponent(userLoginId)}/enable`,
      timeoutMs: 15_000,
    })
  }

  disableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView> {
    return this.request<OrgUserLoginView>({
      method: 'POST',
      path: `/carpai/org/v1/user-logins/${encodeURIComponent(userLoginId)}/disable`,
      timeoutMs: 15_000,
    })
  }

  listOrgRoles(query: { keyword?: string; limit?: string | number } = {}): Promise<OrgRoleTypeList> {
    return this.request<OrgRoleTypeList>({
      path: `/carpai/org/v1/roles${buildQuery(query)}`,
    })
  }

  // ── MES/QC 车间看板（管理端只读代理） ──

  getMesDashboard(query: MesDashboardQuery = {}): Promise<MesDashboardData> {
    return this.request<MesDashboardData>({
      path: `/carpai/mes/v1/dashboard${buildQuery(query)}`,
    })
  }

  getQcDashboard(query: QcDashboardQuery = {}): Promise<QcDashboardData> {
    return this.request<QcDashboardData>({
      path: `/carpai/qc/v1/dashboard${buildQuery(query)}`,
    })
  }

  getMesReports(query: MesReportQuery = {}): Promise<MesReportsData> {
    return this.request<MesReportsData>({
      path: `/carpai/mes/v1/reports${buildQuery(query)}`,
    })
  }

  getMesSpc(query: MesSpcQuery = {}): Promise<MesSpcData> {
    return this.request<MesSpcData>({
      path: `/carpai/mes/v1/spc${buildQuery(query)}`,
    })
  }

  // ── QC 检验模板库版本化 + AQL 查表（管理端） ──

  getQcPlanRevisions(planId: string): Promise<QcPlanRevisionList> {
    return this.request<QcPlanRevisionList>({
      path: `/carpai/qc/v1/plans/${encodeURIComponent(planId)}/revisions`,
    })
  }

  publishQcPlanRevision(
    planId: string,
    payload: { changeRemarks?: string } = {}
  ): Promise<QcPlanRevisionPublishResult> {
    return this.request<QcPlanRevisionPublishResult>({
      method: "POST",
      path: `/carpai/qc/v1/plans/${encodeURIComponent(planId)}/revisions`,
      body: payload,
    })
  }

  getQcPlanRevision(revisionId: string): Promise<QcPlanRevisionDetail> {
    return this.request<QcPlanRevisionDetail>({
      path: `/carpai/qc/v1/plan-revisions/${encodeURIComponent(revisionId)}`,
    })
  }

  lookupQcAql(
    query: { lotSize: number | string; aql: string; severity?: string } = {
      lotSize: 0,
      aql: "1.0",
    }
  ): Promise<QcAqlLookupResult> {
    return this.request<QcAqlLookupResult>({
      path: `/carpai/qc/v1/analysis/aql-lookup${buildQuery(query)}`,
    })
  }

  // ── BOM 可视化（追赶1）：多层展开 / Where-used / 工艺路线 ──

  getBomExplode(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomExplodeResult> {
    return this.request<BomExplodeResult>({
      path: `/carpai/mes/v1/bom/explode${buildQuery(query)}`,
    })
  }

  getBomWhereUsed(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomWhereUsedResult> {
    return this.request<BomWhereUsedResult>({
      path: `/carpai/mes/v1/bom/where-used${buildQuery(query)}`,
    })
  }

  getBomRouting(query: {
    routingWorkEffortId?: string
    productId?: string
  }): Promise<BomRoutingResult> {
    return this.request<BomRoutingResult>({
      path: `/carpai/mes/v1/bom/routing${buildQuery(query)}`,
    })
  }

  // ── 工效分析（订阅版 v1）与高级报表 v1（三张固定模板） ──

  getEfficiencyStation(query: {
    workEffortId: string
  }): Promise<EfficiencyStationResult> {
    return this.request<EfficiencyStationResult>({
      path: `/carpai/mes/v1/efficiency/station${buildQuery(query)}`,
    })
  }

  getEfficiencyOverview(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<EfficiencyOverviewResult> {
    return this.request<EfficiencyOverviewResult>({
      path: `/carpai/mes/v1/efficiency/overview${buildQuery(query)}`,
    })
  }

  getReportEfficiency(
    query: {
      dateFrom?: string
      dateTo?: string
      facilityId?: string
      limit?: number
    } = {}
  ): Promise<ReportEfficiencyResult> {
    return this.request<ReportEfficiencyResult>({
      path: `/carpai/mes/v1/reports/efficiency${buildQuery(query)}`,
    })
  }

  getReportQuality(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<ReportQualityResult> {
    return this.request<ReportQualityResult>({
      path: `/carpai/mes/v1/reports/quality${buildQuery(query)}`,
    })
  }

  getReportCost(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<ReportCostResult> {
    return this.request<ReportCostResult>({
      path: `/carpai/mes/v1/reports/cost${buildQuery(query)}`,
    })
  }

  // ── 排产（PS）基础排班：/carpai/mes/v1/scheduling/* ──

  getSchedulingLoad(query: SchedulingWindow = {}): Promise<SchedulingLoadResult> {
    return this.request<SchedulingLoadResult>({
      path: `/carpai/mes/v1/scheduling/load${buildQuery(query as Record<string, string | undefined>)}`,
    })
  }

  getSchedulingWarnings(query: SchedulingWindow = {}): Promise<SchedulingWarningsResult> {
    return this.request<SchedulingWarningsResult>({
      path: `/carpai/mes/v1/scheduling/warnings${buildQuery(query as Record<string, string | undefined>)}`,
    })
  }

  getSchedulingBoard(query: SchedulingWindow = {}): Promise<SchedulingBoardResult> {
    return this.request<SchedulingBoardResult>({
      path: `/carpai/mes/v1/scheduling/board${buildQuery(query as Record<string, string | undefined>)}`,
    })
  }

  getSchedulingRisk(query: SchedulingWindow = {}): Promise<SchedulingRiskResult> {
    return this.request<SchedulingRiskResult>({
      path: `/carpai/mes/v1/scheduling/risk${buildQuery(query as Record<string, string | undefined>)}`,
    })
  }

  saveSchedulingAssign(payload: SchedulingAssignSaveRequest): Promise<SchedulingAssignSaveResult> {
    return this.request<SchedulingAssignSaveResult>({
      method: 'POST',
      path: `/carpai/mes/v1/scheduling/assign`,
      body: {
        workstationId: payload.workstationId,
        shiftTemplateId: payload.shiftTemplateId ?? undefined,
        assignDate: payload.assignDate ?? undefined,
        partyId: payload.partyId ?? undefined,
        teamLabel: payload.teamLabel ?? undefined,
        equipmentId: payload.equipmentId ?? undefined,
        plannedHours: payload.plannedHours ?? undefined,
      },
    })
  }

  saveSchedulingWorkstation(
    payload: SchedulingWorkstationSaveRequest
  ): Promise<SchedulingWorkstationSaveResult> {
    return this.request<SchedulingWorkstationSaveResult>({
      method: 'POST',
      path: `/carpai/mes/v1/scheduling/workstation`,
      body: {
        workstationCode: payload.workstationCode ?? undefined,
        workstationName: payload.workstationName ?? undefined,
        facilityId: payload.facilityId ?? undefined,
        resourceType: payload.resourceType ?? undefined,
        laborCountStd: payload.laborCountStd ?? undefined,
        machineCapacityHours: payload.machineCapacityHours ?? undefined,
        statusId: payload.statusId ?? undefined,
        remarks: payload.remarks ?? undefined,
      },
    })
  }

  saveSchedulingShift(payload: SchedulingShiftSaveRequest): Promise<SchedulingShiftSaveResult> {
    return this.request<SchedulingShiftSaveResult>({
      method: 'POST',
      path: `/carpai/mes/v1/scheduling/shift`,
      body: {
        shiftCode: payload.shiftCode ?? undefined,
        shiftName: payload.shiftName ?? undefined,
        startHhmm: payload.startHhmm ?? undefined,
        endHhmm: payload.endHhmm ?? undefined,
        hoursPerShift: payload.hoursPerShift ?? undefined,
        statusId: payload.statusId ?? undefined,
        remarks: payload.remarks ?? undefined,
      },
    })
  }

  // ── APS 排程方案（列表/详情/状态流转） ──

  listSchedulePlans(query: { facilityId?: string; statusId?: string } = {}): Promise<SchedulePlanList> {
    return this.request<SchedulePlanList>({
      path: `/carpai/mes/v1/scheduling/plans${buildQuery(query as Record<string, string | undefined>)}`,
    })
  }

  getSchedulePlanDetail(schedulePlanId: string): Promise<SchedulePlanDetail> {
    return this.request<SchedulePlanDetail>({
      path: `/carpai/mes/v1/scheduling/plans/${encodeURIComponent(schedulePlanId)}`,
    })
  }

  transitionSchedulePlan(schedulePlanId: string, targetStatus: string): Promise<SchedulePlanTransitionResult> {
    return this.request<SchedulePlanTransitionResult>({
      method: 'POST',
      path: `/carpai/mes/v1/scheduling/plans/${encodeURIComponent(schedulePlanId)}/transition?targetStatus=${encodeURIComponent(targetStatus)}`,
    })
  }

  // ── QC 切片 4：SPC 控制图（XBAR_R/XBAR_S/I_MR/P/C/U）/ 过程能力 Cp Cpk / AQL 批次判定 ──

  getQcControlChart(query: QcControlChartQuery = {}): Promise<QcControlChartData> {
    return this.request<QcControlChartData>({
      path: `/carpai/qc/v1/analysis/control-chart${buildQuery(toBakendQcParams(query))}`,
    })
  }

  getQcCapability(query: QcCapabilityQuery = {}): Promise<QcCapabilityData> {
    return this.request<QcCapabilityData>({
      path: `/carpai/qc/v1/analysis/capability${buildQuery(toBakendQcParams(query))}`,
    })
  }

  jugeQcLot(payload: QcLotJudgeRequest): Promise<QcLotJudgeResult> {
    return this.request<QcLotJudgeResult>({
      method: "POST",
      path: `/carpai/qc/v1/analysis/judge-lot`,
      body: toBakendQcParams(payload),
    })
  }

  listQcLotJudgements(query: QcLotJudgesQuery): Promise<QcLotJudgesResult> {
    return this.request<QcLotJudgesResult>({
      path: `/carpai/qc/v1/analysis/judge-lots${buildQuery(toBakendQcParams(query))}`,
    })
  }

  // ── QC 方案库（写操作） ──

  listQcPlans(query: Record<string, unknown> = {}): Promise<QcPlanList> {
    return this.request<QcPlanList>({
      path: `/carpai/qc/v1/plans${buildQuery(toBakendQcParams(query))}`,
    })
  }

  saveQcPlan(payload: QcPlanSaveRequest): Promise<QcPlanSaveResult> {
    return this.request<QcPlanSaveResult>({
      method: "POST",
      path: `/carpai/qc/v1/plans`,
      body: toBakendQcParams(payload),
    })
  }

  getQcPlan(planId: string | number): Promise<QcPlanDetail> {
    return this.request<QcPlanDetail>({
      path: `/carpai/qc/v1/plans/${encodeURIComponent(String(planId))}`,
    })
  }

  activateQcPlan(planId: string | number): Promise<{ plan: QcPlanView }> {
    return this.request<{ plan: QcPlanView }>({
      method: "POST",
      path: `/carpai/qc/v1/plans/${encodeURIComponent(String(planId))}/activate`,
      body: {},
    })
  }

  disableQcPlan(planId: string | number): Promise<{ plan: QcPlanView }> {
    return this.request<{ plan: QcPlanView }>({
      method: "POST",
      path: `/carpai/qc/v1/plans/${encodeURIComponent(String(planId))}/disable`,
      body: {},
    })
  }

  // ── QC 检验单（写操作） ──

  listQcOrders(query: Record<string, unknown> = {}): Promise<QcOrderList> {
    return this.request<QcOrderList>({
      path: `/carpai/qc/v1/orders${buildQuery(toBakendQcParams(query))}`,
    })
  }

  createQcOrder(payload: QcOrderCreateRequest): Promise<QcOrderCreateResult> {
    return this.request<QcOrderCreateResult>({
      method: "POST",
      path: `/carpai/qc/v1/orders`,
      body: toBakendQcParams(payload),
    })
  }

  getQcOrder(inspectionId: string | number): Promise<QcOrderDetail> {
    return this.request<QcOrderDetail>({
      path: `/carpai/qc/v1/orders/${encodeURIComponent(String(inspectionId))}`,
    })
  }

  startQcOrder(inspectionId: string | number): Promise<QcOrderActionResult> {
    return this.request<QcOrderActionResult>({
      method: "POST",
      path: `/carpai/qc/v1/orders/${encodeURIComponent(String(inspectionId))}/start`,
      body: {},
    })
  }

  submitQcOrderResult(
    inspectionId: string | number,
    payload: QcOrderSubmitRequest
  ): Promise<QcOrderSubmitResult> {
    return this.request<QcOrderSubmitResult>({
      method: "POST",
      path: `/carpai/qc/v1/orders/${encodeURIComponent(String(inspectionId))}/result`,
      body: toBakendQcParams(payload),
    })
  }

  cancelQcOrder(
    inspectionId: string | number,
    remarks?: string
  ): Promise<QcOrderActionResult> {
    return this.request<QcOrderActionResult>({
      method: "POST",
      path: `/carpai/qc/v1/orders/${encodeURIComponent(String(inspectionId))}/cancel`,
      body: toBakendQcParams({ remarks }),
    })
  }

  // ── QC 处置单（写操作） ──

  listQcDispositions(query: Record<string, unknown> = {}): Promise<QcDispositionList> {
    return this.request<QcDispositionList>({
      path: `/carpai/qc/v1/dispositions${buildQuery(toBakendQcParams(query))}`,
    })
  }

  createQcDisposition(
    inspectionId: string | number,
    payload: QcDispositionCreateRequest
  ): Promise<QcDispositionCreateResult> {
    return this.request<QcDispositionCreateResult>({
      method: "POST",
      path: `/carpai/qc/v1/orders/${encodeURIComponent(String(inspectionId))}/dispositions`,
      body: toBakendQcParams(payload),
    })
  }

  decideQcDisposition(
    dispositionId: string | number,
    payload: QcDispositionDecideRequest
  ): Promise<QcDispositionResult> {
    return this.request<QcDispositionResult>({
      method: "POST",
      path: `/carpai/qc/v1/dispositions/${encodeURIComponent(String(dispositionId))}/decide`,
      body: toBakendQcParams(payload),
    })
  }

  executeQcDisposition(
    dispositionId: string | number,
    payload: QcDispositionExecuteRequest = {}
  ): Promise<QcDispositionResult> {
    return this.request<QcDispositionResult>({
      method: "POST",
      path: `/carpai/qc/v1/dispositions/${encodeURIComponent(String(dispositionId))}/execute`,
      body: toBakendQcParams(payload),
    })
  }

  // ── QC 统计 4 图 ──

  getQcCheckSheet(query: QcStatsQuery = {}): Promise<QcCheckSheetResult> {
    return this.request<QcCheckSheetResult>({
      path: `/carpai/qc/v1/analysis/check-sheet${buildQuery(toBakendQcParams(query))}`,
    })
  }

  getQcPareto(query: QcParetoQuery = {}): Promise<QcParetoResult> {
    return this.request<QcParetoResult>({
      path: `/carpai/qc/v1/analysis/pareto${buildQuery(toBakendQcParams(query))}`,
    })
  }

  getQcStratify(query: QcStratifyQuery = {}): Promise<QcStratifResult> {
    return this.request<QcStratifResult>({
      path: `/carpai/qc/v1/analysis/stratify${buildQuery(toBakendQcParams(query))}`,
    })
  }

  getQcHistogram(query: QcHistogramQuery = {}): Promise<QcHistogramResult> {
    return this.request<QcHistogramResult>({
      path: `/carpai/qc/v1/analysis/histogram${buildQuery(toBakendQcParams(query))}`,
    })
  }
  // ── IE 生产工程看板（OFBiz /carpai/ie/v1/*，IE-COST-1/2；Medusa 仅会话代理） ──

  listIeLines(query: IeLineListQuery = {}): Promise<IeLineList> {
    return this.request<IeLineList>({
      path: `/carpai/ie/v1/lines${buildQuery(query)}`,
    })
  }

  getIeLine(lineId: string): Promise<IeLineDetail> {
    return this.request<IeLineDetail>({
      path: `/carpai/ie/v1/lines/${encodeURIComponent(lineId)}`,
    })
  }

  saveIeLine(payload: IeLineSaveRequest): Promise<IeLineSaveResult> {
    return this.request<IeLineSaveResult>({
      method: 'POST',
      path: '/carpai/ie/v1/lines',
      body: payload,
    })
  }

  saveIeLineOperation(lineId: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/carpai/ie/v1/lines/${encodeURIComponent(lineId)}/operations`,
      body: toBakendQcParams(payload),
    })
  }

  getIeLineBalance(lineId: string): Promise<IeLineBalanceData> {
    return this.request<IeLineBalanceData>({
      path: `/carpai/ie/v1/lines/${encodeURIComponent(lineId)}/balance`,
    })
  }

  getIeOee(facilityId: string, query: IeOeeQuery = {}): Promise<IeOeeData> {
    return this.request<IeOeeData>({
      path: `/carpai/ie/v1/facilities/${encodeURIComponent(facilityId)}/oee${buildQuery(query)}`,
    })
  }

  getIeLaborEfficiency(productId: string, query: IeLaborEfficiencyQuery = {}): Promise<IeLaborEfficiencyData> {
    return this.request<IeLaborEfficiencyData>({
      path: `/carpai/ie/v1/products/${encodeURIComponent(productId)}/labor-efficiency${buildQuery(query)}`,
    })
  }

  listIeCostVariances(query: IeCostVarianceQuery = {}): Promise<IeCostVarianceList> {
    return this.request<IeCostVarianceList>({
      path: `/carpai/ie/v1/cost-variances${buildQuery(query)}`,
    })
  }

  saveIeCostVariance(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: '/carpai/ie/v1/cost-variances',
      body: toBakendQcParams(payload),
    })
  }

  listIePokaYokes(query: IePokaYokeQuery = {}): Promise<IePokaYokeList> {
    return this.request<IePokaYokeList>({
      path: `/carpai/ie/v1/poka-yokes${buildQuery(query)}`,
    })
  }

  saveIePokaYoke(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: '/carpai/ie/v1/poka-yokes',
      body: toBakendQcParams(payload),
    })
  }

  listIeInspections(query: IeInspectionQuery = {}): Promise<IeInspectionList> {
    return this.request<IeInspectionList>({
      path: `/carpai/ie/v1/inspections${buildQuery(query)}`,
    })
  }

  saveIeInspection(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: '/carpai/ie/v1/inspections',
      body: toBakendQcParams(payload),
    })
  }

  listIeDowntime(query: IeDowntimeQuery = {}): Promise<IeDowntimeList> {
    return this.request<IeDowntimeList>({
      path: `/carpai/ie/v1/downtime${buildQuery(query)}`,
    })
  }

  getIeUtilization(facilityId: string, query: { windowFrom?: string; windowThru?: string } = {}): Promise<IeUtilizationData> {
    return this.request<IeUtilizationData>({
      path: `/carpai/ie/v1/facilities/${encodeURIComponent(facilityId)}/utilization${buildQuery(query)}`,
    })
  }

  listIeErgoAssessments(query: IeErgoAssessmentQuery = {}): Promise<IeErgoAssessmentList> {
    return this.request<IeErgoAssessmentList>({
      path: `/carpai/ie/v1/ergo-assessments${buildQuery(query)}`,
    })
  }

  saveIeErgoAssessment(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: '/carpai/ie/v1/ergo-assessments',
      body: toBakendQcParams(payload),
    })
  }
}

/** 管理端字段名（facilityId）→ OFBiz servicedef 字段名（facilityId）；空值剔除。 */
function toBakendQcParams(params: Record<string, unknown>): Record<string, string | number | undefined> {
  const out: Record<string, string | number | undefined> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    const mapped = key
    out[mapped] = value as string | number
  }
  return out
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value))
    }
  }
  const query = search.toString()
  return query ? `?${query}` : ''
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
