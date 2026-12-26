/**
 * ERP 集成运营台（M4 Task 6）共享类型、请求封装与格式化。
 * 字段与 /admin/erp/* 管理端路由（order-sync / after-sales / reconciliation）保持一致。
 * 仅使用管理端会话 Cookie（credentials: include），不接触任何鉴权 Token / Webhook Secret。
 */

export interface ErpOrderStoreSplit {
  id: string
  split_key?: string
  order_id: string
  store_code: string
  currency_code?: string
  item_ids?: string[] | null
  items_amount?: string | number | null
  shipping_amount?: string | number | null
  tax_amount?: string | number | null
  discount_amount?: string | number | null
  payable_amount?: string | number | null
  status?: string
  sync_status?: "pending" | "synced" | "failed" | string
  channel_order_id?: string | null
  ofbiz_order_id?: string | null
  sync_error?: string | null
  attempts?: number | null
  synced_at?: string | null
}

export interface ErpOrderSync {
  id: string
  order_id: string
  channel_order_id?: string | null
  ofbiz_order_id?: string | null
  status: "pending" | "synced" | "failed" | string
  attempts?: number | null
  idempotency_key?: string | null
  last_error?: string | null
  response?: Record<string, unknown> | null
  splits?: ErpOrderStoreSplit[]
  synced_at?: string | null
  next_retry_at?: string | null
  created_at?: string | null
  updated_at?: string | null
}

export interface AfterSalesItem {
  title?: string | null
  name?: string | null
  sku?: string | null
  variant_id?: string | null
  product_id?: string | null
  quantity?: number | string | null
  unit_price?: number | string | null
  amount?: number | string | null
  [key: string]: unknown
}

export interface AfterSalesStatusEvent {
  eventId?: string
  channelAfterSaleId?: string
  channelOrderId?: string
  ofbizReturnId?: string
  ofbizDisputeId?: string
  status?: string
  occurredAt?: string
  message?: string
}

export interface AfterSalesPayload {
  lastStatusEvent?: AfterSalesStatusEvent | null
  [key: string]: unknown
}

export interface ErpAfterSalesCase {
  id: string
  order_id: string
  channel_order_id?: string | null
  type: "return" | "refund" | "exchange" | "quality_dispute" | string
  status:
    | "submitted"
    | "pushed"
    | "accepted"
    | "received"
    | "refunded"
    | "rejected"
    | "cancelled"
    | "failed"
    | string
  reason_code?: string | null
  reason?: string | null
  description?: string | null
  items?: AfterSalesItem[] | null
  requested_amount?: string | null
  currency_code?: string | null
  customer_id?: string | null
  customer_email?: string | null
  ofbiz_doc_id?: string | null
  ofbiz_return_id?: string | null
  ofbiz_dispute_id?: string | null
  idempotency_key?: string | null
  sync_status: "pending" | "synced" | "failed" | string
  attempts?: number | null
  last_error?: string | null
  last_event_id?: string | null
  last_event_at?: string | null
  payload?: AfterSalesPayload | null
  synced_at?: string | null
  created_at?: string | null
  updated_at?: string | null
}

export interface ReconciliationIssue {
  type: string
  severity: "error" | "warning" | string
  medusaOrderId?: string
  channelOrderId?: string
  ofbizOrderId?: string
  afterSaleId?: string
  ofbizAfterSaleId?: string
  field?: string
  expected?: unknown
  actual?: unknown
  message: string
}

export interface ReconciliationSummary {
  ordersTotal?: number
  ordersMatched?: number
  orderAmountMismatches?: number
  lineMismatches?: number
  afterSalesTotal?: number
  afterSalesMatched?: number
  refundAmountMismatches?: number
  issueCount?: number
  [key: string]: unknown
}

export interface ReconciliationTotals {
  remoteOrderCount?: number
  remoteAfterSaleCount?: number
  localOrderCount?: number
  localAfterSaleCount?: number
  orderIds?: string[]
  [key: string]: unknown
}

export interface ErpReconciliationReport {
  id: string
  report_key: string
  report_date?: string
  window_start?: string
  window_end?: string
  scope?: string
  status: "zero_diff" | "has_diff" | "incomplete" | string
  issue_count?: number
  totals?: ReconciliationTotals | null
  summary?: ReconciliationSummary | null
  issues?: ReconciliationIssue[] | null
  generated_at?: string
  created_at?: string | null
  updated_at?: string | null
}

export interface ReconciliationWindow {
  date?: string
  scope?: string
  windowStart?: string
  windowEnd?: string
  reportKey?: string
}

/** POST /admin/erp/reconciliation 的响应体；有差异时 HTTP 409，但结构相同 */
export interface ReconciliationRunResult {
  report?: ErpReconciliationReport | null
  window?: ReconciliationWindow
  status: string
  issueCount: number
  summary?: ReconciliationSummary | null
  totals?: ReconciliationTotals | null
  issues?: ReconciliationIssue[] | null
  code?: number
  message?: string
}

export interface ListResponse<T> {
  items: T[]
  count: number
}

export interface SettlementIssue {
  reason_code: string
  severity: "blocking" | "excluded" | "warning" | string
  message: string
  source_type: "order_store_split" | "after_sales_case" | "settlement" | string
  source_id: string
  order_id?: string
  store_code?: string
  currency_code?: string
  amount_minor?: string
  details?: Record<string, unknown> | null
}

export interface IncludedSettlementSplit {
  split_id: string
  split_key: string
  order_id: string
  order_display_id: string | null
  store_code: string
  currency_code: string
  order_created_at: string
  gross_minor: string
  commission_minor: string
  payable_minor: string
  gross_amount: string
  commission_amount: string
  payable_amount: string
  channel_order_id: string | null
  ofbiz_order_id: string | null
}

export interface IncludedSettlementRefund {
  after_sales_id: string
  order_id: string | null
  order_created_at?: string | null
  store_code: string
  currency_code: string
  status: "refunded" | string
  requested_minor: string
  requested_amount: string
}

export interface SettlementTotals {
  currency_code: string
  gross_minor: string
  commission_minor: string
  refund_minor: string
  payable_minor: string
  gross_amount: string
  commission_amount: string
  refund_amount: string
  payable_amount: string
}

export interface SettlementSnapshot {
  schema_version: "m3-s1-v1" | string
  statement_key: string
  store_code: string
  store_name: string
  currency_code: string
  period_start: string
  period_end: string
  period_boundary?: "[period_start, period_end)" | string
  period_date_field?: "order.created_at" | string
  source_split_ids: string[]
  source_refund_ids: string[]
  included_splits: IncludedSettlementSplit[]
  included_refunds: IncludedSettlementRefund[]
  excluded: SettlementIssue[]
  blocking_issues: SettlementIssue[]
  warnings: SettlementIssue[]
  counts: {
    included_split_count: number
    included_order_count: number
    included_refund_count: number
    excluded_count: number
    blocking_issue_count: number
    warning_count: number
  }
  totals: SettlementTotals
}

export interface SettlementStatement {
  id: string
  statement_key: string
  store_code: string
  period_start: string
  period_end: string
  currency_code: string
  status: "draft" | "confirmed" | string
  source_split_ids?: string[] | null
  line_count?: number | null
  order_count?: number | null
  version: number
  snapshot?: SettlementSnapshot | null
  created_by?: string | null
  confirmed_by?: string | null
  confirmed_at?: string | null
  metadata?: Record<string, unknown> | null
  gross_amount?: string | number | null
  commission_amount?: string | number | null
  refund_amount?: string | number | null
  payable_amount?: string | number | null
  created_at?: string | null
  updated_at?: string | null
}

export interface SettlementListResponse {
  items: SettlementStatement[]
  count: number
  limit?: number
  offset?: number
}

export interface SettlementGenerateResult {
  statement: SettlementStatement
  created?: boolean
  reused?: boolean
  regenerated?: boolean
}

export interface SettlementConfirmResult {
  statement: SettlementStatement
  confirmed?: boolean
  reused?: boolean
}

export const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  confirmed: "已确认",
}

export const SETTLEMENT_STORE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "default", label: "CarpAI 渠道默认店（CNY）" },
  { value: "carton", label: "纸箱包装店（CNY）" },
  { value: "cable", label: "工业线缆店（CNY）" },
  { value: "sensor", label: "传感器店（CNY）" },
  { value: "steel", label: "钢材供应链店（CNY）" },
]

export const ORDER_SYNC_STATUS_LABEL: Record<string, string> = {
  pending: "待同步",
  synced: "已同步",
  failed: "同步失败",
}

export const SYNC_STATUS_LABEL: Record<string, string> = {
  pending: "待推送",
  synced: "已同步",
  failed: "推送失败",
}

export const AFTER_SALES_TYPE_LABEL: Record<string, string> = {
  return: "退货",
  refund: "退款",
  exchange: "换货",
  quality_dispute: "质量异议",
}

export const AFTER_SALES_STATUS_LABEL: Record<string, string> = {
  submitted: "已提交",
  pushed: "已推送 OFBiz",
  accepted: "OFBiz 已受理",
  received: "退货已签收",
  refunded: "已退款",
  rejected: "已拒绝",
  cancelled: "已取消",
  failed: "处理失败",
}

export const RECON_STATUS_LABEL: Record<string, string> = {
  zero_diff: "无差异",
  has_diff: "存在差异",
  incomplete: "对账不完整",
}

export const ISSUE_TYPE_LABEL: Record<string, string> = {
  missing_order_sync: "订单未同步",
  missing_erp_order: "ERP 缺订单",
  amount_mismatch: "金额不一致",
  line_mismatch: "订单行不一致",
  missing_after_sale: "售后未同步",
  refund_mismatch: "退款金额不一致",
  status_mismatch: "状态不一致",
}

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

export class ErpApiError extends Error {
  status: number
  payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "ErpApiError"
    this.status = status
    this.payload = payload
  }
}

/** 统一管理端请求：携带会话 Cookie，JSON 解析，错误只透传后端 message，不拼接任何鉴权头 */
export async function erpFetch<T>(path: string, init?: RequestInit): Promise<T> {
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
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new ErpApiError(message, res.status, body)
  }
  return (body ?? {}) as T
}

/**
 * 触发对账。后端在 issueCount > 0 时返回 409，但响应体仍是完整报告，
 * 这里把 409 视为可展示的正常业务结果返回；其余非 2xx 才抛错。
 */
export async function triggerReconciliation(payload: {
  date?: string
  window_start?: string
  window_end?: string
  /** 契约文档中的驼峰别名；当前后端读取 snake_case，同时发送以兼容后续版本 */
  windowStart?: string
  windowEnd?: string
  persist: boolean
}): Promise<{ httpStatus: number; result: ReconciliationRunResult }> {
  const res = await fetch("/admin/erp/reconciliation", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => null)) as ReconciliationRunResult | null
  if (res.status === 409 && data && Array.isArray(data.issues)) {
    return { httpStatus: 409, result: data }
  }
  if (!res.ok) {
    const message =
      data && typeof data.message === "string" ? data.message : `对账触发失败 (${res.status})`
    throw new ErpApiError(message, res.status, data)
  }
  if (!data) {
    throw new ErpApiError("对账响应解析失败", res.status, null)
  }
  return { httpStatus: res.status, result: data }
}

export function formatTime(value?: string | Date | null): string {
  if (!value) return "-"
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString("zh-CN", { hour12: false })
}

export function formatDate(value?: string | null): string {
  if (!value) return "-"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString("zh-CN", { hour12: false })
}

/** expected/actual 等 JSON 差异值的紧凑展示 */
export function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return "null"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export function issueSuggestedAction(type: string): string {
  switch (type) {
    case "missing_order_sync":
      return "在「订单同步」页对该订单点击重试，待状态变为已同步后重新对账"
    case "missing_erp_order":
      return "检查 OFBiz 适配器与销售订单是否创建成功，必要时重试订单同步"
    case "amount_mismatch":
      return "核对 Medusa 订单总额与 OFBiz grandTotal，确认渠道优惠/运费口径，必要时人工调账"
    case "line_mismatch":
      return "核对订单行数量与行外部 ID 映射，必要时重试订单推送"
    case "missing_after_sale":
      return "在「售后同步」页对该售后单点击重试，并确认 OFBiz Return/Dispute 已建档"
    case "refund_mismatch":
      return "核对申请退款金额与 OFBiz 退款单金额，排查部分退款/币种差异"
    case "status_mismatch":
      return "等待 OFBiz 状态 Webhook 回传，或在 OFBiz 后台人工核对售后状态"
    default:
      return "人工核对 Medusa 与 OFBiz 两侧单据后处理"
  }
}
