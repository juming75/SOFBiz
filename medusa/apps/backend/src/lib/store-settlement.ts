import { createHash } from "crypto"

import {
  amountToMinor,
  currencyDecimals,
  getM3StoreDefinition,
  minorToAmount,
} from "./m3-multi-store"

/**
 * M3-S1 按店周期结算领域内核。
 * 本文件只包含确定性校验、整数金额聚合、快照构造和状态机判断，不依赖 Medusa 容器、HTTP 或数据库。
 */

export const SETTLEMENT_STATUSES = ["draft", "confirmed"] as const
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number]

export const SETTLEMENT_ERROR_CODES = {
  notFound: 40410,
  statusConflict: 40904,
  periodOverlap: 40905,
  queryInvalid: 42216,
} as const

export const MAX_SETTLEMENT_WINDOW_DAYS = 366
const DAY_MS = 24 * 60 * 60 * 1000
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MINOR_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/

export class StoreSettlementError extends Error {
  readonly code: number
  readonly httpStatus: number
  readonly details?: Record<string, unknown>

  constructor(
    code: keyof typeof SETTLEMENT_ERROR_CODES | number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message)
    this.name = "StoreSettlementError"
    this.code = typeof code === "number" ? code : SETTLEMENT_ERROR_CODES[code]
    this.httpStatus = Math.floor(this.code / 100)
    this.details = details
  }
}

export type SettlementDateInput = string | Date

export interface SettlementWindow {
  periodStart: Date
  periodEnd: Date
  periodStartIso: string
  periodEndIso: string
}

export function parseSettlementBoundary(
  value: SettlementDateInput | null | undefined,
  fieldName = "period boundary"
): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new StoreSettlementError(SETTLEMENT_ERROR_CODES.queryInvalid, `${fieldName} 不是有效日期`)
    }
    return value
  }

  if (typeof value !== "string" || !value.trim()) {
    throw new StoreSettlementError(SETTLEMENT_ERROR_CODES.queryInvalid, `${fieldName} 必填且必须是 ISO 日期字符串`)
  }

  const raw = value.trim()
  const dateOnly = DATE_ONLY_PATTERN.exec(raw)
  if (dateOnly) {
    const year = Number(dateOnly[1])
    const month = Number(dateOnly[2])
    const day = Number(dateOnly[3])
    const parsed = new Date(Date.UTC(year, month - 1, day))
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new StoreSettlementError(SETTLEMENT_ERROR_CODES.queryInvalid, `${fieldName} 不是有效日历日期: ${raw}`)
    }
    return parsed
  }

  let normalized = raw.replace(" ", "T")
  if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized = `${normalized}Z`
  }

  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) {
    throw new StoreSettlementError(SETTLEMENT_ERROR_CODES.queryInvalid, `${fieldName} 不是有效 ISO 8601 日期: ${raw}`)
  }
  return parsed
}

export function normalizeSettlementWindow(input: {
  periodStart: SettlementDateInput
  periodEnd: SettlementDateInput
}): SettlementWindow {
  const periodStart = parseSettlementBoundary(input.periodStart, "period_start")
  const periodEnd = parseSettlementBoundary(input.periodEnd, "period_end")

  if (periodStart.getTime() >= periodEnd.getTime()) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      "period_start 必须早于 period_end，结算窗口使用半开区间 [period_start, period_end)"
    )
  }

  const spanMs = periodEnd.getTime() - periodStart.getTime()
  if (spanMs > MAX_SETTLEMENT_WINDOW_DAYS * DAY_MS) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      `结算窗口不能超过 ${MAX_SETTLEMENT_WINDOW_DAYS} 天；更长周期请拆分为多个结算单`,
      { maxWindowDays: MAX_SETTLEMENT_WINDOW_DAYS, actualWindowDays: spanMs / DAY_MS }
    )
  }

  return {
    periodStart,
    periodEnd,
    periodStartIso: periodStart.toISOString(),
    periodEndIso: periodEnd.toISOString(),
  }
}

export interface SettlementScope {
  storeCode: string
  currencyCode: string
  storeName: string
}

export function resolveSettlementScope(
  storeCodeInput: string | null | undefined,
  currencyCodeInput?: string | null
): SettlementScope {
  let store: ReturnType<typeof getM3StoreDefinition>
  try {
    store = getM3StoreDefinition(storeCodeInput)
  } catch (error) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      error instanceof Error ? error.message : "非法店铺",
      { reason: "unknown_store" }
    )
  }

  const currencyCode = (currencyCodeInput || store.currencyCode).trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      `结算币种必须是 3 位 ISO 4217 代码，收到: ${String(currencyCodeInput)}`,
      { reason: "invalid_currency" }
    )
  }

  if (currencyCode !== store.currencyCode.toUpperCase()) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      `店铺 ${store.code} 当前仅支持 ${store.currencyCode} 结算币种，收到 ${currencyCode}；本切片不做跨币种换算`,
      { reason: "unsupported_store_currency", supportedCurrency: store.currencyCode, requestedCurrency: currencyCode }
    )
  }

  return {
    storeCode: store.code,
    currencyCode: store.currencyCode.toUpperCase(),
    storeName: store.name,
  }
}

export function buildSettlementStatementKey(input: {
  storeCode: string
  currencyCode: string
  periodStart: SettlementDateInput
  periodEnd: SettlementDateInput
}): string {
  const storeCode = input.storeCode.trim()
  const currencyCode = input.currencyCode.trim().toUpperCase()
  const periodStart = parseSettlementBoundary(input.periodStart, "period_start")
  const periodEnd = parseSettlementBoundary(input.periodEnd, "period_end")
  const startMs = periodStart.getTime()
  const endMs = periodEnd.getTime()
  const digest = createHash("sha256")
    .update([storeCode, currencyCode, startMs, endMs].join("|"))
    .digest("hex")
    .slice(0, 16)
  return `stl_${storeCode}_${currencyCode}_${startMs}_${endMs}_${digest}`
}

export function parseSettlementMinor(value: unknown, currencyCode: string): bigint | null {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "bigint") return value
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null
    return amountToMinor(value.toFixed(currencyDecimals(currencyCode) + 2), currencyCode)
  }
  if (typeof value !== "string") return null

  const raw = value.trim().replace(/,/g, "")
  if (!MINOR_NUMBER_PATTERN.test(raw)) return null
  return amountToMinor(raw, currencyCode)
}

export function parseSettlementExpectedVersion(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null
  const parsed = typeof value === "number" ? value : Number(String(value).trim())
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      "expected_version 必须是大于 0 的整数",
      { reason: "invalid_expected_version", value: String(value) }
    )
  }
  return parsed
}

export interface SettlementOrderLike {
  id?: string | null
  display_id?: string | number | null
  created_at?: SettlementDateInput | null
  currency_code?: string | null
}

export interface SettlementSplitLike {
  id?: string | null
  split_key?: string | null
  order_id: string
  store_code?: string | null
  currency_code?: string | null
  gross_amount: unknown
  commission_amount?: unknown
  payable_amount: unknown
  sync_status?: string | null
  channel_order_id?: string | null
  ofbiz_order_id?: string | null
  created_at?: SettlementDateInput | null
  order_created_at?: SettlementDateInput | null
  order?: SettlementOrderLike | null
  order_exists?: boolean | null
}

export interface SettlementAfterSalesLike {
  id: string
  order_id?: string | null
  status: string
  requested_amount?: unknown
  currency_code?: string | null
  store_code?: string | null
  order_created_at?: SettlementDateInput | null
  order?: SettlementOrderLike | null
  payload?: ({
    store_code?: string | null
    requested_amount?: unknown
    currency_code?: string | null
    order_created_at?: SettlementDateInput | null
  } & Record<string, unknown>) | null
}

export type SettlementIssueSeverity = "blocking" | "excluded" | "warning"

export interface SettlementIssue {
  reason_code: string
  severity: SettlementIssueSeverity
  message: string
  source_type: "order_store_split" | "after_sales_case" | "settlement"
  source_id: string
  order_id?: string
  store_code?: string
  currency_code?: string
  amount_minor?: string
  details?: Record<string, unknown>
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
  order_created_at: string
  store_code: string
  currency_code: string
  status: "refunded"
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
  schema_version: "m3-s1-v1"
  statement_key: string
  store_code: string
  store_name: string
  currency_code: string
  period_start: string
  period_end: string
  period_boundary: "[period_start, period_end)"
  period_date_field: "order.created_at"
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

export interface SettlementMinorAmounts {
  grossMinor: bigint
  commissionMinor: bigint
  payableMinor: bigint
}

export function calculateSettlementTotals(input: {
  currencyCode: string
  splitAmounts: SettlementMinorAmounts[]
  refundMinors: bigint[]
}): SettlementTotals {
  const grossMinorTotal = input.splitAmounts.reduce((sum, line) => sum + line.grossMinor, 0n)
  const commissionMinorTotal = input.splitAmounts.reduce((sum, line) => sum + line.commissionMinor, 0n)
  const splitPayableMinorTotal = input.splitAmounts.reduce((sum, line) => sum + line.payableMinor, 0n)
  const refundMinorTotal = input.refundMinors.reduce((sum, value) => sum + value, 0n)
  const payableMinorTotal = splitPayableMinorTotal - commissionMinorTotal - refundMinorTotal

  return {
    currency_code: input.currencyCode,
    gross_minor: grossMinorTotal.toString(),
    commission_minor: commissionMinorTotal.toString(),
    refund_minor: refundMinorTotal.toString(),
    payable_minor: payableMinorTotal.toString(),
    gross_amount: minorToAmount(grossMinorTotal, input.currencyCode),
    commission_amount: minorToAmount(commissionMinorTotal, input.currencyCode),
    refund_amount: minorToAmount(refundMinorTotal, input.currencyCode),
    payable_amount: minorToAmount(payableMinorTotal, input.currencyCode),
  }
}

export interface BuildSettlementSnapshotInput {
  storeCode: string
  currencyCode?: string | null
  periodStart: SettlementDateInput
  periodEnd: SettlementDateInput
  splits: SettlementSplitLike[]
  afterSalesCases?: SettlementAfterSalesLike[]
}

function issueForSplit(
  severity: SettlementIssueSeverity,
  reasonCode: string,
  message: string,
  split: SettlementSplitLike,
  sourceId: string,
  extra?: Partial<SettlementIssue>
): SettlementIssue {
  return {
    reason_code: reasonCode,
    severity,
    message,
    source_type: "order_store_split",
    source_id: sourceId,
    order_id: split.order_id,
    store_code: split.store_code ?? undefined,
    currency_code: split.currency_code ?? undefined,
    ...extra,
  }
}

function issueForAfterSales(
  severity: SettlementIssueSeverity,
  reasonCode: string,
  message: string,
  refund: SettlementAfterSalesLike,
  extra?: Partial<SettlementIssue>
): SettlementIssue {
  return {
    reason_code: reasonCode,
    severity,
    message,
    source_type: "after_sales_case",
    source_id: refund.id,
    order_id: refund.order_id ?? undefined,
    store_code: refund.store_code ?? (refund.payload?.store_code ?? undefined),
    currency_code: refund.currency_code ?? refund.payload?.currency_code ?? undefined,
    ...extra,
  }
}

/**
 * 构造可持久化结算快照。所有金额在本函数内转为 bigint；只有通过同步/主键/币种/期间门禁的
 * split 才进入 included_splits 和金额汇总，其余进入 blocking_issues 或 excluded。
 */
export function buildSettlementSnapshot(input: BuildSettlementSnapshotInput): SettlementSnapshot {
  const scope = resolveSettlementScope(input.storeCode, input.currencyCode)
  const window = normalizeSettlementWindow({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  })
  const statementKey = buildSettlementStatementKey({
    storeCode: scope.storeCode,
    currencyCode: scope.currencyCode,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
  })

  const issues: SettlementIssue[] = []
  const includedSplits: IncludedSettlementSplit[] = []
  const includedRefunds: IncludedSettlementRefund[] = []

  for (const split of input.splits ?? []) {
    const sourceId = String(split.id ?? split.split_key ?? `${split.order_id}:${split.store_code ?? scope.storeCode}`)
    const storeCode = (split.store_code ?? scope.storeCode).trim()

    if (storeCode !== scope.storeCode) {
      issues.push(issueForSplit("excluded", "store_mismatch", "拆单属于其他店铺，不进入本店铺结算", split, sourceId))
      continue
    }

    if (split.order === null || split.order_exists === false) {
      issues.push(issueForSplit(
        "blocking",
        "order_missing",
        "拆单关联的 Medusa 订单不存在，不能确认结算",
        split,
        sourceId
      ))
      continue
    }

    const orderDateInput = split.order_created_at ?? split.order?.created_at ?? split.created_at ?? null
    if (!orderDateInput) {
      issues.push(issueForSplit(
        "blocking",
        "order_created_at_missing",
        "拆单缺少订单创建时间，无法确定结算期间",
        split,
        sourceId
      ))
      continue
    }

    let orderDate: Date
    try {
      orderDate = parseSettlementBoundary(orderDateInput, "order.created_at")
    } catch {
      issues.push(issueForSplit(
        "blocking",
        "order_created_at_invalid",
        "拆单订单创建时间不是有效日期",
        split,
        sourceId
      ))
      continue
    }

    const orderCreatedAtIso = orderDate.toISOString()
    if (orderDate.getTime() < window.periodStart.getTime() || orderDate.getTime() >= window.periodEnd.getTime()) {
      issues.push(issueForSplit(
        "excluded",
        "outside_period",
        "订单创建时间不在结算半开区间内",
        split,
        sourceId,
        { details: { order_created_at: orderCreatedAtIso } }
      ))
      continue
    }

    const currencyCode = (split.currency_code ?? scope.currencyCode).trim().toUpperCase()
    const splitProblems: SettlementIssue[] = []

    if (currencyCode !== scope.currencyCode) {
      splitProblems.push(issueForSplit(
        "blocking",
        "currency_mismatch",
        `拆单币种 ${currencyCode} 与结算币种 ${scope.currencyCode} 不一致，本切片不做汇率换算`,
        split,
        sourceId,
        { currency_code: currencyCode }
      ))
    }

    const grossMinor = parseSettlementMinor(split.gross_amount, currencyCode)
    if (grossMinor === null) {
      splitProblems.push(issueForSplit(
        "blocking",
        "invalid_gross_amount",
        "拆单 gross_amount 缺失或无法解析",
        split,
        sourceId,
        { amount_minor: String(split.gross_amount ?? "") }
      ))
    }

    const payableMinor = parseSettlementMinor(split.payable_amount, currencyCode)
    if (payableMinor === null) {
      splitProblems.push(issueForSplit(
        "blocking",
        "invalid_payable_amount",
        "拆单 payable_amount 缺失或无法解析",
        split,
        sourceId,
        { amount_minor: String(split.payable_amount ?? "") }
      ))
    }

    const commissionMinor = split.commission_amount === undefined || split.commission_amount === null
      ? 0n
      : parseSettlementMinor(split.commission_amount, currencyCode)
    if (commissionMinor === null) {
      splitProblems.push(issueForSplit(
        "blocking",
        "invalid_commission_amount",
        "拆单 commission_amount 无法解析",
        split,
        sourceId,
        { amount_minor: String(split.commission_amount ?? "") }
      ))
    }

    if (split.sync_status !== "synced") {
      splitProblems.push(issueForSplit(
        "blocking",
        "sync_not_synced",
        `拆单 OFBiz 同步状态必须为 synced，当前为 ${String(split.sync_status ?? "empty")}`,
        split,
        sourceId,
        { details: { sync_status: split.sync_status ?? null } }
      ))
    }

    const missingReferences = [
      split.channel_order_id ? null : "channel_order_id",
      split.ofbiz_order_id ? null : "ofbiz_order_id",
    ].filter((field): field is string => Boolean(field))
    if (missingReferences.length > 0) {
      splitProblems.push(issueForSplit(
        "blocking",
        "missing_erp_reference",
        "拆单缺少渠道单号或 OFBiz 订单号，不能进入可确认明细",
        split,
        sourceId,
        { details: { missing_fields: missingReferences } }
      ))
    }

    if (splitProblems.length > 0) {
      issues.push(...splitProblems)
      continue
    }

    includedSplits.push({
      split_id: String(split.id ?? sourceId),
      split_key: String(split.split_key ?? sourceId),
      order_id: split.order_id,
      order_display_id: split.order?.display_id === undefined || split.order?.display_id === null
        ? null
        : String(split.order.display_id),
      store_code: storeCode,
      currency_code: currencyCode,
      order_created_at: orderCreatedAtIso,
      gross_minor: (grossMinor as bigint).toString(),
      commission_minor: (commissionMinor as bigint).toString(),
      payable_minor: (payableMinor as bigint).toString(),
      gross_amount: minorToAmount(grossMinor as bigint, currencyCode),
      commission_amount: minorToAmount(commissionMinor as bigint, currencyCode),
      payable_amount: minorToAmount(payableMinor as bigint, currencyCode),
      channel_order_id: split.channel_order_id ?? null,
      ofbiz_order_id: split.ofbiz_order_id ?? null,
    })
  }

  for (const refund of input.afterSalesCases ?? []) {
    const payloadStoreCode = refund.payload?.store_code
    const storeCode = (refund.store_code ?? payloadStoreCode ?? scope.storeCode).toString().trim()

    if (storeCode !== scope.storeCode) {
      issues.push(issueForAfterSales(
        "excluded",
        "refund_store_mismatch",
        "售后单属于其他店铺，不进入本店铺结算",
        refund,
        { store_code: storeCode }
      ))
      continue
    }

    if (refund.status !== "refunded") {
      issues.push(issueForAfterSales(
        "excluded",
        "refund_not_refunded",
        `售后单状态为 ${refund.status}，仅 refunded 状态计入退款汇总`,
        refund,
        { details: { status: refund.status } }
      ))
      continue
    }

    const currencyCode = (
      refund.currency_code ??
      refund.payload?.currency_code ??
      scope.currencyCode
    ).toString().trim().toUpperCase()
    if (currencyCode !== scope.currencyCode) {
      issues.push(issueForAfterSales(
        "blocking",
        "refund_currency_mismatch",
        `售后退款币种 ${currencyCode} 与结算币种 ${scope.currencyCode} 不一致`,
        refund,
        { currency_code: currencyCode }
      ))
      continue
    }

    const refundOrderDateInput =
      refund.order_created_at ??
      refund.order?.created_at ??
      refund.payload?.order_created_at ??
      null
    if (!refund.order_id || !refundOrderDateInput) {
      issues.push(issueForAfterSales(
        "blocking",
        "refund_order_period_missing",
        "退款必须关联订单并可读取原订单创建时间，才能按订单账期唯一归属",
        refund
      ))
      continue
    }

    let refundOrderDate: Date
    try {
      refundOrderDate = parseSettlementBoundary(refundOrderDateInput, "refund.order.created_at")
    } catch {
      issues.push(issueForAfterSales(
        "blocking",
        "refund_order_period_invalid",
        "退款关联订单的创建时间不是有效日期",
        refund
      ))
      continue
    }

    const refundOrderCreatedAtIso = refundOrderDate.toISOString()
    if (
      refundOrderDate.getTime() < window.periodStart.getTime() ||
      refundOrderDate.getTime() >= window.periodEnd.getTime()
    ) {
      issues.push(issueForAfterSales(
        "excluded",
        "refund_outside_period",
        "退款按原订单创建时间归属，订单不在当前结算半开区间内，避免相邻账期重复扣减",
        refund,
        { details: { order_created_at: refundOrderCreatedAtIso } }
      ))
      continue
    }

    const requestedAmount = refund.requested_amount ?? refund.payload?.requested_amount
    const requestedMinor = parseSettlementMinor(requestedAmount, currencyCode)
    if (requestedMinor === null) {
      issues.push(issueForAfterSales(
        "blocking",
        "invalid_refund_amount",
        "已退款售后单 requested_amount 缺失或无法解析",
        refund,
        { amount_minor: String(requestedAmount ?? "") }
      ))
      continue
    }

    includedRefunds.push({
      after_sales_id: refund.id,
      order_id: refund.order_id ?? null,
      order_created_at: refundOrderCreatedAtIso,
      store_code: storeCode,
      currency_code: currencyCode,
      status: "refunded",
      requested_minor: requestedMinor.toString(),
      requested_amount: minorToAmount(requestedMinor, currencyCode),
    })
  }

  const totals = calculateSettlementTotals({
    currencyCode: scope.currencyCode,
    splitAmounts: includedSplits.map((line) => ({
      grossMinor: BigInt(line.gross_minor),
      commissionMinor: BigInt(line.commission_minor),
      payableMinor: BigInt(line.payable_minor),
    })),
    refundMinors: includedRefunds.map((line) => BigInt(line.requested_minor)),
  })
  const payableMinorTotal = BigInt(totals.payable_minor)

  const warnings: SettlementIssue[] = []
  if (payableMinorTotal < 0n) {
    warnings.push({
      reason_code: "negative_payable",
      severity: "warning",
      message: "结算应付金额为负数；确认前必须由操作员显式 acknowledge_negative=true 并记录审计",
      source_type: "settlement",
      source_id: statementKey,
      store_code: scope.storeCode,
      currency_code: scope.currencyCode,
      amount_minor: payableMinorTotal.toString(),
    })
  }

  const blockingIssues = issues.filter((issue) => issue.severity === "blocking")
  const excluded = issues.filter((issue) => issue.severity === "excluded")
  const includedOrderIds = new Set(includedSplits.map((line) => line.order_id))

  return {
    schema_version: "m3-s1-v1",
    statement_key: statementKey,
    store_code: scope.storeCode,
    store_name: scope.storeName,
    currency_code: scope.currencyCode,
    period_start: window.periodStartIso,
    period_end: window.periodEndIso,
    period_boundary: "[period_start, period_end)",
    period_date_field: "order.created_at",
    source_split_ids: includedSplits.map((line) => line.split_id),
    source_refund_ids: includedRefunds.map((line) => line.after_sales_id),
    included_splits: includedSplits,
    included_refunds: includedRefunds,
    excluded,
    blocking_issues: blockingIssues,
    warnings,
    counts: {
      included_split_count: includedSplits.length,
      included_order_count: includedOrderIds.size,
      included_refund_count: includedRefunds.length,
      excluded_count: excluded.length,
      blocking_issue_count: blockingIssues.length,
      warning_count: warnings.length,
    },
    totals,
  }
}

export interface SettlementPeriodLike {
  period_start: SettlementDateInput
  period_end: SettlementDateInput
}

export function settlementPeriodsOverlap(a: SettlementPeriodLike, b: SettlementPeriodLike): boolean {
  const left = normalizeSettlementWindow({ periodStart: a.period_start, periodEnd: a.period_end })
  const right = normalizeSettlementWindow({ periodStart: b.period_start, periodEnd: b.period_end })
  return left.periodStart.getTime() < right.periodEnd.getTime()
    && right.periodStart.getTime() < left.periodEnd.getTime()
}

export interface ConfirmedSettlementPeriod extends SettlementPeriodLike {
  id?: string
  status?: string
  store_code?: string
  currency_code?: string
}

export function findOverlappingConfirmedPeriod(
  target: SettlementPeriodLike,
  confirmedPeriods: ConfirmedSettlementPeriod[]
): ConfirmedSettlementPeriod | undefined {
  return (confirmedPeriods ?? []).find((candidate) => {
    if (candidate.status && candidate.status !== "confirmed") return false
    return settlementPeriodsOverlap(target, candidate)
  })
}

export interface AssertSettlementConfirmableInput {
  status: SettlementStatus | string
  version: number
  expectedVersion?: number | null
  blockingIssueCount?: number
  payableMinor?: bigint | string | number | null
  currencyCode?: string | null
  acknowledgeNegative?: boolean
  periodStart: SettlementDateInput
  periodEnd: SettlementDateInput
  existingConfirmedPeriods?: ConfirmedSettlementPeriod[]
}

export function assertSettlementConfirmable(input: AssertSettlementConfirmableInput): { confirmed: true } {
  if (input.status !== "draft") {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.statusConflict,
      `只有 draft 结算单可以确认，当前状态为 ${String(input.status)}；confirmed 结算单已冻结`,
      { reason: "settlement_not_draft", current_status: input.status }
    )
  }

  if (!Number.isInteger(input.version) || input.version < 1) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.statusConflict,
      "结算单 version 非法，无法执行乐观锁确认",
      { reason: "invalid_version", version: input.version }
    )
  }

  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== null &&
    input.expectedVersion !== input.version
  ) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.statusConflict,
      `结算单版本已变化：expected_version=${input.expectedVersion}, current_version=${input.version}`,
      { reason: "version_conflict", expected_version: input.expectedVersion, current_version: input.version }
    )
  }

  if ((input.blockingIssueCount ?? 0) > 0) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.statusConflict,
      `结算单仍有 ${input.blockingIssueCount} 个 blocking issue，不能确认；请先处理同步、币种或缺失引用`,
      { reason: "blocking_issues_present", blocking_issue_count: input.blockingIssueCount }
    )
  }

  const overlap = findOverlappingConfirmedPeriod(
    { period_start: input.periodStart, period_end: input.periodEnd },
    input.existingConfirmedPeriods ?? []
  )
  if (overlap) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.periodOverlap,
      "同店铺、同币种已存在时间区间重叠的 confirmed 结算单，不能重复确认",
      { reason: "confirmed_period_overlap", existing_settlement_id: overlap.id ?? null }
    )
  }

  const currencyCode = input.currencyCode || "CNY"
  const payableMinor = input.payableMinor === undefined || input.payableMinor === null
    ? 0n
    : typeof input.payableMinor === "bigint"
      ? input.payableMinor
      : parseSettlementMinor(input.payableMinor, currencyCode)
  if (payableMinor === null) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      "payable_minor 无法解析，不能确认结算单",
      { reason: "invalid_payable_minor" }
    )
  }

  if (payableMinor < 0n && input.acknowledgeNegative !== true) {
    throw new StoreSettlementError(
      SETTLEMENT_ERROR_CODES.queryInvalid,
      "负应付结算单必须显式传递 acknowledge_negative=true 后才能确认",
      { reason: "negative_payable_ack_required", payable_minor: payableMinor.toString() }
    )
  }

  return { confirmed: true }
}
