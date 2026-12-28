/**
 * /rest/carpai/live/* 响应 data 的最小类型（字段与 contracts/openapi/live-commerce.yaml 对齐）。
 * 直播模块字段随运营迭代较快，这里只固化管理端/归因链路直接消费的字段，其余透传。
 */

export interface LiveRoomDto {
  liveRoomId: string
  storeId: string
  roomName: string
  hostType: string
  statusId: string
  robotConfigId?: string | null
  intro?: string | null
  [key: string]: unknown
}

export interface LiveSessionDto {
  liveSessionId: string
  liveRoomId: string
  storeId: string
  statusId: string
  sessionSeq?: number | null
  totalViewCount?: number | null
  peakViewerCount?: number | null
  [key: string]: unknown
}

export interface LiveMessageDto {
  liveMessageId: string
  liveSessionId: string
  liveRoomId?: string | null
  roleTypeId: string
  msgType: string
  content: string
  auditStatusId?: string | null
  filteredFlag?: string | null
  createdDate?: string | null
  [key: string]: unknown
}

export interface LiveProductDto {
  liveProductId: string
  liveSessionId: string
  productId: string
  displaySeq?: number | null
  livePrice?: number | string | null
  stockQuota?: number | null
  stockSold?: number | null
  clickCount?: number | null
  orderCount?: number | null
  gmvAmount?: number | string | null
  lpStatusId?: string | null
  [key: string]: unknown
}

export interface LiveStockPolicy {
  liveProductId: string
  liveSessionId?: string | null
  productId?: string | null
  stockSourceTypeId: "INDEPENDENT" | "FACILITY_ATP" | string
  facilityId?: string | null
  safetyStock?: number | null
  activeFlag?: "Y" | "N" | string
  note?: string | null
  updatedByUserLogin?: string | null
  createdDate?: string | null
  updatedDate?: string | null
  defaulted?: boolean
  hardDeductionAuthority?: "OFBIZ_ORDER_TRANSACTION" | string
}

export interface LiveStockPolicyUpsertRequest {
  stockSourceTypeId?: "INDEPENDENT" | "FACILITY_ATP" | string
  facilityId?: string | null
  safetyStock?: number
  activeFlag?: "Y" | "N" | boolean
  note?: string | null
}

export interface LiveCheckoutValidateItem {
  productId: string
  liveProductId: string
  quantity: number
  livePrice?: number | string | null
  originalPrice?: number | string | null
  effectivePrice?: number | string | null
  priceSource: "LIVE_PRICE" | "DEFAULT_PRICE"
  currencyUomId?: string | null
  stockQuota?: number | null
  stockSold?: number | null
  stockRemaining?: number | null
  lpStatusId?: string | null
  priceWindow?: { start?: string | null; end?: string | null }
  [key: string]: unknown
}

export interface LiveCheckoutValidateResult {
  valid: boolean
  liveSessionId: string
  sessionStatusId: string
  priceWindow?: { start?: string | null; end?: string | null }
  checkedAt?: string | null
  items: LiveCheckoutValidateItem[]
}

export interface LiveCheckoutValidateRequest {
  productId?: string
  quantity?: number
  items?: Array<{ productId: string; quantity?: number }>
  clientIp?: string
}

export interface LiveOrderAttributionRequest {
  orderId?: string
  channelOrderId?: string
  liveRoomId?: string
  anchorType?: string
  items?: Array<{ productId: string; quantity?: number; amount?: string | number }>
}

export interface LiveOrderAttributionResult {
  orderId: string
  channelOrderId?: string | null
  liveSessionId: string
  liveRoomId?: string | null
  anchorType?: string | null
  alreadyRecorded: boolean
  items: Array<Record<string, unknown>>
  warnings?: string[]
}

export interface LiveReconcileResult {
  liveSessionId: string
  attributedOrders: number
  items: Array<Record<string, unknown>>
  reconciledAt?: string | null
}

export interface LiveCueDto {
  scriptCueId: string
  liveSessionId: string
  cueSeq?: number | null
  cueType: string
  productId?: string | null
  productPromoId?: string | null
  cueText?: string | null
  actionPayload?: string | null
  triggerOffsetSec?: number | null
  durationSec?: number | null
  cueStatusId?: string | null
  [key: string]: unknown
}

export interface LiveRobotConfigDto {
  robotConfigId: string
  storeId: string
  configName: string
  agentId?: string | null
  agentEndpoint?: string | null
  modelName?: string | null
  promptTemplate?: string | null
  knowledgeScope?: string | null
  voiceId?: string | null
  avatarUrl?: string | null
  localeId?: string | null
  moderationWords?: string | null
  aiLabelText?: string | null
  enabled?: string | null
  [key: string]: unknown
}

export interface LiveCouponGrantDto {
  couponGrantId: string
  liveSessionId: string
  productPromoId?: string | null
  couponCode?: string | null
  partyId?: string | null
  grantStatusId?: string | null
  grantedDate?: string | null
  [key: string]: unknown
}

export interface LiveAnalyticsSummary {
  totalViewCount: number
  peakViewerCount: number
  likeCount: number
  messageCount: number
  clickCount: number
  orderCount: number
  gmvAmount: number | string
  attributedOrders: number
  avgOrderValue: number | string
  clickToOrderRate?: number | null
  couponGrantCount: number
  couponClaimedCount: number
  couponUsedCount: number
  couponClaimRate?: number | null
  couponUseRate?: number | null
}

export interface LiveAnalyticsProductRow {
  liveProductId: string
  productId: string
  livePrice?: number | string | null
  lpStatusId?: string | null
  clickCount: number
  orderCount: number
  gmvAmount: number | string
  stockQuota?: number | null
  stockSold: number
  stockRemaining?: number | null
  clickToOrderRate?: number | null
}

export interface LiveAnalyticsFunnelStage {
  stage: string
  value: number | string
  unit: string
  conversionFromPrev?: number | null
}

export interface LiveSessionAnalytics {
  liveSessionId: string
  session: LiveSessionDto
  generatedAt: string
  calibratedAt: string
  summary: LiveAnalyticsSummary
  messages: {
    total: number
    byRoleType: Record<string, number>
    byAuditStatus: Record<string, number>
  }
  products: LiveAnalyticsProductRow[]
  coupons: { total: number; byStatus: Record<string, number> }
  funnel: LiveAnalyticsFunnelStage[]
  caliber: Record<string, string>
}

export interface LiveOverviewAnalyticsRow {
  liveSessionId: string
  liveRoomId: string
  storeId: string
  statusId: string
  actualStartDate?: string | null
  actualEndDate?: string | null
  totalViewCount: number
  peakViewerCount: number
  messageCount: number
  clickCount: number
  orderCount: number
  gmvAmount: number | string
  couponGrantCount: number
  attributedOrders: number
}

export interface LiveOverviewAnalytics {
  filters: { storeId?: string | null; liveRoomId?: string | null }
  generatedAt: string
  calibratedAt: string
  totals: {
    sessionCount: number
    liveSessionCount: number
    totalViewCount: number
    messageCount: number
    clickCount: number
    orderCount: number
    gmvAmount: number | string
    couponGrantCount: number
    attributedOrders: number
  }
  sessions: LiveOverviewAnalyticsRow[]
  caliber: Record<string, string>
}
