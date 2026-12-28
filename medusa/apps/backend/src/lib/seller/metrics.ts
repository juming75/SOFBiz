import { deriveAttributionSource, isValidScopeId } from "../growth/attribution"
import { isPlainObject, type ValidationResult } from "../growth/validation"
import type { MarginSummaryData } from "../../modules/ofbiz-adapter/seller-profit-types"

/**
 * 卖家决策指标语义层（10 个核心指标 + 平台默认阈值 + 卖家覆盖）。
 * 契约见 contracts/mappings/seller-data.md §5；纯函数，便于表驱动单测。
 */

export const METRIC_DICT_VERSION = "2026-12-27.1"

export type MetricStatus = "ok" | "degraded" | "unavailable"
export type MetricUnit = "ratio" | "currency" | "number"
export type ThresholdDirection = "min" | "max"
export type ThresholdSource = "platform_default" | "seller_override"

export interface MetricDefinition {
  key: string
  name: string
  category: string
  unit: MetricUnit
  formula: string
  defaultThreshold: number
  defaultTarget: number
  direction: ThresholdDirection
  action: string
  dataSources: string[]
}

export const SELLER_METRICS: MetricDefinition[] = [
  {
    key: "traffic_source_quality",
    name: "流量来源质量",
    category: "流量",
    unit: "ratio",
    formula: "窗口内访客→下单转化率（按来源分解访客/订单/成交额）",
    defaultThreshold: 0.02,
    defaultTarget: 0.05,
    direction: "min",
    action: "来源转化率低于阈值：检查落地页相关性、首屏信任信息与 CTA，暂停低效来源",
    dataSources: ["growth_touch", "growth_conversion", "growth_event"],
  },
  {
    key: "product_view_to_cart_rate",
    name: "商品页访问→加购率",
    category: "转化",
    unit: "ratio",
    formula: "加购会话数 / 商品页访问会话数",
    defaultThreshold: 0.05,
    defaultTarget: 0.08,
    direction: "min",
    action: "加购率低于阈值：优化详情页卖点、规格选择、价格与交期说明",
    dataSources: ["growth_event"],
  },
  {
    key: "inquiry_order_conversion_rate",
    name: "询盘/下单转化率",
    category: "转化",
    unit: "ratio",
    formula: "订单数 / 询盘数",
    defaultThreshold: 0.15,
    defaultTarget: 0.3,
    direction: "min",
    action: "询盘转化低于阈值：缩短首次响应时间，补充报价/交期/认证信息",
    dataSources: ["growth_rfq", "growth_conversion"],
  },
  {
    key: "gmv",
    name: "成交额",
    category: "交易",
    unit: "currency",
    formula: "窗口内订单金额合计（按币种）",
    defaultThreshold: 0,
    defaultTarget: 0,
    direction: "min",
    action: "成交额低于目标：结合流量来源质量与转化率定位瓶颈",
    dataSources: ["growth_conversion"],
  },
  {
    key: "aov",
    name: "客单价",
    category: "交易",
    unit: "currency",
    formula: "成交额 / 订单数（按币种）",
    defaultThreshold: 0,
    defaultTarget: 0,
    direction: "min",
    action: "客单价低于目标：检查组合装、阶梯价与运费门槛设置",
    dataSources: ["growth_conversion"],
  },
  {
    key: "real_gross_margin",
    name: "真实毛利",
    category: "利润",
    unit: "ratio",
    formula: "（成交额 − 落地成本）/ 成交额",
    defaultThreshold: 0.25,
    defaultTarget: 0.35,
    direction: "min",
    action: "真实毛利低于阈值：核对关税/支付/佣金/退货损耗并调整定价",
    dataSources: ["P1a_landed_cost"],
  },
  {
    key: "return_rate",
    name: "退货率",
    category: "售后",
    unit: "ratio",
    formula: "存在退货/退款售后的订单数 / 订单数",
    defaultThreshold: 0.08,
    defaultTarget: 0.03,
    direction: "max",
    action: "退货率高于阈值：按商品与原因排查质量、描述不符与包装问题",
    dataSources: ["growth_conversion", "erp_after_sales_case"],
  },
  {
    key: "repeat_purchase_rate",
    name: "复购率",
    category: "留存",
    unit: "ratio",
    formula: "下单 ≥2 次客户数 / 下单客户数",
    defaultThreshold: 0.2,
    defaultTarget: 0.3,
    direction: "min",
    action: "复购率低于阈值：建立售后回访、补货提醒与老客专属报价",
    dataSources: ["growth_conversion"],
  },
  {
    key: "cac_roi",
    name: "获客成本/ROI",
    category: "投放",
    unit: "ratio",
    formula: "ROI = 成交额 / 广告花费；CAC = 广告花费 / 订单数",
    defaultThreshold: 2,
    defaultTarget: 3,
    direction: "min",
    action: "ROI 低于阈值：压缩低效渠道预算，优先复投高转化来源",
    dataSources: ["growth_traffic_observation", "growth_conversion"],
  },
  {
    key: "compliance_cost_ratio",
    name: "合规成本占比",
    category: "合规",
    unit: "ratio",
    formula: "合规成本 / 成交额",
    defaultThreshold: 0.15,
    defaultTarget: 0.1,
    direction: "max",
    action: "合规成本占比高于阈值：复核认证/税务/标签成本并优化目标市场结构",
    dataSources: ["P1c_compliance_cost"],
  },
]

export const METRIC_BY_KEY: Record<string, MetricDefinition> = Object.fromEntries(
  SELLER_METRICS.map((item) => [item.key, item])
)

export function isMetricKey(value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(METRIC_BY_KEY, value)
}

export interface ThresholdOverrideRow {
  metric_key: string
  scope_id: string
  threshold_value: string
  target_value?: string | null
  enabled?: boolean | null
  updated_at?: Date | string | null
  updated_by?: string | null
}

export interface ResolvedThreshold {
  metric_key: string
  threshold_value: number
  target_value: number | null
  source: ThresholdSource
  updated_at: string | null
  updated_by: string | null
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "string" && value.trim()) {
    const num = Number(value.trim())
    return Number.isFinite(num) ? num : null
  }
  return null
}

/** 解析 10 个指标的生效阈值：卖家覆盖优先，否则平台默认 */
export function resolveThresholds(
  overrides: ThresholdOverrideRow[],
  scopeId: string
): Record<string, ResolvedThreshold> {
  const result: Record<string, ResolvedThreshold> = {}
  for (const def of SELLER_METRICS) {
    result[def.key] = {
      metric_key: def.key,
      threshold_value: def.defaultThreshold,
      target_value: def.defaultTarget,
      source: "platform_default",
      updated_at: null,
      updated_by: null,
    }
  }
  for (const row of overrides) {
    if (row.scope_id !== scopeId) continue
    if (row.enabled === false) continue
    const def = METRIC_BY_KEY[row.metric_key]
    if (!def) continue
    const threshold = parseFiniteNumber(row.threshold_value)
    if (threshold === null) continue
    const target = parseFiniteNumber(row.target_value)
    result[row.metric_key] = {
      metric_key: row.metric_key,
      threshold_value: threshold,
      target_value: target ?? def.defaultTarget,
      source: "seller_override",
      updated_at: toIso(row.updated_at),
      updated_by: row.updated_by ?? null,
    }
  }
  return result
}

export function validateThresholdOverride(
  metricKey: unknown,
  body: unknown
): ValidationResult<NormalizedThresholdInput> {
  if (!isMetricKey(metricKey)) {
    return { ok: false, message: "未知的指标键" }
  }
  if (!isPlainObject(body)) return { ok: false, message: "请求体必须是 JSON 对象" }
  const scopeRaw = body.scope_id === undefined || body.scope_id === null || body.scope_id === ""
    ? "default"
    : body.scope_id
  if (!isValidScopeId(scopeRaw)) {
    return { ok: false, message: "scope_id 需为 1-64 位字母/数字/下划线/连字符" }
  }
  const threshold = parseFiniteNumber(body.threshold_value)
  if (threshold === null || threshold < 0 || threshold > 1_000_000_000) {
    return { ok: false, message: "threshold_value 需为 0-1e9 的有限数值" }
  }
  let target: number | null = null
  if (body.target_value !== undefined && body.target_value !== null && body.target_value !== "") {
    const parsed = parseFiniteNumber(body.target_value)
    if (parsed === null || parsed < 0 || parsed > 1_000_000_000) {
      return { ok: false, message: "target_value 需为 0-1e9 的有限数值" }
    }
    target = parsed
  }
  let updatedBy: string | null = null
  if (body.updated_by !== undefined && body.updated_by !== null && body.updated_by !== "") {
    if (typeof body.updated_by !== "string" || body.updated_by.trim().length > 64) {
      return { ok: false, message: "updated_by 长度不能超过 64" }
    }
    updatedBy = body.updated_by.trim() || null
  }
  return {
    ok: true,
    value: {
      metric_key: metricKey,
      scope_id: scopeRaw,
      threshold_value: threshold.toFixed(6),
      target_value: target === null ? null : target.toFixed(6),
      updated_by: updatedBy,
    },
  }
}

export interface NormalizedThresholdInput {
  metric_key: string
  scope_id: string
  threshold_value: string
  target_value: string | null
  updated_by: string | null
}

export interface MetricEventRow {
  event_name: string
  visitor_id: string
  session_id?: string | null
  utm_source?: string | null
  object_id?: string | null
  occurred_at: Date | string
}

export interface MetricRfqRow {
  id?: string
  status?: string | null
  source?: string | null
  created_at: Date | string
  visitor_id?: string | null
}

export interface MetricConversionRow {
  order_id: string
  visitor_id?: string | null
  customer_id?: string | null
  amount: string | number
  currency_code: string
  occurred_at: Date | string
  refund_amount?: string | number | null
  attribution_source?: string | null
  status?: string | null
}

export interface MetricTouchRow {
  id?: string
  visitor_id: string
  session_id?: string | null
  landing_path?: string | null
  referrer?: string | null
  utm_source?: string | null
  click_id_type?: string | null
  occurred_at: Date | string
}

export interface MetricAfterSaleRow {
  order_id: string
  type: string
  status?: string | null
  created_at: Date | string
}

export interface MetricTrafficRow {
  provider?: string | null
  data_origin: string
  metric_date: Date | string
  channel?: string | null
  campaign?: string | null
  sessions?: number | null
  users?: number | null
  conversions?: number | null
  spend_amount?: string | number | null
  currency_code?: string | null
  clicks?: number | null
  impressions?: number | null
}

export interface SellerMetricsInput {
  days: number
  now?: Date
  scopeId?: string
  overrides?: ThresholdOverrideRow[]
  events: MetricEventRow[]
  rfqs: MetricRfqRow[]
  conversions: MetricConversionRow[]
  touches: MetricTouchRow[]
  afterSales: MetricAfterSaleRow[]
  traffic: MetricTrafficRow[]
  /** P1a：OFBiz 利润瀑布聚合（窗口内真实毛利）；null/缺省时指标返回 unavailable */
  marginSummary?: MarginSummaryData | null
  /** P1a：调用 OFBiz 利润聚合失败原因（不伪造毛利） */
  marginError?: string | null
}

export interface MetricResult {
  key: string
  name: string
  category: string
  unit: MetricUnit
  formula: string
  window_days: number
  status: MetricStatus
  value: number | null
  breakdown: Array<Record<string, unknown>>
  threshold: {
    threshold_value: number
    target_value: number | null
    source: ThresholdSource
    updated_at: string | null
    updated_by: string | null
  }
  action: string
  reason: string | null
  data_sources: string[]
  dict_version: string
  currency_code?: string | null
  data_origin?: string | null
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function inWindow(value: Date | string, from: Date, to: Date): boolean {
  const date = toDate(value)
  return !Number.isNaN(date.getTime()) && date.getTime() >= from.getTime() && date.getTime() <= to.getTime()
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function groupConversionsByCurrency(rows: MetricConversionRow[]) {
  const groups = new Map<string, { currency_code: string; amount: number; orders: number }>()
  for (const row of rows) {
    const currency = (row.currency_code || "unknown").toLowerCase()
    const current = groups.get(currency) ?? { currency_code: currency, amount: 0, orders: 0 }
    current.amount += parseFiniteNumber(row.amount) ?? 0
    current.orders += 1
    groups.set(currency, current)
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount || a.currency_code.localeCompare(b.currency_code))
}

interface WindowFacts {
  days: number
  from: Date
  to: Date
  events: MetricEventRow[]
  rfqs: MetricRfqRow[]
  conversions: MetricConversionRow[]
  touches: MetricTouchRow[]
  afterSales: MetricAfterSaleRow[]
  traffic: MetricTrafficRow[]
}

function collectFacts(input: SellerMetricsInput): WindowFacts {
  const now = input.now ?? new Date()
  const days = Math.min(Math.max(Math.floor(input.days), 1), 90)
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  return {
    days,
    from,
    to: now,
    events: input.events.filter((row) => inWindow(row.occurred_at, from, now)),
    rfqs: input.rfqs.filter((row) => inWindow(row.created_at, from, now)),
    conversions: input.conversions.filter((row) => inWindow(row.occurred_at, from, now)),
    touches: input.touches.filter((row) => inWindow(row.occurred_at, from, now)),
    afterSales: input.afterSales.filter((row) => inWindow(row.created_at, from, now)),
    traffic: input.traffic.filter((row) => inWindow(row.metric_date, from, now)),
  }
}

function makeResult(
  def: MetricDefinition,
  threshold: ResolvedThreshold,
  facts: WindowFacts,
  payload: {
    status: MetricStatus
    value: number | null
    breakdown?: Array<Record<string, unknown>>
    reason?: string | null
    currency_code?: string | null
    data_origin?: string | null
  }
): MetricResult {
  return {
    key: def.key,
    name: def.name,
    category: def.category,
    unit: def.unit,
    formula: def.formula,
    window_days: facts.days,
    status: payload.status,
    value: payload.value,
    breakdown: payload.breakdown ?? [],
    threshold: {
      threshold_value: threshold.threshold_value,
      target_value: threshold.target_value,
      source: threshold.source,
      updated_at: threshold.updated_at,
      updated_by: threshold.updated_by,
    },
    action: def.action,
    reason: payload.reason ?? null,
    data_sources: def.dataSources,
    dict_version: METRIC_DICT_VERSION,
    ...(payload.currency_code !== undefined ? { currency_code: payload.currency_code } : {}),
    ...(payload.data_origin !== undefined ? { data_origin: payload.data_origin } : {}),
  }
}

function conversionSource(
  row: MetricConversionRow,
  touchSourceByVisitor: Map<string, string>
): string {
  const explicit = row.attribution_source?.trim()
  if (explicit) return explicit
  if (row.visitor_id) return touchSourceByVisitor.get(row.visitor_id) ?? "direct"
  return "direct"
}

function touchSource(row: MetricTouchRow): string {
  return deriveAttributionSource({
    utmSource: row.utm_source,
    clickIdType: row.click_id_type,
    referrer: row.referrer,
  })
}

/** 计算 10 个决策指标（缺数返回 unavailable/degraded 与原因，不伪造 0） */
export function computeSellerMetrics(input: SellerMetricsInput): MetricResult[] {
  const facts = collectFacts(input)
  const scopeId = input.scopeId ?? "default"
  const thresholds = resolveThresholds(input.overrides ?? [], scopeId)

  // 访客最近触达来源（窗口内触达）
  const touchSourceByVisitor = new Map<string, string>()
  const sortedTouches = [...facts.touches].sort(
    (a, b) => toDate(a.occurred_at).getTime() - toDate(b.occurred_at).getTime()
  )
  for (const touch of sortedTouches) {
    touchSourceByVisitor.set(touch.visitor_id, touchSource(touch))
  }

  const results: MetricResult[] = []

  // 1. 流量来源质量
  {
    const def = METRIC_BY_KEY.traffic_source_quality
    const threshold = thresholds[def.key]
    const visitorsBySource = new Map<string, Set<string>>()
    for (const touch of facts.touches) {
      const source = touchSource(touch)
      const set = visitorsBySource.get(source) ?? new Set<string>()
      set.add(touch.visitor_id)
      visitorsBySource.set(source, set)
    }
    if (facts.touches.length === 0) {
      const eventSources: Record<string, number> = {}
      for (const event of facts.events) {
        const key = event.utm_source?.trim() || "direct"
        eventSources[key] = (eventSources[key] ?? 0) + 1
      }
      results.push(
        makeResult(def, threshold, facts, {
          status: facts.events.length ? "degraded" : "unavailable",
          value: null,
          breakdown: Object.entries(eventSources).map(([source, events]) => ({ source, events })),
          reason: "窗口内无归因触达数据（growth_touch），无法计算来源转化率",
        })
      )
    } else {
      const ordersBySource = new Map<string, { orders: number; revenue: number }>()
      for (const conv of facts.conversions) {
        const source = conversionSource(conv, touchSourceByVisitor)
        const current = ordersBySource.get(source) ?? { orders: 0, revenue: 0 }
        current.orders += 1
        current.revenue += parseFiniteNumber(conv.amount) ?? 0
        ordersBySource.set(source, current)
      }
      const allVisitors = new Set<string>()
      for (const set of visitorsBySource.values()) for (const visitor of set) allVisitors.add(visitor)
      const breakdown = [...visitorsBySource.entries()]
        .map(([source, visitors]) => {
          const orders = ordersBySource.get(source) ?? { orders: 0, revenue: 0 }
          return {
            source,
            visitors: visitors.size,
            orders: orders.orders,
            revenue: round4(orders.revenue),
            conversion_rate: visitors.size ? round4(orders.orders / visitors.size) : 0,
          }
        })
        .sort((a, b) => b.revenue - a.revenue || b.visitors - a.visitors || a.source.localeCompare(b.source))
        .slice(0, 5)
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: allVisitors.size ? round4(facts.conversions.length / allVisitors.size) : 0,
          breakdown,
        })
      )
    }
  }

  // 2. 商品页访问→加购率
  {
    const def = METRIC_BY_KEY.product_view_to_cart_rate
    const threshold = thresholds[def.key]
    const viewSessions = new Set<string>()
    const cartSessions = new Set<string>()
    for (const event of facts.events) {
      const key = event.session_id || event.visitor_id
      if (event.event_name === "product_view") viewSessions.add(key)
      if (event.event_name === "add_to_cart") cartSessions.add(key)
    }
    if (viewSessions.size === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无商品页访问事件（product_view）",
        })
      )
    } else {
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: round4(cartSessions.size / viewSessions.size),
          breakdown: [{ product_view_sessions: viewSessions.size, add_to_cart_sessions: cartSessions.size }],
        })
      )
    }
  }

  // 3. 询盘/下单转化率
  {
    const def = METRIC_BY_KEY.inquiry_order_conversion_rate
    const threshold = thresholds[def.key]
    const rfqCount = facts.rfqs.length
    const orderCount = facts.conversions.length
    if (rfqCount === 0 && orderCount === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无询盘与订单",
        })
      )
    } else if (rfqCount === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "degraded",
          value: null,
          breakdown: [{ rfqs: 0, orders: orderCount }],
          reason: "窗口内无询盘，无法计算询盘转订单率",
        })
      )
    } else {
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: round4(orderCount / rfqCount),
          breakdown: [{ rfqs: rfqCount, orders: orderCount }],
        })
      )
    }
  }

  // 4. 成交额
  {
    const def = METRIC_BY_KEY.gmv
    const threshold = thresholds[def.key]
    const groups = groupConversionsByCurrency(facts.conversions)
    if (groups.length === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无成交订单",
        })
      )
    } else {
      const primary = groups[0]
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: round4(primary.amount),
          currency_code: primary.currency_code,
          breakdown: groups.map((item) => ({
            currency_code: item.currency_code,
            amount: round4(item.amount),
            orders: item.orders,
          })),
        })
      )
    }
  }

  // 5. 客单价
  {
    const def = METRIC_BY_KEY.aov
    const threshold = thresholds[def.key]
    const groups = groupConversionsByCurrency(facts.conversions)
    if (groups.length === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无成交订单",
        })
      )
    } else {
      const primary = groups[0]
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: round4(primary.amount / primary.orders),
          currency_code: primary.currency_code,
          breakdown: groups.map((item) => ({
            currency_code: item.currency_code,
            aov: round4(item.amount / item.orders),
            orders: item.orders,
          })),
        })
      )
    }
  }

  // 6. 真实毛利（P1a：OFBiz 利润瀑布聚合；缺数/缺口降级，不伪造）
  {
    const def = METRIC_BY_KEY.real_gross_margin
    const threshold = thresholds[def.key]
    const summary = input.marginSummary ?? null
    if (!summary) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: input.marginError
            ? `真实毛利不可用：${input.marginError}`
            : "真实毛利依赖落地成本快照（P1a 未提供 OFBiz 利润聚合）",
        })
      )
    } else {
      const groups = new Map<
        string,
        {
          currency_code: string
          netRevenue: number
          totalCost: number
          grossProfit: number
          lineCount: number
          completeCount: number
          incompleteCount: number
        }
      >()
      for (const row of summary.rows ?? []) {
        const currency = String(row.currencyUomId || "unknown").toLowerCase()
        const current = groups.get(currency) ?? {
          currency_code: currency,
          netRevenue: 0,
          totalCost: 0,
          grossProfit: 0,
          lineCount: 0,
          completeCount: 0,
          incompleteCount: 0,
        }
        current.netRevenue += parseFiniteNumber(row.netRevenue) ?? 0
        current.totalCost += parseFiniteNumber(row.totalCost) ?? 0
        current.grossProfit += parseFiniteNumber(row.grossProfit) ?? 0
        current.lineCount += Number(row.lineCount ?? 0) || 0
        current.completeCount += Number(row.completeCount ?? 0) || 0
        current.incompleteCount += Number(row.incompleteCount ?? 0) || 0
        groups.set(currency, current)
      }
      const coverageRatio = parseFiniteNumber(summary.coverage?.ratio ?? null)
      const gapList = (summary.gaps ?? []).map((gap) => gap as Record<string, unknown>)
      if (groups.size === 0) {
        results.push(
          makeResult(def, threshold, facts, {
            status: "unavailable",
            value: null,
            reason: "窗口内无落地成本快照（请先维护成本参数并计算利润瀑布）",
            breakdown: gapList.length ? [{ gaps: gapList }] : [],
          })
        )
      } else {
        const list = [...groups.values()].sort(
          (a, b) => b.netRevenue - a.netRevenue || a.currency_code.localeCompare(b.currency_code)
        )
        const primary = list[0]
        const value = primary.netRevenue > 0 ? round4(primary.grossProfit / primary.netRevenue) : null
        const breakdown: Array<Record<string, unknown>> = list.map((group) => ({
          currency_code: group.currency_code,
          net_revenue: round4(group.netRevenue),
          total_cost: round4(group.totalCost),
          gross_profit: round4(group.grossProfit),
          gross_margin_rate: group.netRevenue > 0 ? round4(group.grossProfit / group.netRevenue) : null,
          lines: group.lineCount,
          complete_lines: group.completeCount,
          incomplete_lines: group.incompleteCount,
        }))
        if (summary.coverage) {
          breakdown.push({
            coverage: {
              net_revenue_covered: parseFiniteNumber(summary.coverage.netRevenueCovered) ?? null,
              net_revenue_total: parseFiniteNumber(summary.coverage.netRevenueTotal) ?? null,
              ratio: coverageRatio,
            },
          })
        }
        if (gapList.length) {
          breakdown.push({ gaps: gapList })
        }
        const hasIncomplete = list.some((group) => group.incompleteCount > 0)
        const coverageIncomplete = coverageRatio !== null && coverageRatio < 1
        let status: MetricStatus = "ok"
        let reason: string | null = null
        if (primary.completeCount === 0 || value === null) {
          status = "unavailable"
          reason = "窗口内无完整落地成本快照"
        } else if (hasIncomplete || coverageIncomplete) {
          status = "degraded"
          reason = `存在成本参数缺口或未计算快照（覆盖率 ${coverageRatio ?? "未知"}）`
        }
        results.push(
          makeResult(def, threshold, facts, {
            status,
            value,
            currency_code: primary.currency_code,
            reason,
            breakdown,
          })
        )
      }
    }
  }

  // 7. 退货率
  {
    const def = METRIC_BY_KEY.return_rate
    const threshold = thresholds[def.key]
    const orderIds = new Set(facts.conversions.map((row) => row.order_id))
    if (orderIds.size === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无成交订单",
        })
      )
    } else {
      const returnOrders = new Set<string>()
      const byType: Record<string, number> = {}
      for (const row of facts.afterSales) {
        byType[row.type] = (byType[row.type] ?? 0) + 1
        if ((row.type === "return" || row.type === "refund") && orderIds.has(row.order_id)) {
          returnOrders.add(row.order_id)
        }
      }
      results.push(
        makeResult(def, threshold, facts, {
          status: "ok",
          value: round4(returnOrders.size / orderIds.size),
          breakdown: [
            { orders: orderIds.size, return_orders: returnOrders.size },
            ...Object.entries(byType).map(([type, count]) => ({ type, count })),
          ],
        })
      )
    }
  }

  // 8. 复购率
  {
    const def = METRIC_BY_KEY.repeat_purchase_rate
    const threshold = thresholds[def.key]
    if (facts.conversions.length === 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "窗口内无成交订单",
        })
      )
    } else {
      const ordersByCustomer = new Map<string, number>()
      for (const conv of facts.conversions) {
        if (!conv.customer_id) continue
        ordersByCustomer.set(conv.customer_id, (ordersByCustomer.get(conv.customer_id) ?? 0) + 1)
      }
      if (ordersByCustomer.size === 0) {
        results.push(
          makeResult(def, threshold, facts, {
            status: "unavailable",
            value: null,
            reason: "订单缺少客户标识，无法计算复购率",
          })
        )
      } else {
        const repeat = [...ordersByCustomer.values()].filter((count) => count >= 2).length
        results.push(
          makeResult(def, threshold, facts, {
            status: "ok",
            value: round4(repeat / ordersByCustomer.size),
            breakdown: [{ customers: ordersByCustomer.size, repeat_customers: repeat }],
          })
        )
      }
    }
  }

  // 9. 获客成本/ROI（外部流量观测）
  {
    const def = METRIC_BY_KEY.cac_roi
    const threshold = thresholds[def.key]
    const spendRows = facts.traffic.filter((row) => parseFiniteNumber(row.spend_amount) !== null)
    const spend = spendRows.reduce((sum, row) => sum + (parseFiniteNumber(row.spend_amount) ?? 0), 0)
    if (spendRows.length === 0 || spend <= 0) {
      results.push(
        makeResult(def, threshold, facts, {
          status: "unavailable",
          value: null,
          reason: "未配置外部流量/广告花费数据（fixture 未同步或真实适配器未配置）",
        })
      )
    } else {
      const origins = new Set(spendRows.map((row) => row.data_origin))
      const dataOrigin =
        origins.size === 1 ? [...origins][0] : "mixed"
      const groups = groupConversionsByCurrency(facts.conversions)
      if (groups.length === 0) {
        results.push(
          makeResult(def, threshold, facts, {
            status: "degraded",
            value: null,
            breakdown: [{ spend: round4(spend), orders: 0 }],
            reason: "有广告花费但窗口内无成交订单，无法计算 ROI",
            data_origin: dataOrigin,
          })
        )
      } else {
        const primary = groups[0]
        const orders = primary.orders
        const roi = round4(primary.amount / spend)
        const fixtureOnly = dataOrigin === "fixture"
        results.push(
          makeResult(def, threshold, facts, {
            status: fixtureOnly ? "degraded" : "ok",
            value: roi,
            currency_code: primary.currency_code,
            data_origin: dataOrigin,
            breakdown: [
              {
                spend: round4(spend),
                orders,
                cac: orders ? round4(spend / orders) : null,
                roi,
                data_origin: dataOrigin,
              },
            ],
            reason: fixtureOnly ? "当前花费数据来源为 fixture 演示数据，非真实广告花费" : null,
          })
        )
      }
    }
  }

  // 10. 合规成本占比（P1c 未接入）
  {
    const def = METRIC_BY_KEY.compliance_cost_ratio
    results.push(
      makeResult(def, thresholds[def.key], facts, {
        status: "unavailable",
        value: null,
        reason: "合规成本数据未接入（P1c 未实施），P0 不输出估算值",
      })
    )
  }

  return results
}

export interface MetricDrilldownResult {
  key: string
  name: string
  rows: Array<Record<string, unknown>>
  count: number
  note?: string
}

/** 指标下钻：返回白名单行结构，不返回敏感明文；limit 上限 100 */
export function computeMetricDrilldown(
  metricKey: string,
  input: SellerMetricsInput,
  limit = 20
): MetricDrilldownResult | null {
  const def = METRIC_BY_KEY[metricKey]
  if (!def) return null
  const facts = collectFacts(input)
  const max = Math.min(Math.max(Math.floor(limit), 1), 100)
  let rows: Array<Record<string, unknown>> = []
  let note: string | undefined

  switch (metricKey) {
    case "traffic_source_quality": {
      rows = facts.touches
        .slice()
        .sort((a, b) => toDate(b.occurred_at).getTime() - toDate(a.occurred_at).getTime())
        .map((row) => ({
          occurred_at: toDate(row.occurred_at).toISOString(),
          visitor_id: row.visitor_id,
          source: touchSource(row),
          landing_path: row.landing_path ?? null,
          utm_source: row.utm_source ?? null,
          click_id_type: row.click_id_type ?? null,
        }))
      break
    }
    case "product_view_to_cart_rate": {
      rows = facts.events
        .filter((row) => row.event_name === "product_view" || row.event_name === "add_to_cart")
        .slice()
        .sort((a, b) => toDate(b.occurred_at).getTime() - toDate(a.occurred_at).getTime())
        .map((row) => ({
          occurred_at: toDate(row.occurred_at).toISOString(),
          event_name: row.event_name,
          visitor_id: row.visitor_id,
          session_id: row.session_id ?? null,
          object_id: row.object_id ?? null,
        }))
      break
    }
    case "inquiry_order_conversion_rate": {
      rows = [
        ...facts.rfqs.map((row) => ({
          kind: "rfq",
          occurred_at: toDate(row.created_at).toISOString(),
          id: row.id ?? null,
          status: row.status ?? null,
          source: row.source ?? null,
        })),
        ...facts.conversions.map((row) => ({
          kind: "order",
          occurred_at: toDate(row.occurred_at).toISOString(),
          order_id: row.order_id,
          amount: row.amount,
          currency_code: row.currency_code,
        })),
      ].sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
      break
    }
    case "gmv":
    case "aov": {
      rows = facts.conversions
        .slice()
        .sort((a, b) => toDate(b.occurred_at).getTime() - toDate(a.occurred_at).getTime())
        .map((row) => ({
          order_id: row.order_id,
          occurred_at: toDate(row.occurred_at).toISOString(),
          amount: row.amount,
          currency_code: row.currency_code,
          attribution_source: row.attribution_source ?? null,
          status: row.status ?? null,
        }))
      break
    }
    case "return_rate": {
      rows = facts.afterSales
        .slice()
        .sort((a, b) => toDate(b.created_at).getTime() - toDate(a.created_at).getTime())
        .map((row) => ({
          order_id: row.order_id,
          type: row.type,
          status: row.status ?? null,
          created_at: toDate(row.created_at).toISOString(),
        }))
      break
    }
    case "repeat_purchase_rate": {
      const map = new Map<string, { customer_id: string; orders: number; total_amount: number }>()
      for (const row of facts.conversions) {
        if (!row.customer_id) continue
        const current = map.get(row.customer_id) ?? {
          customer_id: row.customer_id,
          orders: 0,
          total_amount: 0,
        }
        current.orders += 1
        current.total_amount += parseFiniteNumber(row.amount) ?? 0
        map.set(row.customer_id, current)
      }
      rows = [...map.values()]
        .map((item) => ({ ...item, total_amount: round4(item.total_amount) }))
        .sort((a, b) => b.orders - a.orders || a.customer_id.localeCompare(b.customer_id))
      break
    }
    case "cac_roi": {
      rows = facts.traffic
        .slice()
        .sort((a, b) => toDate(b.metric_date).getTime() - toDate(a.metric_date).getTime())
        .map((row) => ({
          metric_date: toDate(row.metric_date).toISOString().slice(0, 10),
          provider: row.provider ?? null,
          data_origin: row.data_origin,
          channel: row.channel ?? null,
          campaign: row.campaign ?? null,
          sessions: row.sessions ?? null,
          clicks: row.clicks ?? null,
          spend_amount: row.spend_amount ?? null,
          currency_code: row.currency_code ?? null,
        }))
      break
    }
    case "real_gross_margin":
      note = "真实毛利明细请查询 /admin/growth/margin/waterfall（落地成本快照，P1a 已接入）"
      break
    case "compliance_cost_ratio":
      note = "合规成本数据未接入（P1c 未实施），暂无可下钻明细"
      break
    default:
      break
  }

  const count = rows.length
  return {
    key: def.key,
    name: def.name,
    rows: rows.slice(0, max),
    count,
    ...(note ? { note } : {}),
  }
}
