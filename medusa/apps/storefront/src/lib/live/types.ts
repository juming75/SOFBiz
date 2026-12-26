/**
 * M14 LIVE 直播频道前端契约类型。
 * 与 plugins/carpai-erp-bridge 的 /rest/carpai/live/* 响应 data 对齐
 * （见 .trae/specs/live-commerce-channel/spec.md）。
 */

export type LiveHostType = "ROBOT" | "HUMAN" | "HYBRID"

export type LiveRoomStatus = "LR_SETUP" | "LR_READY" | "LR_LIVE" | "LR_DISABLED"

export type LiveSessionStatus =
  | "LS_SCHEDULED"
  | "LS_LIVE"
  | "LS_ENDED"
  | "LS_CANCELLED"

export type LiveCueType = "TALK" | "PRODUCT_CARD" | "COUPON"
export type LiveCueStatus = "CUE_DRAFT" | "CUE_READY" | "CUE_PLAYED" | "CUE_SKIPPED"

export type LiveProductStatus =
  | "LP_PENDING"
  | "LP_SHOWING"
  | "LP_PINNED"
  | "LP_REMOVED"

export type LiveMessageRole = "VIEWER" | "ROBOT" | "HOST" | "SYSTEM"
export type LiveMessageType = "TEXT" | "PRODUCT_CARD" | "ENTER" | "COUPON" | "ORDER"
export type LiveAuditStatus = "MSG_PENDING" | "MSG_VISIBLE" | "MSG_BLOCKED"

export interface LiveRoom {
  liveRoomId: string
  storeId: string
  roomName: string
  hostType: LiveHostType | string
  robotConfigId?: string | null
  coverUrl?: string | null
  intro?: string | null
  statusId: LiveRoomStatus | string
  scheduledStartDate?: string | null
  actualStartDate?: string | null
  actualEndDate?: string | null
}

export interface LiveSession {
  liveSessionId: string
  liveRoomId: string
  storeId: string
  sessionSeq?: number | null
  statusId: LiveSessionStatus | string
  scheduledStartDate?: string | null
  actualStartDate?: string | null
  actualEndDate?: string | null
  peakViewerCount?: number | null
  totalViewCount?: number | null
  likeCount?: number | null
  recordingUrl?: string | null
  replayContentId?: string | null
  recordingStatusId?: string | null
  recordingHash?: string | null
  recordingUpdatedDate?: string | null
}

export interface LiveCue {
  scriptCueId: string
  liveSessionId: string
  cueSeq: number
  cueType: LiveCueType | string
  productId?: string | null
  productPromoId?: string | null
  cueText?: string | null
  actionPayload?: string | null
  triggerOffsetSec?: number | null
  durationSec?: number | null
  cueStatusId?: LiveCueStatus | string
}

export interface LiveProduct {
  liveProductId: string
  liveSessionId: string
  productId: string
  displaySeq?: number | null
  livePrice?: number | string | null
  currencyUomId?: string | null
  stockQuota?: number | null
  stockSold?: number | null
  clickCount?: number | null
  orderCount?: number | null
  gmvAmount?: number | string | null
  lpStatusId?: LiveProductStatus | string
  /** 仅前端展示用：商品名/主图，真实模式由商品接口补充 */
  productName?: string
  productImage?: string | null
  originalPrice?: number | string | null
}

export interface LiveMessage {
  liveMessageId: string
  liveSessionId: string
  liveRoomId?: string | null
  partyId?: string | null
  guestToken?: string | null
  roleTypeId: LiveMessageRole | string
  msgType: LiveMessageType | string
  content: string
  productId?: string | null
  auditStatusId?: LiveAuditStatus | string
  filteredFlag?: string | null
  /** R-04 AI 隐式标识字段 */
  aiGeneratedFlag?: string | null
  aiProvider?: string | null
  aiModel?: string | null
  aiLatencyMs?: number | null
  createdDate?: string | null
  /** 前端乐观消息标记 */
  clientTempId?: string
  pending?: boolean
}

export interface LiveRobotConfig {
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
  /** 逗号分隔的极限词/违禁词表（与后端 CarpaiLiveRobotConfig.moderationWords 对齐） */
  moderationWords?: string | null
  aiLabelText?: string | null
  enabled?: string | null
  createdDate?: string | null
}

export interface LiveSessionState {
  session: LiveSession
  room: LiveRoom
  robotConfig?: LiveRobotConfig | null
  cues: LiveCue[]
  products: LiveProduct[]
  messages: LiveMessage[]
  messageCount: number
}

export interface LiveRoomListResponse {
  items: LiveRoom[]
  count: number
}

export interface LiveApiEnvelope<T> {
  code: number
  message: string
  httpResponseStatus: number
  data: T
}
