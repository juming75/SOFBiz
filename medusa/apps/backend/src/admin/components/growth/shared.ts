/**
 * 增长运营台（growth Admin）共享类型与请求封装。
 * 仅使用管理端会话 Cookie（credentials: include），不接触任何密钥。
 */

export interface GrowthOverview {
  range: { days: number; from: string; to: string }
  events: {
    total: number
    byName: Record<string, number>
    byDay: Record<string, number>
    topUtmSources: Array<{ source: string; count: number }>
  }
  rfq: { total: number; byStatus: Record<string, number>; bySource: Record<string, number> }
  content: { total: number; published: number; draft: number }
  assistant: { conversations: number; messages: number; degraded: number }
  clips: { total: number; published: number }
  liveAttribution?: { total: number; byStatus: Record<string, number> }
  code?: number
  message?: string
}

export interface GrowthContentRow {
  id: string
  slug: string
  type: string
  title: string
  excerpt?: string | null
  body?: string
  status: string
  seo_title?: string | null
  seo_description?: string | null
  keywords?: string[] | null
  related_product_ids?: string[] | null
  faq?: Array<{ question: string; answer: string }> | null
  published_at?: string | null
  updated_at?: string | null
}

export interface GrowthRfqRow {
  id: string
  reference: string
  name: string
  phone?: string | null
  email?: string | null
  company?: string | null
  message: string
  items?: Array<Record<string, unknown>> | null
  delivery_date?: string | null
  source: string
  source_ref?: string | null
  consent: boolean
  status: string
  notes?: Array<{ at: string; by: string; text: string }> | null
  created_at?: string | null
}

export interface GrowthClipRow {
  id: string
  live_session_id: string
  title: string
  caption?: string | null
  hashtags?: string[] | null
  start_sec: number
  end_sec: number
  recording_url: string
  cover_url?: string | null
  platforms?: string[] | null
  product_ids?: string[] | null
  status: string
  published_at?: string | null
  created_at?: string | null
}

export interface GrowthConversationRow {
  id: string
  visitor_id: string
  context?: Record<string, unknown> | null
  provider?: string | null
  degraded?: boolean
  message_count?: number
  last_message_at?: string | null
  created_at?: string | null
}

export interface GrowthMessageRow {
  id: string
  role: string
  content: string
  provider?: string | null
  model?: string | null
  latency_ms?: number | null
  ai_generated?: boolean
  ai_label?: string | null
  created_at?: string | null
}

export interface GrowthListResponse<T> {
  items: T[]
  count: number
  page?: number
  limit?: number
}

export interface HealthDrilldown {
  kind: string
  label: string
  api_path: string
  metric_key?: string
}

export interface HealthOverall {
  score: number | null
  status: string
  coverage: number
  weights: Record<string, number>
  blocked_dimensions: string[]
  missing_dimensions: string[]
  explanation: string
}

export interface HealthDimension {
  key: string
  name: string
  weight: number
  status: string
  score: number | null
  window: string
  window_days: number | null
  formula: string
  reason: string | null
  evidence: Record<string, unknown>
  drilldown: HealthDrilldown | null
  missing_data: boolean
}

export interface HealthRiskSignal {
  code: string
  severity: string
  title: string
  detail: string
  dimension: string
  evidence: Record<string, unknown>
  suggested_action: string
  drilldown: HealthDrilldown | null
}

export interface HealthChecklistItem {
  key: string
  name: string
  category: string
  status: string
  detail: string
  evidence: Record<string, unknown>
  drilldown: HealthDrilldown | null
}

export interface HealthActionItem {
  id: string
  priority: string
  title: string
  detail: string
  source: string
  related: Record<string, unknown>
  drilldown: HealthDrilldown | null
  status: string
}

export interface HealthBlockedItem {
  source: string
  code: string
  reason: string
  dimension?: string
  checklist_key?: string
}

export interface HealthMissingDataItem {
  scope: string
  key: string
  status: string
  reason: string
}

export interface SellerHealthReport {
  report_version: string
  report_hash: string
  generated_at: string
  health_version: string
  metric_dict_version: string
  window: { days: number; from: string; to: string }
  scope_id: string
  overall: HealthOverall
  dimensions: HealthDimension[]
  risk_signals: HealthRiskSignal[]
  activation_checklist: HealthChecklistItem[]
  action_plan: HealthActionItem[]
  blocked: HealthBlockedItem[]
  missing_data: HealthMissingDataItem[]
  data_sources: Record<string, string>
  disclaimer: string
  code?: number
  message?: string
}

export class GrowthAdminError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = "GrowthAdminError"
    this.status = status
  }
}

/** 管理端请求：携带会话 Cookie，错误只透传后端 message */
export async function growthAdminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
        ? String((body as { message?: string }).message)
        : `请求失败 (${res.status})`
    throw new GrowthAdminError(message, res.status)
  }
  return (body ?? {}) as T
}

export function formatTime(value?: string | null): string {
  if (!value) return "-"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString("zh-CN", { hour12: false })
}

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

export const RFQ_STATUS_LABEL: Record<string, string> = {
  NEW: "新线索",
  CONTACTED: "已联系",
  QUALIFIED: "已确认意向",
  CLOSED: "已关闭",
}

export const RFQ_SOURCE_LABEL: Record<string, string> = {
  product: "商品详情",
  content: "内容中心",
  clip: "直播切片",
  assistant: "AI 助手",
  quote: "询价页",
}

export const CONTENT_TYPE_LABEL: Record<string, string> = {
  GUIDE: "指南",
  CASE: "案例",
  FAQ: "常见问题",
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "草稿",
  PUBLISHED: "已发布",
}

export const GROWTH_EVENT_LABEL: Record<string, string> = {
  page_view: "页面浏览",
  product_view: "商品浏览",
  search: "搜索",
  content_view: "内容浏览",
  rfq_submit: "询价提交",
  assistant_chat: "助手对话",
  clip_view: "切片浏览",
  live_view: "直播浏览",
}
