/**
 * 管理端直播运营台（T17/T21/T22）共享类型、请求封装与格式化。
 * 字段与 /admin/live/* 代理路由（OFBiz /rest/carpai/live/*）保持一致。
 */

export interface LiveSession {
  liveSessionId: string
  liveRoomId: string
  storeId: string
  sessionSeq?: number | null
  statusId: string
  scheduledStartDate?: string | null
  totalViewCount?: number | null
  peakViewerCount?: number | null
  likeCount?: number | null
  actualStartDate?: string | null
  actualEndDate?: string | null
}

export interface LiveRoom {
  liveRoomId: string
  storeId: string
  roomName: string
  hostType: string
  robotConfigId?: string | null
  coverUrl?: string | null
  intro?: string | null
  moderationMode?: string | null
  categoryRiskLevel?: string | null
  qualificationStatusId?: string | null
  qualificationRef?: string | null
  statusId: string
  sessions: LiveSession[]
}

export interface LiveCue {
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
}

export interface LiveProduct {
  liveProductId: string
  productId: string
  displaySeq?: number | null
  livePrice?: number | string | null
  currencyUomId?: string | null
  stockQuota?: number | null
  stockSold?: number | null
  clickCount?: number | null
  orderCount?: number | null
  gmvAmount?: number | string | null
  lpStatusId?: string | null
}

export interface LiveMessage {
  liveMessageId: string
  roleTypeId: string
  msgType: string
  content: string
  auditStatusId?: string | null
  filteredFlag?: string | null
  auditedByUserLogin?: string | null
  auditedDate?: string | null
  createdDate?: string | null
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
  moderationWords?: string | null
  aiLabelText?: string | null
  enabled?: string | null
  createdDate?: string | null
}

export interface LiveCouponGrant {
  couponGrantId: string
  liveSessionId: string
  productPromoId?: string | null
  couponCode?: string | null
  partyId?: string | null
  grantStatusId?: string | null
  grantedDate?: string | null
  claimedDate?: string | null
  usedDate?: string | null
  orderId?: string | null
}

export interface AttributionRecord {
  id: string
  order_id: string
  live_session_id: string
  live_room_id?: string | null
  anchor_type: string
  status: "pending" | "synced" | "failed"
  ofbiz_order_id?: string | null
  last_error?: string | null
  created_at?: string | null
}

export interface AttributionSummary {
  total: number
  byStatus: Record<string, number>
  bySession: Record<string, { total: number; synced: number; failed: number; pending: number }>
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
  session: LiveSession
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

export const SESSION_STATUS_LABEL: Record<string, string> = {
  LS_SCHEDULED: "预告中",
  LS_LIVE: "直播中",
  LS_ENDED: "已结束",
  LS_CANCELLED: "已取消",
}

export const ROOM_STATUS_LABEL: Record<string, string> = {
  LR_SETUP: "筹备中",
  LR_READY: "待开播",
  LR_LIVE: "直播中",
  LR_DISABLED: "已停用",
}

export const CUE_TYPE_LABEL: Record<string, string> = {
  TALK: "话术讲解",
  PRODUCT_CARD: "推商品卡",
  COUPON: "发券",
}

export const CUE_STATUS_LABEL: Record<string, string> = {
  CUE_DRAFT: "草稿",
  CUE_READY: "就绪",
  CUE_PLAYED: "已播",
  CUE_SKIPPED: "跳过",
}

export const LP_STATUS_LABEL: Record<string, string> = {
  LP_PENDING: "待讲解",
  LP_SHOWING: "讲解中",
  LP_PINNED: "置顶",
  LP_REMOVED: "已下架",
}

export const AUDIT_LABEL: Record<string, string> = {
  MSG_VISIBLE: "可见",
  MSG_PENDING: "待审",
  MSG_BLOCKED: "已拦截",
}

export const ROLE_LABEL: Record<string, string> = {
  VIEWER: "观众",
  ROBOT: "AI 主播",
  HOST: "主播",
  SYSTEM: "系统",
}

export const MODERATION_MODE_LABEL: Record<string, string> = {
  AUTO_VISIBLE: "自动可见（敏感词拦截）",
  PRE_MODERATE: "先审后显",
}

export const RISK_LEVEL_LABEL: Record<string, string> = {
  NORMAL: "普通类目",
  RESTRICTED: "受限类目（需资质审核通过）",
}

export const QUALIFICATION_STATUS_LABEL: Record<string, string> = {
  QUAL_PENDING: "待审核",
  QUAL_APPROVED: "已通过",
  QUAL_REJECTED: "已驳回",
}

export const HOST_TYPE_LABEL: Record<string, string> = {
  ROBOT: "虚拟机器人",
  HUMAN: "真人主播",
  HYBRID: "人机协同",
}

export const FUNNEL_STAGE_LABEL: Record<string, string> = {
  VIEW: "观看",
  MESSAGE: "互动消息",
  CLICK: "商品点击",
  ORDER: "成交订单",
  GMV: "成交金额",
}

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

export async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(typeof body.message === "string" ? body.message : `请求失败 (${res.status})`)
  }
  return body as T
}

export function formatAmount(value?: number | string | null) {
  if (value === null || value === undefined || value === "") return "-"
  const n = Number(value)
  return Number.isFinite(n) ? `¥${n.toFixed(2)}` : String(value)
}

export function formatTime(value?: string | null) {
  if (!value) return "-"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString("zh-CN", { hour12: false })
}

export function formatRate(value?: number | null) {
  if (value === null || value === undefined) return "-"
  const n = Number(value)
  if (!Number.isFinite(n)) return "-"
  return `${(n * 100).toFixed(2)}%`
}

/** 数字输入框空值转 undefined，避免把空串传给 BigDecimal/Long 入参 */
export function optionalNumber(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : undefined
}

export function optionalText(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

/** 生成并下载 CSV（带 UTF-8 BOM，Excel 可直接打开中文） */
export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escape = (cell: string | number | null | undefined) => {
    const text = cell === null || cell === undefined ? "" : String(cell)
    return `"${text.replace(/"/g, '""')}"`
  }
  const lines = [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))]
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
