import { createHash } from "crypto"
import {
  computeSellerMetrics,
  METRIC_BY_KEY,
  METRIC_DICT_VERSION,
  type MetricResult,
  type SellerMetricsInput,
} from "./metrics"

/**
 * P2 卖家健康度、风险信号、上线激活清单与周度诊断报告（纯函数，便于表驱动单测）。
 * 契约见 contracts/mappings/seller-health.md。
 * 缺失数据/不可用数据源如实标注 unavailable/degraded/blocked，不伪造分数与结论。
 */

export const HEALTH_VERSION = "2026-12-27.1"
export const HEALTH_CONTENT_FRESH_DAYS = 14
export const HEALTH_CONTENT_STALE_DAYS = 30
export const HEALTH_HIGH_TURNOVER_DAYS = 120
export const HEALTH_NO_TRAFFIC_MIN_DAYS = 3

export type HealthDimensionStatus = "ok" | "degraded" | "unavailable" | "blocked"
export type HealthSeverity = "high" | "medium" | "low"

export interface HealthDimensionDefinition {
  key: string
  name: string
  weight: number
  window: string
  formula: string
  missing_policy: string
}

export const HEALTH_DIMENSIONS: HealthDimensionDefinition[] = [
  {
    key: "traffic",
    name: "流量",
    weight: 0.2,
    window: "metrics_window",
    formula: "基于 traffic_source_quality 指标按阈值/目标线性评分（0-100，达标线 60）",
    missing_policy: "无触达/事件/外部流量观测→unavailable；仅有事件或外部观测缺归因触达→degraded（不给分，不参与加权）",
  },
  {
    key: "conversion",
    name: "转化",
    weight: 0.2,
    window: "metrics_window",
    formula: "product_view_to_cart_rate 与 inquiry_order_conversion_rate 可计算项评分的算术平均",
    missing_policy: "无商品访问/询盘/订单→unavailable；仅有询盘或订单但转化率不可计算→degraded（不给分）",
  },
  {
    key: "fulfillment",
    name: "履约",
    weight: 0.15,
    window: "metrics_window",
    formula: "以 return_rate（越低越好，按阈值/目标反向评分）代理；发货时效数据源未接入时不伪造",
    missing_policy: "无成交订单→unavailable；退货率不可计算→degraded",
  },
  {
    key: "inventory",
    name: "库存",
    weight: 0.1,
    window: "stocking_latest_snapshot",
    formula: "100 × (STOCK×1 + TRIAL×0.6) / (STOCK + TRIAL + DO_NOT_STOCK)；INSUFFICIENT_DATA 不计入并降级",
    missing_policy: "OFBiz 不可用→blocked；无建议快照→unavailable；全部数据不足→degraded（不给分）",
  },
  {
    key: "margin",
    name: "毛利",
    weight: 0.2,
    window: "metrics_window",
    formula: "基于 real_gross_margin 按阈值/目标线性评分；为负记 0 并触发风险",
    missing_policy: "无落地成本快照/OFBiz 不可用→unavailable/blocked（不伪造 0）",
  },
  {
    key: "compliance",
    name: "合规",
    weight: 0.1,
    window: "as_of_snapshot",
    formula: "100 × VERIFIED_ACTIVE / (VERIFIED_ACTIVE + 待复核 + 草稿 + 过期 + 未来生效)；无已复核生效规则不给分",
    missing_policy: "OFBiz 不可用→blocked；无规则→unavailable；全部未复核/过期→degraded（不给分，不视为合规通过）",
  },
  {
    key: "content",
    name: "内容更新",
    weight: 0.05,
    window: "content_freshness_30d",
    formula: "0.6×新鲜度（≤14天100/≤30天70/≤60天40/>60天10）+ 0.4×已发布内容SEO完整率（标题+描述）",
    missing_policy: "无任何内容→unavailable；仅草稿无已发布→degraded（不给分）",
  },
]

export const HEALTH_DIMENSION_BY_KEY: Record<string, HealthDimensionDefinition> = Object.fromEntries(
  HEALTH_DIMENSIONS.map((item) => [item.key, item])
)

export interface HealthDrilldown {
  kind: string
  label: string
  api_path: string
  metric_key?: string
}

export interface HealthContentRow {
  id?: string
  status: string
  seo_title?: string | null
  seo_description?: string | null
  keywords?: unknown
  published_at?: Date | string | null
  updated_at?: Date | string | null
  created_at?: Date | string | null
}

export interface HealthComplianceRuleRow {
  ruleId?: string
  ruleCode: string
  version?: string
  categoryCode?: string
  marketCode?: string
  ruleTypeId?: string
  statusId: string
  effectiveFrom?: string | Date | null
  effectiveTo?: string | Date | null
  reviewedAt?: string | Date | null
  mandatory?: boolean
  estimatedCost?: string | number | null
}

export interface HealthComplianceInput {
  status: "ok" | "blocked" | "unavailable"
  rules: HealthComplianceRuleRow[]
  reason?: string | null
}

export interface HealthStockingAdviceRow {
  adviceId?: string
  warehouseId?: string
  productId?: string
  categoryCode?: string
  marketCode?: string
  adviceType?: string
  score?: string | number | null
  gaps?: unknown
  signalsSnapshot?: Record<string, unknown> | null
  asOfDate?: string
}

export interface HealthStockingInput {
  status: "ok" | "blocked" | "unavailable"
  advice: HealthStockingAdviceRow[]
  activeRuleVersionId?: string | null
  reason?: string | null
}

export interface HealthSiteInput {
  productCount: number | null
  productCountError?: string | null
  shippingOptionCount: number | null
  shippingOptionError?: string | null
  paymentProviderCount: number | null
  paymentProviderError?: string | null
}

export interface SellerHealthInput {
  metrics: SellerMetricsInput
  contents: HealthContentRow[]
  compliance: HealthComplianceInput
  stocking: HealthStockingInput
  site: HealthSiteInput
}

export interface HealthOverall {
  score: number | null
  status: HealthDimensionStatus
  coverage: number
  weights: Record<string, number>
  blocked_dimensions: string[]
  missing_dimensions: string[]
  explanation: string
}

export interface HealthDimensionResult {
  key: string
  name: string
  weight: number
  status: HealthDimensionStatus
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
  severity: HealthSeverity
  title: string
  detail: string
  dimension: string
  evidence: Record<string, unknown>
  suggested_action: string
  drilldown: HealthDrilldown | null
}

export interface ActivationChecklistItem {
  key: string
  name: string
  category: string
  status: "done" | "pending" | "blocked"
  detail: string
  evidence: Record<string, unknown>
  drilldown: HealthDrilldown | null
}

export interface HealthActionItem {
  id: string
  priority: "P0" | "P1" | "P2"
  title: string
  detail: string
  source: "risk" | "checklist"
  related: Record<string, unknown>
  drilldown: HealthDrilldown | null
  status: "todo" | "blocked"
}

export interface HealthBlockedItem {
  source: string
  code: string
  reason: string
  dimension?: string
  checklist_key?: string
}

export interface HealthMissingDataItem {
  scope: "dimension" | "metric"
  key: string
  status: string
  reason: string
}

export interface ComplianceStateSummary {
  total: number
  verifiedActive: number
  pendingReview: number
  draft: number
  expired: number
  scheduled: number
  superseded: number
  expiredRuleCodes: string[]
  pendingRuleCodes: string[]
  verifiedRuleCodes: string[]
}

export interface StockingSummary {
  total: number
  stock: number
  trial: number
  doNotStock: number
  insufficient: number
  highTurnover: number
  slowMoving: number
  gapCount: number
  slowMovingAdvice: Array<Record<string, unknown>>
}

export interface ContentSummary {
  total: number
  published: number
  draft: number
  seoComplete: number
  latestPublishedAt: string | null
  daysSinceLatest: number | null
  freshnessScore: number
  seoScore: number
}

export interface SellerHealthSnapshot {
  health_version: string
  metric_dict_version: string
  window: { days: number; from: string; to: string }
  scope_id: string
  overall: HealthOverall
  dimensions: HealthDimensionResult[]
  risk_signals: HealthRiskSignal[]
  activation_checklist: ActivationChecklistItem[]
  action_plan: HealthActionItem[]
  blocked: HealthBlockedItem[]
  missing_data: HealthMissingDataItem[]
  metrics: MetricResult[]
  data_sources: Record<string, string>
  disclaimer: string
}

export interface HealthReport extends SellerHealthSnapshot {
  report_version: string
  report_hash: string
  generated_at: string
}

const DAY_MS = 24 * 60 * 60 * 1000

const HEALTH_DISCLAIMER =
  "本报告为只读诊断结果，不自动改价、不自动下采购单、不自动申报；合规结论以商家财务复核的 VERIFIED 规则为准；缺失/blocked 项未参与评分，不伪造数据。"

const DATA_SOURCES: Record<string, string> = {
  metrics: "growth（events/rfqs/conversions/touches/traffic_observations）+ erp after-sales + OFBiz margin summary",
  compliance: "OFBiz /rest/carpai/compliance/rules（只读）",
  inventory: "OFBiz /rest/carpai/stocking/advice + /stocking/rules（只读）",
  content: "Medusa growth_content（只读）",
  site: "Medusa product / fulfillment / payment 模块只读计数",
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function parseNum(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "string" && value.trim()) {
    const num = Number(value.trim())
    return Number.isFinite(num) ? num : null
  }
  return null
}

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(Math.max(value, min), max)
}

function inWindow(value: Date | string | null | undefined, from: Date, to: Date): boolean {
  const date = toDate(value)
  return Boolean(date) && date!.getTime() >= from.getTime() && date!.getTime() <= to.getTime()
}

/** 按阈值/目标线性评分：达标线 60，达到目标 100，低于阈值按比例递减（clamp 0-100） */
export function scoreByThreshold(
  value: number,
  threshold: number,
  target: number,
  direction: "min" | "max"
): number {
  if (!Number.isFinite(value)) return 0
  if (direction === "min") {
    if (target <= threshold) {
      if (value >= target) return 100
      if (threshold <= 0) return 0
      return clamp(round2(100 * value / threshold))
    }
    if (value >= target) return 100
    if (value >= threshold) return clamp(round2(60 + 40 * (value - threshold) / (target - threshold)))
    if (threshold <= 0) return 0
    return clamp(round2(60 * value / threshold))
  }
  if (target >= threshold) {
    if (value <= target) return 100
    if (value <= 0) return 0
    return clamp(round2(100 * target / value))
  }
  if (value <= target) return 100
  if (value <= threshold) return clamp(round2(60 + 40 * (threshold - value) / (threshold - target)))
  if (value <= 0) return 100
  return clamp(round2(60 * threshold / value))
}

export function summarizeComplianceRules(
  rules: HealthComplianceRuleRow[],
  asOf: Date
): ComplianceStateSummary {
  const expiredRuleCodes: string[] = []
  const pendingRuleCodes: string[] = []
  const verifiedByCode = new Map<
    string,
    { ruleCode: string; effectiveFromMs: number; reviewedAtMs: number; rule: HealthComplianceRuleRow }
  >()
  let expired = 0
  let scheduled = 0
  let pendingReview = 0
  let draft = 0
  let verifiedEligible = 0

  for (const rule of rules) {
    const status = String(rule.statusId ?? "").toUpperCase()
    const code = rule.ruleCode || rule.ruleId || "unknown"
    const effectiveFrom = toDate(rule.effectiveFrom)
    const effectiveTo = toDate(rule.effectiveTo)
    if (status === "EXPIRED" || (effectiveTo && effectiveTo.getTime() <= asOf.getTime())) {
      expired += 1
      expiredRuleCodes.push(code)
      continue
    }
    if (effectiveFrom && effectiveFrom.getTime() > asOf.getTime()) {
      scheduled += 1
      continue
    }
    if (status === "VERIFIED") {
      verifiedEligible += 1
      const reviewedAt = toDate(rule.reviewedAt)
      const candidate = {
        ruleCode: code,
        effectiveFromMs: effectiveFrom ? effectiveFrom.getTime() : 0,
        reviewedAtMs: reviewedAt ? reviewedAt.getTime() : 0,
        rule,
      }
      const current = verifiedByCode.get(code)
      if (
        !current ||
        candidate.effectiveFromMs > current.effectiveFromMs ||
        (candidate.effectiveFromMs === current.effectiveFromMs && candidate.reviewedAtMs > current.reviewedAtMs)
      ) {
        verifiedByCode.set(code, candidate)
      }
      continue
    }
    if (status === "PENDING_REVIEW") {
      pendingReview += 1
      pendingRuleCodes.push(code)
      continue
    }
    draft += 1
  }

  const verifiedRuleCodes = [...verifiedByCode.keys()].sort()
  const verifiedActive = verifiedRuleCodes.length
  const superseded = Math.max(0, verifiedEligible - verifiedActive)

  return {
    total: rules.length,
    verifiedActive,
    pendingReview,
    draft,
    expired,
    scheduled,
    superseded,
    expiredRuleCodes: expiredRuleCodes.sort(),
    pendingRuleCodes: pendingRuleCodes.sort(),
    verifiedRuleCodes,
  }
}

export function summarizeStockingAdvice(advice: HealthStockingAdviceRow[]): StockingSummary {
  let stock = 0
  let trial = 0
  let doNotStock = 0
  let insufficient = 0
  let highTurnover = 0
  let gapCount = 0
  const slowMovingAdvice: Array<Record<string, unknown>> = []

  for (const row of advice) {
    const type = String(row.adviceType ?? "").toUpperCase()
    if (type === "STOCK") stock += 1
    else if (type === "TRIAL") trial += 1
    else if (type === "DO_NOT_STOCK") doNotStock += 1
    else if (type === "INSUFFICIENT_DATA") insufficient += 1
    const gaps = Array.isArray(row.gaps) ? row.gaps : []
    gapCount += gaps.length
    const turnoverDays = parseNum(row.signalsSnapshot?.turnoverDays)
    const high = turnoverDays !== null && turnoverDays > HEALTH_HIGH_TURNOVER_DAYS
    if (high) highTurnover += 1
    if (type === "DO_NOT_STOCK" || high) {
      slowMovingAdvice.push({
        adviceId: row.adviceId ?? null,
        productId: row.productId ?? null,
        warehouseId: row.warehouseId ?? null,
        adviceType: type || null,
        turnoverDays,
      })
    }
  }

  return {
    total: advice.length,
    stock,
    trial,
    doNotStock,
    insufficient,
    highTurnover,
    slowMoving: slowMovingAdvice.length,
    gapCount,
    slowMovingAdvice,
  }
}

export function summarizeContent(contents: HealthContentRow[], now: Date): ContentSummary {
  const publishedRows = contents.filter((row) => String(row.status ?? "").toUpperCase() === "PUBLISHED")
  const draft = contents.length - publishedRows.length
  const seoComplete = publishedRows.filter(
    (row) => hasText(row.seo_title) && hasText(row.seo_description)
  ).length
  let latestMs: number | null = null
  for (const row of publishedRows) {
    const date = toDate(row.published_at) ?? toDate(row.updated_at) ?? toDate(row.created_at)
    if (date && (latestMs === null || date.getTime() > latestMs)) latestMs = date.getTime()
  }
  const daysSinceLatest = latestMs === null ? null : Math.max(0, Math.floor((now.getTime() - latestMs) / DAY_MS))
  let freshnessScore = 0
  if (daysSinceLatest !== null) {
    if (daysSinceLatest <= HEALTH_CONTENT_FRESH_DAYS) freshnessScore = 100
    else if (daysSinceLatest <= HEALTH_CONTENT_STALE_DAYS) freshnessScore = 70
    else if (daysSinceLatest <= HEALTH_CONTENT_STALE_DAYS * 2) freshnessScore = 40
    else freshnessScore = 10
  }
  const seoScore = publishedRows.length > 0 ? round2(100 * seoComplete / publishedRows.length) : 0
  return {
    total: contents.length,
    published: publishedRows.length,
    draft,
    seoComplete,
    latestPublishedAt: latestMs === null ? null : new Date(latestMs).toISOString(),
    daysSinceLatest,
    freshnessScore,
    seoScore,
  }
}

interface WindowFacts {
  days: number
  from: Date
  to: Date
  touches: SellerMetricsInput["touches"]
  events: SellerMetricsInput["events"]
  rfqs: SellerMetricsInput["rfqs"]
  conversions: SellerMetricsInput["conversions"]
  afterSales: SellerMetricsInput["afterSales"]
  traffic: SellerMetricsInput["traffic"]
  allRfqCount: number
  allConversionCount: number
}

function collectWindowFacts(input: SellerMetricsInput, now: Date): WindowFacts {
  const days = Math.min(Math.max(Math.floor(input.days), 1), 90)
  const from = new Date(now.getTime() - days * DAY_MS)
  return {
    days,
    from,
    to: now,
    touches: input.touches.filter((row) => inWindow(row.occurred_at, from, now)),
    events: input.events.filter((row) => inWindow(row.occurred_at, from, now)),
    rfqs: input.rfqs.filter((row) => inWindow(row.created_at, from, now)),
    conversions: input.conversions.filter((row) => inWindow(row.occurred_at, from, now)),
    afterSales: input.afterSales.filter((row) => inWindow(row.created_at, from, now)),
    traffic: input.traffic.filter((row) => inWindow(row.metric_date, from, now)),
    allRfqCount: input.rfqs.length,
    allConversionCount: input.conversions.length,
  }
}

function metricDrilldown(metricKey: string, days: number, scopeId: string): HealthDrilldown {
  return {
    kind: "metric_drilldown",
    label: `下钻指标 ${metricKey}`,
    api_path: `/admin/growth/metrics/${metricKey}/drilldown?days=${days}&scope_id=${scopeId}`,
    metric_key: metricKey,
  }
}

function staticDrilldown(kind: string, label: string, apiPath: string): HealthDrilldown {
  return { kind, label, api_path: apiPath }
}

function makeDimension(
  def: HealthDimensionDefinition,
  windowDays: number | null,
  payload: {
    status: HealthDimensionStatus
    score: number | null
    reason: string | null
    evidence: Record<string, unknown>
    drilldown: HealthDrilldown | null
  }
): HealthDimensionResult {
  return {
    key: def.key,
    name: def.name,
    weight: def.weight,
    status: payload.status,
    score: payload.score,
    window: def.window,
    window_days: windowDays,
    formula: def.formula,
    reason: payload.reason,
    evidence: payload.evidence,
    drilldown: payload.drilldown,
    missing_data: payload.score === null,
  }
}

function metricScore(
  metricsByKey: Record<string, MetricResult>,
  key: string
): { value: number | null; threshold: number; target: number; direction: "min" | "max"; status: string; reason: string | null } {
  const metric = metricsByKey[key]
  const def = METRIC_BY_KEY[key]
  const threshold = metric?.threshold.threshold_value ?? def?.defaultThreshold ?? 0
  const target = metric?.threshold.target_value ?? def?.defaultTarget ?? threshold
  return {
    value: metric?.value ?? null,
    threshold,
    target,
    direction: def?.direction ?? "min",
    status: metric?.status ?? "unavailable",
    reason: metric?.reason ?? null,
  }
}

export function computeSellerHealth(input: SellerHealthInput): SellerHealthSnapshot {
  const now = input.metrics.now ?? new Date()
  const scopeId = input.metrics.scopeId ?? "default"
  const facts = collectWindowFacts(input.metrics, now)
  const metrics = computeSellerMetrics({ ...input.metrics, now, scopeId })
  const metricsByKey: Record<string, MetricResult> = Object.fromEntries(
    metrics.map((item) => [item.key, item])
  )
  const contentSummary = summarizeContent(input.contents, now)
  const complianceSummary =
    input.compliance.status === "ok"
      ? summarizeComplianceRules(input.compliance.rules, now)
      : null
  const stockingSummary =
    input.stocking.status === "ok" ? summarizeStockingAdvice(input.stocking.advice) : null

  const dimensions: HealthDimensionResult[] = []

  // 1. 流量
  {
    const def = HEALTH_DIMENSION_BY_KEY.traffic
    const m = metricsByKey.traffic_source_quality
    const drilldown = metricDrilldown("traffic_source_quality", facts.days, scopeId)
    if (m && m.status === "ok" && m.value !== null) {
      const score = scoreByThreshold(
        m.value,
        m.threshold.threshold_value,
        m.threshold.target_value ?? m.threshold.threshold_value,
        "min"
      )
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "ok",
          score,
          reason: null,
          evidence: {
            metric_key: "traffic_source_quality",
            value: m.value,
            threshold: m.threshold.threshold_value,
            target: m.threshold.target_value,
            touches: facts.touches.length,
            events: facts.events.length,
            traffic_rows: facts.traffic.length,
          },
          drilldown,
        })
      )
    } else if (facts.events.length > 0 || facts.traffic.length > 0) {
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "degraded",
          score: null,
          reason: "窗口内缺少归因触达数据（growth_touch），无法评估来源质量；事件/外部流量观测仅作参考",
          evidence: {
            touches: facts.touches.length,
            events: facts.events.length,
            traffic_rows: facts.traffic.length,
          },
          drilldown,
        })
      )
    } else {
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "unavailable",
          score: null,
          reason: "窗口内无流量数据（触达/事件/外部流量观测均为空）",
          evidence: { touches: 0, events: 0, traffic_rows: 0 },
          drilldown,
        })
      )
    }
  }

  // 2. 转化
  {
    const def = HEALTH_DIMENSION_BY_KEY.conversion
    const subKeys = ["product_view_to_cart_rate", "inquiry_order_conversion_rate"]
    const subMetrics: Array<Record<string, unknown>> = []
    const scores: number[] = []
    let hasDegraded = false
    for (const key of subKeys) {
      const info = metricScore(metricsByKey, key)
      const computed = info.value !== null && (info.status === "ok" || info.status === "degraded")
      let subScore: number | null = null
      if (computed && info.value !== null) {
        subScore = scoreByThreshold(info.value, info.threshold, info.target, info.direction)
        scores.push(subScore)
      }
      if (info.status === "degraded") hasDegraded = true
      subMetrics.push({
        metric_key: key,
        status: info.status,
        value: info.value,
        threshold: info.threshold,
        target: info.target,
        score: subScore,
      })
    }
    const drilldown = metricDrilldown("product_view_to_cart_rate", facts.days, scopeId)
    if (scores.length > 0) {
      const score = round2(scores.reduce((sum, item) => sum + item, 0) / scores.length)
      dimensions.push(
        makeDimension(def, facts.days, {
          status: hasDegraded ? "degraded" : "ok",
          score,
          reason: hasDegraded ? "部分转化子指标降级（缺询盘或商品访问样本），仅按可计算项评分" : null,
          evidence: { sub_metrics: subMetrics, rfqs: facts.rfqs.length, orders: facts.conversions.length },
          drilldown,
        })
      )
    } else if (facts.events.length > 0 || facts.rfqs.length > 0 || facts.conversions.length > 0) {
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "degraded",
          score: null,
          reason: "窗口内存在事件/询盘/订单，但转化率指标不可计算（缺商品访问或询盘样本）",
          evidence: { sub_metrics: subMetrics, rfqs: facts.rfqs.length, orders: facts.conversions.length },
          drilldown,
        })
      )
    } else {
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "unavailable",
          score: null,
          reason: "窗口内无事件、询盘与成交订单",
          evidence: { sub_metrics: subMetrics },
          drilldown,
        })
      )
    }
  }

  // 3. 履约（退货率代理）
  {
    const def = HEALTH_DIMENSION_BY_KEY.fulfillment
    const info = metricScore(metricsByKey, "return_rate")
    const drilldown = metricDrilldown("return_rate", facts.days, scopeId)
    if (info.value !== null && (info.status === "ok" || info.status === "degraded")) {
      const score = scoreByThreshold(info.value, info.threshold, info.target, "max")
      dimensions.push(
        makeDimension(def, facts.days, {
          status: info.status === "ok" ? "ok" : "degraded",
          score,
          reason: info.status === "degraded" ? info.reason : null,
          evidence: {
            metric_key: "return_rate",
            value: info.value,
            threshold: info.threshold,
            target: info.target,
            after_sales: facts.afterSales.length,
            proxy_note: "发货时效数据源未接入，履约以退货率代理",
          },
          drilldown,
        })
      )
    } else {
      dimensions.push(
        makeDimension(def, facts.days, {
          status: "unavailable",
          score: null,
          reason: info.reason ?? "窗口内无成交订单，无法评估履约/退货",
          evidence: { after_sales: facts.afterSales.length },
          drilldown,
        })
      )
    }
  }

  // 4. 库存（备货建议快照）
  {
    const def = HEALTH_DIMENSION_BY_KEY.inventory
    const drilldown = staticDrilldown(
      "stocking_advice",
      "查看海外仓备货建议",
      "/admin/growth/stocking/advice?latestOnly=true&limit=200"
    )
    if (input.stocking.status === "blocked") {
      dimensions.push(
        makeDimension(def, null, {
          status: "blocked",
          score: null,
          reason: `OFBiz 备货服务不可用：${input.stocking.reason ?? "未知原因"}`,
          evidence: { source_status: "blocked" },
          drilldown,
        })
      )
    } else if (input.stocking.status !== "ok") {
      dimensions.push(
        makeDimension(def, null, {
          status: "unavailable",
          score: null,
          reason: input.stocking.reason ?? "备货数据不可用",
          evidence: { source_status: input.stocking.status },
          drilldown,
        })
      )
    } else if (input.stocking.advice.length === 0) {
      const reason = input.stocking.activeRuleVersionId
        ? "暂无备货建议快照（需先计算备货建议）"
        : "暂无备货建议快照（备货规则尚未激活）"
      dimensions.push(
        makeDimension(def, null, {
          status: "unavailable",
          score: null,
          reason,
          evidence: { active_rule_version_id: input.stocking.activeRuleVersionId ?? null },
          drilldown,
        })
      )
    } else if (stockingSummary) {
      const evaluated = stockingSummary.stock + stockingSummary.trial + stockingSummary.doNotStock
      if (evaluated === 0) {
        dimensions.push(
          makeDimension(def, null, {
            status: "degraded",
            score: null,
            reason: "全部备货建议为数据不足（INSUFFICIENT_DATA），无法评估库存健康",
            evidence: { ...stockingSummary, active_rule_version_id: input.stocking.activeRuleVersionId ?? null },
            drilldown,
          })
        )
      } else {
        const score = round2(
          clamp(100 * (stockingSummary.stock + stockingSummary.trial * 0.6) / evaluated)
        )
        dimensions.push(
          makeDimension(def, null, {
            status: stockingSummary.insufficient > 0 ? "degraded" : "ok",
            score,
            reason:
              stockingSummary.insufficient > 0
                ? `存在 ${stockingSummary.insufficient} 条数据不足建议，未计入评分`
                : null,
            evidence: { ...stockingSummary, active_rule_version_id: input.stocking.activeRuleVersionId ?? null },
            drilldown,
          })
        )
      }
    }
  }

  // 5. 毛利
  {
    const def = HEALTH_DIMENSION_BY_KEY.margin
    const info = metricScore(metricsByKey, "real_gross_margin")
    const drilldown = metricDrilldown("real_gross_margin", facts.days, scopeId)
    if (info.value !== null && (info.status === "ok" || info.status === "degraded")) {
      const score = scoreByThreshold(info.value, info.threshold, info.target, info.direction)
      dimensions.push(
        makeDimension(def, facts.days, {
          status: info.status === "ok" ? "ok" : "degraded",
          score,
          reason: info.status === "degraded" ? info.reason : null,
          evidence: {
            metric_key: "real_gross_margin",
            value: info.value,
            threshold: info.threshold,
            target: info.target,
            currency_code: metricsByKey.real_gross_margin?.currency_code ?? null,
          },
          drilldown,
        })
      )
    } else {
      const blocked = Boolean(input.metrics.marginError)
      dimensions.push(
        makeDimension(def, facts.days, {
          status: blocked ? "blocked" : "unavailable",
          score: null,
          reason: info.reason ?? "真实毛利不可用（无落地成本快照或 OFBiz 不可用）",
          evidence: { margin_error: input.metrics.marginError ?? null },
          drilldown,
        })
      )
    }
  }

  // 6. 合规
  {
    const def = HEALTH_DIMENSION_BY_KEY.compliance
    const drilldown = staticDrilldown(
      "compliance_rules",
      "查看合规规则",
      "/admin/growth/compliance/rules?limit=200"
    )
    if (input.compliance.status === "blocked") {
      dimensions.push(
        makeDimension(def, null, {
          status: "blocked",
          score: null,
          reason: `OFBiz 合规服务不可用：${input.compliance.reason ?? "未知原因"}`,
          evidence: { source_status: "blocked" },
          drilldown,
        })
      )
    } else if (input.compliance.status !== "ok") {
      dimensions.push(
        makeDimension(def, null, {
          status: "unavailable",
          score: null,
          reason: input.compliance.reason ?? "合规规则数据不可用",
          evidence: { source_status: input.compliance.status },
          drilldown,
        })
      )
    } else if (!complianceSummary || complianceSummary.total === 0) {
      dimensions.push(
        makeDimension(def, null, {
          status: "unavailable",
          score: null,
          reason: "暂无适用合规规则（待补充品类×市场规则）",
          evidence: { total: 0 },
          drilldown,
        })
      )
    } else {
      const effectiveTotal =
        complianceSummary.verifiedActive +
        complianceSummary.pendingReview +
        complianceSummary.draft +
        complianceSummary.expired +
        complianceSummary.scheduled
      if (complianceSummary.verifiedActive === 0 || effectiveTotal === 0) {
        dimensions.push(
          makeDimension(def, null, {
            status: "degraded",
            score: null,
            reason: "规则均未复核生效（待商家财务复核/已过期/未来生效），不视为合规通过",
            evidence: { ...complianceSummary },
            drilldown,
          })
        )
      } else {
        const score = round2(clamp(100 * complianceSummary.verifiedActive / effectiveTotal))
        const incomplete = effectiveTotal - complianceSummary.verifiedActive
        dimensions.push(
          makeDimension(def, null, {
            status: incomplete > 0 ? "degraded" : "ok",
            score,
            reason:
              incomplete > 0
                ? `存在待复核/草稿/过期/未来生效规则（已复核生效 ${complianceSummary.verifiedActive}/${effectiveTotal}）`
                : null,
            evidence: { ...complianceSummary },
            drilldown,
          })
        )
      }
    }
  }

  // 7. 内容更新
  {
    const def = HEALTH_DIMENSION_BY_KEY.content
    const drilldown = staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100")
    if (contentSummary.total === 0) {
      dimensions.push(
        makeDimension(def, null, {
          status: "unavailable",
          score: null,
          reason: "暂无内容数据（内容中心为空）",
          evidence: { ...contentSummary },
          drilldown,
        })
      )
    } else if (contentSummary.published === 0) {
      dimensions.push(
        makeDimension(def, null, {
          status: "degraded",
          score: null,
          reason: "存在草稿内容但暂无已发布内容",
          evidence: { ...contentSummary },
          drilldown,
        })
      )
    } else {
      const score = round2(0.6 * contentSummary.freshnessScore + 0.4 * contentSummary.seoScore)
      dimensions.push(
        makeDimension(def, null, {
          status: "ok",
          score,
          reason: null,
          evidence: { ...contentSummary },
          drilldown,
        })
      )
    }
  }

  // 综合得分：按已评分维度权重归一化，覆盖率为已评分维度权重占比
  const totalWeight = HEALTH_DIMENSIONS.reduce((sum, item) => sum + item.weight, 0)
  const scored = dimensions.filter((item) => item.score !== null)
  const scoredWeight = scored.reduce((sum, item) => sum + item.weight, 0)
  const coverage = totalWeight > 0 ? round4(scoredWeight / totalWeight) : 0
  const overallScore =
    scored.length > 0 && scoredWeight > 0
      ? round2(scored.reduce((sum, item) => sum + (item.score as number) * item.weight, 0) / scoredWeight)
      : null
  const blockedDimensions = dimensions.filter((item) => item.status === "blocked").map((item) => item.key)
  const missingDimensions = dimensions.filter((item) => item.score === null).map((item) => item.key)
  let overallStatus: HealthDimensionStatus = "degraded"
  if (scored.length === 0) overallStatus = "blocked"
  else if (dimensions.every((item) => item.status === "ok" && item.score !== null)) overallStatus = "ok"
  const overall: HealthOverall = {
    score: overallScore,
    status: overallStatus,
    coverage,
    weights: Object.fromEntries(dimensions.map((item) => [item.key, item.weight])),
    blocked_dimensions: blockedDimensions,
    missing_dimensions: missingDimensions,
    explanation:
      overallScore === null
        ? "全部维度缺少可评分数据，综合得分 blocked（不伪造分数）"
        : `已评分 ${scored.length}/${dimensions.length} 个维度，权重覆盖率 ${coverage}；按已评分维度权重归一化`,
  }

  // 上线激活清单
  const checklist: ActivationChecklistItem[] = [
    {
      key: "site_basics",
      name: "建站资料",
      category: "站点",
      status: contentSummary.published > 0 ? "done" : "pending",
      detail:
        contentSummary.published > 0
          ? `已发布内容 ${contentSummary.published} 篇（草稿 ${contentSummary.draft} 篇）`
          : "尚无已发布内容，站点基础资料未上线",
      evidence: { published: contentSummary.published, draft: contentSummary.draft },
      drilldown: staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100"),
    },
    {
      key: "first_products",
      name: "首批商品",
      category: "商品",
      status:
        input.site.productCount === null
          ? "blocked"
          : input.site.productCount > 0
            ? "done"
            : "pending",
      detail:
        input.site.productCount === null
          ? `商品模块不可用：${input.site.productCountError ?? "未知原因"}`
          : `已上架商品 ${input.site.productCount} 个`,
      evidence: { product_count: input.site.productCount },
      drilldown: staticDrilldown("products", "查看商品", "/admin/products?limit=20"),
    },
    {
      key: "content_seo",
      name: "内容/SEO 基础",
      category: "内容",
      status: contentSummary.published > 0 && contentSummary.seoComplete > 0 ? "done" : "pending",
      detail:
        contentSummary.published === 0
          ? "暂无已发布内容"
          : `已发布 ${contentSummary.published} 篇，SEO 标题+描述齐全 ${contentSummary.seoComplete} 篇`,
      evidence: { published: contentSummary.published, seo_complete: contentSummary.seoComplete },
      drilldown: staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100"),
    },
    {
      key: "payment_logistics",
      name: "支付/物流",
      category: "交易",
      status:
        input.site.shippingOptionCount === null || input.site.paymentProviderCount === null
          ? "blocked"
          : input.site.shippingOptionCount > 0 && input.site.paymentProviderCount > 0
            ? "done"
            : "pending",
      detail:
        input.site.shippingOptionCount === null || input.site.paymentProviderCount === null
          ? `支付/物流模块不可用：${[input.site.shippingOptionError, input.site.paymentProviderError]
              .filter(Boolean)
              .join("; ") || "未知原因"}`
          : `配送选项 ${input.site.shippingOptionCount} 个，支付提供商 ${input.site.paymentProviderCount} 个`,
      evidence: {
        shipping_option_count: input.site.shippingOptionCount,
        payment_provider_count: input.site.paymentProviderCount,
      },
      drilldown: staticDrilldown("regions", "查看区域/配送配置", "/admin/regions"),
    },
    {
      key: "compliance_docs",
      name: "合规资料",
      category: "合规",
      status:
        input.compliance.status === "blocked"
          ? "blocked"
          : complianceSummary &&
              complianceSummary.verifiedActive > 0 &&
              complianceSummary.expired === 0 &&
              complianceSummary.pendingReview + complianceSummary.draft === 0 &&
              complianceSummary.scheduled === 0
            ? "done"
            : "pending",
      detail:
        input.compliance.status === "blocked"
          ? `OFBiz 合规服务不可用：${input.compliance.reason ?? "未知原因"}`
          : !complianceSummary || complianceSummary.total === 0
            ? "暂无适用合规规则（待补充品类×市场规则）"
            : `已复核生效 ${complianceSummary.verifiedActive} 条，待复核 ${complianceSummary.pendingReview} 条，草稿 ${complianceSummary.draft} 条，过期 ${complianceSummary.expired} 条`,
      evidence: complianceSummary ? { ...complianceSummary } : { source_status: input.compliance.status },
      drilldown: staticDrilldown(
        "compliance_rules",
        "查看合规规则",
        "/admin/growth/compliance/rules?limit=200"
      ),
    },
    {
      key: "first_inquiry",
      name: "首次询盘",
      category: "转化",
      status: facts.allRfqCount > 0 ? "done" : "pending",
      detail: `累计询盘 ${facts.allRfqCount} 条（窗口内 ${facts.rfqs.length} 条）`,
      evidence: { total_rfqs: facts.allRfqCount, window_rfqs: facts.rfqs.length },
      drilldown: staticDrilldown("rfq", "查看询价线索", "/admin/growth/rfq?limit=20"),
    },
    {
      key: "first_order",
      name: "首次订单",
      category: "转化",
      status: facts.allConversionCount > 0 ? "done" : "pending",
      detail: `累计订单 ${facts.allConversionCount} 笔（窗口内 ${facts.conversions.length} 笔）${
        facts.allRfqCount > 0 && facts.allConversionCount === 0 ? "；已有询盘但尚无成交订单" : ""
      }`,
      evidence: {
        total_orders: facts.allConversionCount,
        window_orders: facts.conversions.length,
      },
      drilldown: metricDrilldown("gmv", facts.days, scopeId),
    },
  ]

  // blocked 项如实标注
  const blocked: HealthBlockedItem[] = []
  if (input.compliance.status === "blocked") {
    blocked.push({
      source: "ofbiz.compliance",
      code: "COMPLIANCE_SOURCE_BLOCKED",
      reason: input.compliance.reason ?? "OFBiz 合规服务不可用",
      dimension: "compliance",
      checklist_key: "compliance_docs",
    })
  }
  if (input.stocking.status === "blocked") {
    blocked.push({
      source: "ofbiz.stocking",
      code: "STOCKING_SOURCE_BLOCKED",
      reason: input.stocking.reason ?? "OFBiz 备货服务不可用",
      dimension: "inventory",
    })
  }
  if (input.metrics.marginError) {
    blocked.push({
      source: "ofbiz.margin",
      code: "MARGIN_SOURCE_BLOCKED",
      reason: input.metrics.marginError,
      dimension: "margin",
    })
  }
  if (input.site.productCountError) {
    blocked.push({
      source: "medusa.product",
      code: "PRODUCT_SOURCE_BLOCKED",
      reason: input.site.productCountError,
      checklist_key: "first_products",
    })
  }
  if (input.site.shippingOptionError || input.site.paymentProviderError) {
    blocked.push({
      source: "medusa.fulfillment",
      code: "PAYMENT_LOGISTICS_BLOCKED",
      reason: [input.site.shippingOptionError, input.site.paymentProviderError]
        .filter(Boolean)
        .join("; "),
      checklist_key: "payment_logistics",
    })
  }

  // 风险信号
  const risks: HealthRiskSignal[] = []
  const pushRisk = (risk: HealthRiskSignal) => risks.push(risk)

  const trafficRows = facts.traffic.length
  const trafficSessions = facts.traffic.reduce((sum, row) => sum + (parseNum(row.sessions) ?? 0), 0)
  if (
    facts.days >= HEALTH_NO_TRAFFIC_MIN_DAYS &&
    facts.touches.length === 0 &&
    facts.events.length === 0 &&
    trafficRows === 0
  ) {
    pushRisk({
      code: "TRAFFIC_NO_VISITS",
      severity: "high",
      title: "连续无流量",
      detail: `统计窗口 ${facts.days} 天内无归因触达、第一方事件与外部流量观测（连续无流量）`,
      dimension: "traffic",
      evidence: { days: facts.days, touches: 0, events: 0, traffic_rows: 0 },
      suggested_action: "检查站点可达性、SEO 收录与投放/内容分发渠道，先完成引流与埋点验证",
      drilldown: metricDrilldown("traffic_source_quality", facts.days, scopeId),
    })
  }
  if (facts.touches.length === 0 && (facts.events.length > 0 || trafficRows > 0)) {
    pushRisk({
      code: "ATTRIBUTION_MISSING",
      severity: "low",
      title: "缺少归因触达数据",
      detail: "存在事件或外部流量观测，但缺少归因触达（growth_touch），来源质量无法评估",
      dimension: "traffic",
      evidence: { events: facts.events.length, traffic_rows: trafficRows, traffic_sessions: trafficSessions },
      suggested_action: "检查落地页 UTM/点击 ID 采集、同意门禁与上报链路",
      drilldown: metricDrilldown("traffic_source_quality", facts.days, scopeId),
    })
  }
  {
    const info = metricScore(metricsByKey, "traffic_source_quality")
    if (info.value !== null && info.status !== "unavailable" && info.value < info.threshold) {
      pushRisk({
        code: "TRAFFIC_SOURCE_QUALITY_LOW",
        severity: "medium",
        title: "流量来源转化率低于阈值",
        detail: `流量来源质量 ${info.value} 低于阈值 ${info.threshold}（目标 ${info.target}）`,
        dimension: "traffic",
        evidence: { value: info.value, threshold: info.threshold, target: info.target },
        suggested_action: "检查落地页相关性、首屏信任信息与 CTA，暂停低效来源",
        drilldown: metricDrilldown("traffic_source_quality", facts.days, scopeId),
      })
    }
  }
  if (facts.days >= HEALTH_NO_TRAFFIC_MIN_DAYS && facts.conversions.length === 0) {
    pushRisk({
      code: "CONVERSION_NO_ORDERS",
      severity: facts.rfqs.length > 0 ? "high" : "medium",
      title: "连续无转化（无成交订单）",
      detail:
        facts.rfqs.length > 0
          ? `统计窗口 ${facts.days} 天内有 ${facts.rfqs.length} 条询盘但无成交订单`
          : `统计窗口 ${facts.days} 天内无成交订单`,
      dimension: "conversion",
      evidence: { days: facts.days, rfqs: facts.rfqs.length, orders: 0 },
      suggested_action: "复盘询盘跟进与商品页/报价链路，优先跟进未成交询盘",
      drilldown: metricDrilldown("inquiry_order_conversion_rate", facts.days, scopeId),
    })
  }
  {
    const lowConversion = ["product_view_to_cart_rate", "inquiry_order_conversion_rate"]
      .map((key) => ({ key, info: metricScore(metricsByKey, key) }))
      .filter(
        (item) =>
          item.info.value !== null &&
          item.info.status !== "unavailable" &&
          item.info.value < item.info.threshold
      )
    if (lowConversion.length > 0) {
      pushRisk({
        code: "CONVERSION_BELOW_THRESHOLD",
        severity: "medium",
        title: "转化指标低于阈值",
        detail: lowConversion
          .map((item) => `${item.key}=${item.info.value}（阈值 ${item.info.threshold}）`)
          .join("；"),
        dimension: "conversion",
        evidence: {
          metrics: lowConversion.map((item) => ({
            metric_key: item.key,
            value: item.info.value,
            threshold: item.info.threshold,
            target: item.info.target,
          })),
        },
        suggested_action: "优化详情页卖点/规格/交期说明，缩短询盘首次响应时间并补齐报价与认证信息",
        drilldown: metricDrilldown(lowConversion[0].key, facts.days, scopeId),
      })
    }
  }
  {
    const info = metricScore(metricsByKey, "return_rate")
    if (info.value !== null && info.status !== "unavailable" && info.value > info.threshold) {
      pushRisk({
        code: "RETURN_RATE_HIGH",
        severity: "medium",
        title: "退货率高于阈值",
        detail: `退货率 ${info.value} 高于阈值 ${info.threshold}（目标 ${info.target}）`,
        dimension: "fulfillment",
        evidence: { value: info.value, threshold: info.threshold, target: info.target },
        suggested_action: "按商品与原因排查质量、描述不符与包装问题",
        drilldown: metricDrilldown("return_rate", facts.days, scopeId),
      })
    }
  }
  {
    const marginInfo = metricScore(metricsByKey, "real_gross_margin")
    const marginRows = input.metrics.marginSummary?.rows ?? []
    const negativeRows = marginRows
      .map((row) => ({
        currency_code: String(row.currencyUomId ?? "unknown").toLowerCase(),
        net_revenue: parseNum(row.netRevenue),
        total_cost: parseNum(row.totalCost),
        gross_profit: parseNum(row.grossProfit),
        gross_margin_rate: parseNum(row.grossMarginRate),
      }))
      .filter((row) => row.gross_profit !== null && row.gross_profit < 0)
    if (negativeRows.length > 0 || (marginInfo.value !== null && marginInfo.value < 0)) {
      pushRisk({
        code: "MARGIN_NEGATIVE",
        severity: "high",
        title: "真实毛利为负",
        detail:
          negativeRows.length > 0
            ? `存在 ${negativeRows.length} 个币种聚合真实毛利为负`
            : `真实毛利率 ${marginInfo.value} 为负`,
        dimension: "margin",
        evidence: {
          currency_code: metricsByKey.real_gross_margin?.currency_code ?? null,
          gross_margin_rate: marginInfo.value,
          negative_rows: negativeRows,
        },
        suggested_action: "核对落地成本要素与定价，优先修正负毛利商品/市场",
        drilldown: metricDrilldown("real_gross_margin", facts.days, scopeId),
      })
    }
    if (marginInfo.status === "unavailable" && !input.metrics.marginError) {
      pushRisk({
        code: "MARGIN_DATA_MISSING",
        severity: "medium",
        title: "暂无真实毛利数据",
        detail: "窗口内无落地成本快照或利润瀑布聚合，无法评估真实毛利",
        dimension: "margin",
        evidence: { margin_error: null },
        suggested_action: "维护成本参数与汇率并计算利润瀑布快照",
        drilldown: staticDrilldown("margin_gaps", "查看利润缺口", "/admin/growth/margin/gaps"),
      })
    }
    if (
      marginInfo.value !== null &&
      marginInfo.value >= 0 &&
      marginInfo.status !== "unavailable" &&
      marginInfo.value < marginInfo.threshold
    ) {
      pushRisk({
        code: "MARGIN_BELOW_THRESHOLD",
        severity: "medium",
        title: "真实毛利率低于阈值",
        detail: `真实毛利率 ${marginInfo.value} 低于阈值 ${marginInfo.threshold}（目标 ${marginInfo.target}）`,
        dimension: "margin",
        evidence: { value: marginInfo.value, threshold: marginInfo.threshold, target: marginInfo.target },
        suggested_action: "核对关税/支付/佣金/退货损耗并调整定价",
        drilldown: metricDrilldown("real_gross_margin", facts.days, scopeId),
      })
    }
  }
  {
    const info = metricScore(metricsByKey, "cac_roi")
    if (info.value !== null && info.status !== "unavailable" && info.value < info.threshold) {
      const dataOrigin = metricsByKey.cac_roi?.data_origin ?? null
      pushRisk({
        code: "CAC_ROI_LOW",
        severity: "medium",
        title: "获客成本/ROI 低于阈值",
        detail: `ROI ${info.value} 低于阈值 ${info.threshold}（目标 ${info.target}）${
          dataOrigin === "fixture" ? "；当前花费来源为 fixture 演示数据" : ""
        }`,
        dimension: "traffic",
        evidence: { value: info.value, threshold: info.threshold, target: info.target, data_origin: dataOrigin },
        suggested_action: "压缩低效渠道预算，优先复投高转化来源",
        drilldown: metricDrilldown("cac_roi", facts.days, scopeId),
      })
    }
  }
  if (input.compliance.status === "ok" && complianceSummary) {
    if (complianceSummary.total === 0) {
      pushRisk({
        code: "COMPLIANCE_NO_RULES",
        severity: "medium",
        title: "暂无适用合规规则",
        detail: "当前品类×市场暂无合规规则，不视为合规通过",
        dimension: "compliance",
        evidence: { total: 0 },
        suggested_action: "按品类×市场补充公开来源候选规则并提交商家财务复核",
        drilldown: staticDrilldown("compliance_rules", "查看合规规则", "/admin/growth/compliance/rules?limit=200"),
      })
    } else {
      if (complianceSummary.expired > 0) {
        pushRisk({
          code: "COMPLIANCE_EXPIRED",
          severity: "high",
          title: "合规规则已过期",
          detail: `${complianceSummary.expired} 条规则已过期：${complianceSummary.expiredRuleCodes.slice(0, 10).join(", ")}`,
          dimension: "compliance",
          evidence: {
            expired: complianceSummary.expired,
            rule_codes: complianceSummary.expiredRuleCodes.slice(0, 20),
          },
          suggested_action: "由商家财务复核并更新/重新认证过期规则，过期规则不得作为合规承诺",
          drilldown: staticDrilldown("compliance_rules", "查看合规规则", "/admin/growth/compliance/rules?limit=200"),
        })
      }
      if (complianceSummary.pendingReview + complianceSummary.draft > 0) {
        pushRisk({
          code: "COMPLIANCE_PENDING_REVIEW",
          severity: "medium",
          title: "合规规则待商家财务复核",
          detail: `待复核 ${complianceSummary.pendingReview} 条、草稿 ${complianceSummary.draft} 条（未复核不视为合规通过）`,
          dimension: "compliance",
          evidence: {
            pending_review: complianceSummary.pendingReview,
            draft: complianceSummary.draft,
            rule_codes: complianceSummary.pendingRuleCodes.slice(0, 20),
          },
          suggested_action: "安排商家财务在合规知识库完成复核（来源/证据/成本），未复核前不视为合规通过",
          drilldown: staticDrilldown("compliance_rules", "查看合规规则", "/admin/growth/compliance/rules?limit=200"),
        })
      }
    }
  }
  if (input.stocking.status === "ok" && stockingSummary) {
    if (input.stocking.advice.length === 0) {
      pushRisk({
        code: "STOCKING_NO_ADVICE",
        severity: "medium",
        title: "暂无备货建议快照",
        detail: input.stocking.activeRuleVersionId
          ? "备货规则已激活但尚未计算建议"
          : "备货规则尚未激活，无法计算备货建议",
        dimension: "inventory",
        evidence: { active_rule_version_id: input.stocking.activeRuleVersionId ?? null },
        suggested_action: "在海外仓备货台激活规则版本并计算备货建议",
        drilldown: staticDrilldown(
          "stocking_advice",
          "查看海外仓备货建议",
          "/admin/growth/stocking/advice?latestOnly=true&limit=200"
        ),
      })
    } else {
      if (stockingSummary.slowMoving > 0) {
        pushRisk({
          code: "INVENTORY_SLOW_MOVING",
          severity: "medium",
          title: "库存呆滞/不建议备货",
          detail: `${stockingSummary.doNotStock} 条 DO_NOT_STOCK，${stockingSummary.highTurnover} 条周转天数 > ${HEALTH_HIGH_TURNOVER_DAYS} 天`,
          dimension: "inventory",
          evidence: {
            do_not_stock: stockingSummary.doNotStock,
            high_turnover: stockingSummary.highTurnover,
            samples: stockingSummary.slowMovingAdvice.slice(0, 10),
          },
          suggested_action: "复核滞销/负毛利商品，暂停补货并制定清仓/调价方案（需人工确认）",
          drilldown: staticDrilldown(
            "stocking_advice",
            "查看海外仓备货建议",
            "/admin/growth/stocking/advice?latestOnly=true&limit=200"
          ),
        })
      }
      if (stockingSummary.insufficient > 0) {
        pushRisk({
          code: "INVENTORY_INSUFFICIENT_DATA",
          severity: "medium",
          title: "备货建议数据不足",
          detail: `${stockingSummary.insufficient} 条建议为 INSUFFICIENT_DATA（缺成本/交期/MOQ/历史样本等参数，缺口 ${stockingSummary.gapCount} 项）`,
          dimension: "inventory",
          evidence: {
            insufficient: stockingSummary.insufficient,
            gap_count: stockingSummary.gapCount,
          },
          suggested_action: "在海外仓备货台补充成本参数/备货参数并重新计算建议",
          drilldown: staticDrilldown(
            "stocking_advice",
            "查看海外仓备货建议",
            "/admin/growth/stocking/advice?latestOnly=true&limit=200"
          ),
        })
      }
    }
  }
  if (contentSummary.total === 0) {
    pushRisk({
      code: "CONTENT_STALE",
      severity: "medium",
      title: "内容中心为空",
      detail: "暂无内容数据，站点内容/SEO 基础缺失",
      dimension: "content",
      evidence: { total: 0, published: 0 },
      suggested_action: "按周更新指南/案例/FAQ 并补齐 SEO 标题/描述/关键词",
      drilldown: staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100"),
    })
  } else if (contentSummary.published === 0) {
    pushRisk({
      code: "CONTENT_STALE",
      severity: "medium",
      title: "内容未发布/长期未更新",
      detail: `存在 ${contentSummary.draft} 篇草稿但暂无已发布内容`,
      dimension: "content",
      evidence: { total: contentSummary.total, published: 0, draft: contentSummary.draft },
      suggested_action: "发布已准备好的内容并补齐 SEO 标题/描述/关键词",
      drilldown: staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100"),
    })
  } else if (
    contentSummary.daysSinceLatest !== null &&
    contentSummary.daysSinceLatest > HEALTH_CONTENT_STALE_DAYS
  ) {
    pushRisk({
      code: "CONTENT_STALE",
      severity: "medium",
      title: "内容长期未更新",
      detail: `最近发布内容距统计时点 ${contentSummary.daysSinceLatest} 天（阈值 ${HEALTH_CONTENT_STALE_DAYS} 天）`,
      dimension: "content",
      evidence: {
        latest_published_at: contentSummary.latestPublishedAt,
        days_since_latest: contentSummary.daysSinceLatest,
      },
      suggested_action: "按周更新指南/案例/FAQ 并补齐 SEO 标题/描述/关键词",
      drilldown: staticDrilldown("content", "查看内容管理", "/admin/growth/content?limit=100"),
    })
  }
  const pendingChecklist = checklist.filter((item) => item.status !== "done")
  if (pendingChecklist.length > 0) {
    const urgent = pendingChecklist.some(
      (item) => item.key === "compliance_docs" || item.key === "first_order"
    )
    pushRisk({
      code: "ACTIVATION_INCOMPLETE",
      severity: urgent ? "medium" : "low",
      title: "上线激活清单未完成",
      detail: `未完成项：${pendingChecklist.map((item) => item.name).join("、")}`,
      dimension: "content",
      evidence: {
        pending_keys: pendingChecklist.map((item) => item.key),
        blocked_keys: pendingChecklist.filter((item) => item.status === "blocked").map((item) => item.key),
      },
      suggested_action: "按上线激活清单逐项补齐站点资料、商品、内容/SEO、支付/物流、合规资料与首次询盘/订单",
      drilldown: pendingChecklist[0].drilldown,
    })
  }
  if (blocked.length > 0) {
    pushRisk({
      code: "DATA_SOURCE_BLOCKED",
      severity: "medium",
      title: "部分数据源不可用（blocked）",
      detail: `blocked 数据源：${blocked.map((item) => item.source).join("、")}；相关维度/清单项未参与评分`,
      dimension: "system",
      evidence: { blocked: blocked.map((item) => ({ source: item.source, code: item.code, reason: item.reason })) },
      suggested_action: "检查 OFBiz/Medusa 服务健康与配置后重试；blocked 项不伪造结果",
      drilldown: null,
    })
  }

  const severityRank: Record<HealthSeverity, number> = { high: 0, medium: 1, low: 2 }
  risks.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.code.localeCompare(b.code))

  // 行动清单：风险信号 + 未完成激活项
  const actionPlan: HealthActionItem[] = []
  for (const risk of risks) {
    const priority: HealthActionItem["priority"] =
      risk.severity === "high" ? "P0" : risk.severity === "medium" ? "P1" : "P2"
    actionPlan.push({
      id: `risk:${risk.code}`,
      priority,
      title: risk.title,
      detail: risk.suggested_action,
      source: "risk",
      related: { risk_code: risk.code, dimension: risk.dimension },
      drilldown: risk.drilldown,
      status: risk.code === "DATA_SOURCE_BLOCKED" ? "blocked" : "todo",
    })
  }
  for (const item of pendingChecklist) {
    const priority: HealthActionItem["priority"] =
      item.status === "blocked"
        ? "P1"
        : item.key === "compliance_docs" || item.key === "first_order"
          ? "P1"
          : "P2"
    actionPlan.push({
      id: `checklist:${item.key}`,
      priority,
      title: `完成上线激活项：${item.name}`,
      detail: item.detail,
      source: "checklist",
      related: { checklist_key: item.key },
      drilldown: item.drilldown,
      status: item.status === "blocked" ? "blocked" : "todo",
    })
  }
  const priorityRank: Record<HealthActionItem["priority"], number> = { P0: 0, P1: 1, P2: 2 }
  actionPlan.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      (a.source === b.source ? 0 : a.source === "risk" ? -1 : 1) ||
      a.id.localeCompare(b.id)
  )

  // 缺失数据：维度 + 指标
  const missingData: HealthMissingDataItem[] = []
  for (const dimension of dimensions) {
    if (dimension.score === null) {
      missingData.push({
        scope: "dimension",
        key: dimension.key,
        status: dimension.status,
        reason: dimension.reason ?? "缺失数据",
      })
    }
  }
  for (const metric of metrics) {
    if (metric.status !== "ok") {
      missingData.push({
        scope: "metric",
        key: metric.key,
        status: metric.status,
        reason: metric.reason ?? "缺失数据",
      })
    }
  }

  return {
    health_version: HEALTH_VERSION,
    metric_dict_version: METRIC_DICT_VERSION,
    window: { days: facts.days, from: facts.from.toISOString(), to: now.toISOString() },
    scope_id: scopeId,
    overall,
    dimensions,
    risk_signals: risks,
    activation_checklist: checklist,
    action_plan: actionPlan,
    blocked,
    missing_data: missingData,
    metrics,
    data_sources: DATA_SOURCES,
    disclaimer: HEALTH_DISCLAIMER,
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`
}

/** 报告哈希：对快照稳定序列化后取 sha256（不含 generated_at/report_hash，同 as_of+输入可重放） */
export function computeReportHash(snapshot: SellerHealthSnapshot): string {
  return createHash("sha256").update(stableStringify(snapshot)).digest("hex")
}

export function buildHealthReport(
  snapshot: SellerHealthSnapshot,
  options: { generatedAt?: Date } = {}
): HealthReport {
  const generatedAt = options.generatedAt ?? new Date(snapshot.window.to)
  return {
    report_version: HEALTH_VERSION,
    report_hash: computeReportHash(snapshot),
    generated_at: generatedAt.toISOString(),
    ...snapshot,
  }
}

/** as_of 解析：空值返回 null；非法返回 undefined（路由按 40003 拒绝） */
export function parseHealthAsOf(value: unknown): Date | null | undefined {
  if (value === undefined || value === null || value === "") return null
  if (typeof value !== "string" || !value.trim()) return undefined
  const date = new Date(value.trim())
  return Number.isNaN(date.getTime()) ? undefined : date
}

function mdCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-"
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ")
}

function mdDrilldown(drilldown: HealthDrilldown | null): string {
  if (!drilldown) return "-"
  return `${drilldown.label}：\`${drilldown.api_path}\``
}

/** Markdown 导出：仅聚合指标/业务 ID/下钻路径，不含任何敏感明文 */
export function renderHealthReportMarkdown(report: HealthReport): string {
  const lines: string[] = []
  lines.push("# 卖家健康度周度诊断报告")
  lines.push("")
  lines.push(`- 报告版本：${report.report_version}（指标字典 ${report.metric_dict_version}）`)
  lines.push(`- 报告哈希：\`${report.report_hash}\``)
  lines.push(`- 生成时间：${report.generated_at}`)
  lines.push(`- 统计窗口：${report.window.days} 天（${report.window.from} ~ ${report.window.to}）`)
  lines.push(`- 卖家范围：${report.scope_id}`)
  lines.push("")

  lines.push("## 一、综合健康度")
  lines.push("")
  lines.push(`- 综合得分：${report.overall.score === null ? "未评分（blocked）" : report.overall.score}`)
  lines.push(`- 综合状态：${report.overall.status}`)
  lines.push(`- 权重覆盖率：${report.overall.coverage}`)
  lines.push(`- 说明：${report.overall.explanation}`)
  if (report.overall.missing_dimensions.length > 0) {
    lines.push(`- 未参与加权维度：${report.overall.missing_dimensions.join(", ")}`)
  }
  if (report.overall.blocked_dimensions.length > 0) {
    lines.push(`- blocked 维度：${report.overall.blocked_dimensions.join(", ")}`)
  }
  lines.push("")

  lines.push("## 二、七维评分明细")
  lines.push("")
  lines.push("| 维度 | 权重 | 状态 | 得分 | 窗口 | 原因 | 下钻 |")
  lines.push("|---|---|---|---|---|---|---|")
  for (const dimension of report.dimensions) {
    lines.push(
      `| ${mdCell(dimension.name)}（${dimension.key}） | ${dimension.weight} | ${dimension.status} | ${
        dimension.score === null ? "-" : dimension.score
      } | ${mdCell(dimension.window)} | ${mdCell(dimension.reason)} | ${mdCell(mdDrilldown(dimension.drilldown))} |`
    )
  }
  lines.push("")

  lines.push("## 三、风险信号")
  lines.push("")
  if (report.risk_signals.length === 0) {
    lines.push("窗口内未触发风险信号。")
  } else {
    lines.push("| 级别 | 编码 | 标题 | 详情 | 建议动作 | 下钻 |")
    lines.push("|---|---|---|---|---|---|")
    for (const risk of report.risk_signals) {
      lines.push(
        `| ${risk.severity} | ${risk.code} | ${mdCell(risk.title)} | ${mdCell(risk.detail)} | ${mdCell(
          risk.suggested_action
        )} | ${mdCell(mdDrilldown(risk.drilldown))} |`
      )
    }
  }
  lines.push("")

  lines.push("## 四、行动清单")
  lines.push("")
  if (report.action_plan.length === 0) {
    lines.push("暂无待办行动项。")
  } else {
    lines.push("| 优先级 | 来源 | 状态 | 行动 | 说明 | 下钻 |")
    lines.push("|---|---|---|---|---|---|")
    for (const action of report.action_plan) {
      lines.push(
        `| ${action.priority} | ${action.source} | ${action.status} | ${mdCell(action.title)} | ${mdCell(
          action.detail
        )} | ${mdCell(mdDrilldown(action.drilldown))} |`
      )
    }
  }
  lines.push("")

  lines.push("## 五、上线激活清单")
  lines.push("")
  lines.push("| 项目 | 状态 | 说明 | 下钻 |")
  lines.push("|---|---|---|---|")
  for (const item of report.activation_checklist) {
    lines.push(
      `| ${mdCell(item.name)}（${item.key}） | ${item.status} | ${mdCell(item.detail)} | ${mdCell(
        mdDrilldown(item.drilldown)
      )} |`
    )
  }
  lines.push("")

  lines.push("## 六、blocked 与缺失数据")
  lines.push("")
  if (report.blocked.length === 0) {
    lines.push("- blocked 项：无")
  } else {
    for (const item of report.blocked) {
      lines.push(`- blocked：${item.source}（${item.code}）— ${item.reason}`)
    }
  }
  if (report.missing_data.length === 0) {
    lines.push("- 缺失数据：无")
  } else {
    for (const item of report.missing_data) {
      lines.push(`- 缺失：${item.scope}/${item.key}（${item.status}）— ${item.reason}`)
    }
  }
  lines.push("")

  lines.push("## 七、决策指标快照")
  lines.push("")
  lines.push("| 指标 | 状态 | 值 | 阈值（来源） | 窗口 | 原因 |")
  lines.push("|---|---|---|---|---|---|")
  for (const metric of report.metrics) {
    lines.push(
      `| ${mdCell(metric.name)}（${metric.key}） | ${metric.status} | ${
        metric.value === null ? "-" : metric.value
      } | ${metric.threshold.threshold_value}（${metric.threshold.source}） | ${metric.window_days}天 | ${mdCell(
        metric.reason
      )} |`
    )
  }
  lines.push("")
  lines.push("## 八、数据来源与免责声明")
  lines.push("")
  for (const [key, value] of Object.entries(report.data_sources)) {
    lines.push(`- ${key}：${value}`)
  }
  lines.push(`- 免责声明：${report.disclaimer}`)
  lines.push("")
  return lines.join("\n")
}
