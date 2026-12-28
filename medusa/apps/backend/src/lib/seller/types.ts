import type {
  NormalizedConversionInput,
  NormalizedIdentityLinkInput,
  NormalizedTouchInput,
} from "../growth/attribution"
import type { NormalizedEventInput } from "../growth/validation"
import type { NormalizedThresholdInput } from "./metrics"
import type { TrafficObservationInput } from "./adapters"

export interface GrowthTouchRecord {
  id: string
  scope_id: string
  visitor_id: string
  session_id: string | null
  landing_path: string
  referrer: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_term: string | null
  utm_content: string | null
  click_id_type: string | null
  click_id_value: string | null
  consent: boolean
  dedupe_key: string
  occurred_at: Date | string
}

export interface GrowthIdentityLinkRecord {
  id: string
  scope_id: string
  visitor_id: string | null
  customer_id: string | null
  order_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  link_type: string
  source: string | null
  idempotency_key: string
  linked_at: Date | string
}

export interface GrowthConversionRecord {
  id: string
  scope_id: string
  order_id: string
  visitor_id: string | null
  customer_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  amount: string
  currency_code: string
  item_count: number
  status: string
  refund_amount: string | null
  attribution_source: string | null
  first_touch_id: string | null
  last_touch_id: string | null
  occurred_at: Date | string
}

export interface GrowthMetricThresholdRecord {
  id: string
  scope_type: string
  scope_id: string
  metric_key: string
  threshold_value: string
  target_value: string | null
  enabled: boolean
  updated_by: string | null
  updated_at: Date | string
}

export interface GrowthTrafficObservationRecord {
  id: string
  scope_id: string
  provider: string
  data_origin: string
  metric_date: Date | string
  channel: string | null
  campaign: string | null
  sessions: number | null
  users: number | null
  conversions: number | null
  spend_amount: string | null
  currency_code: string | null
  impressions: number | null
  clicks: number | null
  dedupe_key: string
}

export interface SellerDataServiceLike {
  ingestEvents(events: NormalizedEventInput[]): Promise<unknown[]>
  upsertTouches(touches: NormalizedTouchInput[]): Promise<{ created: number; total: number }>
  upsertIdentityLink(link: NormalizedIdentityLinkInput): Promise<{ link: GrowthIdentityLinkRecord; created: boolean }>
  upsertConversion(conversion: NormalizedConversionInput): Promise<{ conversion: GrowthConversionRecord; created: boolean }>
  updateConversionOfbizOrder(
    orderId: string,
    ofbizOrderId: string,
    channelOrderId?: string | null
  ): Promise<{ conversionUpdated: number; linksUpdated: number }>
  setMetricThresholdOverride(
    input: NormalizedThresholdInput
  ): Promise<{ threshold: GrowthMetricThresholdRecord; created: boolean }>
  resetMetricThresholdOverride(scopeId: string, metricKey: string): Promise<{ reset: boolean }>
  upsertTrafficObservations(
    observations: TrafficObservationInput[]
  ): Promise<{ created: number; updated: number }>

  listGrowthTouches(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthTouchRecord[]>
  listGrowthIdentityLinks(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthIdentityLinkRecord[]>
  listGrowthConversions(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthConversionRecord[]>
  listGrowthMetricThresholds(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthMetricThresholdRecord[]>
  listGrowthTrafficObservations(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthTrafficObservationRecord[]>
  listGrowthEvents(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>
  listGrowthRfqs(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>
}

export interface AfterSalesRowLike {
  order_id: string
  type: string
  status?: string | null
  created_at: Date | string
}

export interface AfterSalesServiceLike {
  listErpAfterSalesCases(
    filter?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<AfterSalesRowLike[]>
}
