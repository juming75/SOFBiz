export interface MarginSummaryRow {
  bucket?: string
  currencyUomId?: string
  netRevenue?: string | number | null
  totalCost?: string | number | null
  grossProfit?: string | number | null
  grossMarginRate?: string | number | null
  lineCount?: number
  completeCount?: number
  incompleteCount?: number
}

export interface MarginGap {
  componentTypeId?: string
  reason?: string
  scope?: Record<string, unknown>
}

export interface MarginCoverage {
  netRevenueCovered?: string | number | null
  netRevenueTotal?: string | number | null
  ratio?: string | number | null
}

export interface MarginSummaryData {
  range?: Record<string, unknown>
  groupBy?: string
  rows: MarginSummaryRow[]
  gaps?: MarginGap[]
  coverage?: MarginCoverage
  scope_filter_applied?: boolean
}

export interface MarginWaterfallResult {
  snapshots: Array<Record<string, unknown>>
  count: number
  gaps: MarginGap[]
}

export interface MarginComputeResult {
  snapshots: Array<Record<string, unknown>>
  completeCount: number
  incompleteCount: number
  gaps: MarginGap[]
}

export interface CostRateListResult {
  rates: Array<Record<string, unknown>>
  count: number
}

export interface FxRateListResult {
  fxRates: Array<Record<string, unknown>>
  count: number
}

export interface MarginGapsResult {
  gaps: MarginGap[]
  resolved: Array<Record<string, unknown>>
}
