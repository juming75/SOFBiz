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
