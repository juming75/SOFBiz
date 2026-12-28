import type { MedusaContainer } from "@medusajs/framework/types"
import { GROWTH_MODULE } from "../../modules/growth"
import { ERP_INTEGRATION_MODULE } from "../../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import type { MarginSummaryData } from "../../modules/ofbiz-adapter/seller-profit-types"
import type {
  AfterSalesServiceLike,
  SellerDataServiceLike,
} from "./types"
import type {
  MetricAfterSaleRow,
  MetricConversionRow,
  MetricEventRow,
  MetricRfqRow,
  MetricTouchRow,
  MetricTrafficRow,
  SellerMetricsInput,
  ThresholdOverrideRow,
} from "./metrics"

const MAX_ROWS = 10000

/**
 * 汇总指标计算输入（只读、限量），供 Admin metrics/drilldown 路由复用。
 * 缺模块/缺数据时返回空数组，由 computeSellerMetrics 返回 unavailable/degraded 语义。
 */
export async function loadSellerMetricsInput(
  scope: MedusaContainer,
  options: { days: number; scopeId: string; now?: Date }
): Promise<SellerMetricsInput> {
  const growth = scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
  const scopeFilter = { scope_id: options.scopeId }
  const [events, rfqs, conversions, touches, traffic, overrides] = await Promise.all([
    growth.listGrowthEvents(scopeFilter, { order: { occurred_at: "DESC" }, take: MAX_ROWS }),
    growth.listGrowthRfqs(scopeFilter, { order: { created_at: "DESC" }, take: MAX_ROWS }),
    growth.listGrowthConversions(scopeFilter, { order: { occurred_at: "DESC" }, take: MAX_ROWS }),
    growth.listGrowthTouches(scopeFilter, { order: { occurred_at: "DESC" }, take: MAX_ROWS }),
    growth.listGrowthTrafficObservations(scopeFilter, { order: { metric_date: "DESC" }, take: MAX_ROWS }),
    growth.listGrowthMetricThresholds({ scope_type: "seller", scope_id: options.scopeId }, { take: 1000 }),
  ])

  let afterSales: MetricAfterSaleRow[] = []
  try {
    const erp = scope.resolve(ERP_INTEGRATION_MODULE) as unknown as AfterSalesServiceLike
    const rows = await erp.listErpAfterSalesCases({}, { order: { created_at: "DESC" }, take: MAX_ROWS })
    afterSales = rows.map((row) => ({
      order_id: row.order_id,
      type: row.type,
      status: row.status ?? null,
      created_at: row.created_at,
    }))
  } catch {
    afterSales = []
  }

  const now = options.now ?? new Date()
  let marginSummary: MarginSummaryData | null = null
  let marginError: string | null = null
  try {
    const adapter = scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as {
      getMarginSummary(params: { from: string; to: string; storeId?: string }): Promise<MarginSummaryData>
    }
    const from = new Date(now.getTime() - options.days * 24 * 60 * 60 * 1000)
    const storeId = resolveScopeStoreId(options.scopeId)
    marginSummary = await adapter.getMarginSummary({
      from: toOfbizDateTime(from),
      to: toOfbizDateTime(now),
      ...(storeId ? { storeId } : {}),
    })
  } catch (error) {
    marginError = error instanceof Error ? error.message : String(error)
  }

  return {
    days: options.days,
    now,
    scopeId: options.scopeId,
    overrides: overrides as unknown as ThresholdOverrideRow[],
    events: events.map((row) => ({
      event_name: String(row.event_name ?? ""),
      visitor_id: String(row.visitor_id ?? ""),
      session_id: (row.session_id as string | null) ?? null,
      utm_source: (row.utm_source as string | null) ?? null,
      object_id: (row.object_id as string | null) ?? null,
      occurred_at: row.occurred_at as Date | string,
    })) as MetricEventRow[],
    rfqs: rfqs.map((row) => ({
      id: String(row.id ?? ""),
      status: (row.status as string | null) ?? null,
      source: (row.source as string | null) ?? null,
      created_at: row.created_at as Date | string,
      visitor_id: (row.visitor_id as string | null) ?? null,
    })) as MetricRfqRow[],
    conversions: conversions.map((row) => ({
      order_id: row.order_id,
      visitor_id: row.visitor_id,
      customer_id: row.customer_id,
      amount: row.amount,
      currency_code: row.currency_code,
      occurred_at: row.occurred_at,
      refund_amount: row.refund_amount,
      attribution_source: row.attribution_source,
      status: row.status,
    })) as MetricConversionRow[],
    touches: touches.map((row) => ({
      id: row.id,
      visitor_id: row.visitor_id,
      session_id: row.session_id,
      landing_path: row.landing_path,
      referrer: row.referrer,
      utm_source: row.utm_source,
      click_id_type: row.click_id_type,
      occurred_at: row.occurred_at,
    })) as MetricTouchRow[],
    traffic: traffic.map((row) => ({
      provider: row.provider,
      data_origin: row.data_origin,
      metric_date: row.metric_date,
      channel: row.channel,
      campaign: row.campaign,
      sessions: row.sessions,
      users: row.users,
      conversions: row.conversions,
      spend_amount: row.spend_amount,
      currency_code: row.currency_code,
      clicks: row.clicks,
      impressions: row.impressions,
    })) as MetricTrafficRow[],
    afterSales,
    marginSummary,
    marginError,
  }
}

function toOfbizDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ")
}

function resolveScopeStoreId(scopeId: string): string | undefined {
  const raw = process.env.SELLER_SCOPE_STORE_MAP
  if (!raw) {
    return undefined
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const value = parsed?.[scopeId]
    return typeof value === "string" && value.trim() ? value.trim() : undefined
  } catch {
    return undefined
  }
}
