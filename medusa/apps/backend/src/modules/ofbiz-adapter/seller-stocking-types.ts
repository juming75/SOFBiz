export interface OverseasWarehouseDocument {
  warehouseId: string
  warehouseCode?: string
  warehouseName?: string
  warehouseType?: string
  platformCode?: string
  marketCode?: string
  countryCode?: string
  facilityId?: string
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
  createdByUserLogin?: string
  createdDate?: string
  lastUpdated?: string
}

export interface StockingParamDocument {
  paramId: string
  paramKey?: string
  paramType?: string
  scopeType?: string
  warehouseId?: string | null
  categoryCode?: string | null
  productId?: string | null
  paramValue?: string | number | null
  effectiveFrom?: string
  effectiveTo?: string | null
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
  createdByUserLogin?: string
  createdDate?: string
  lastUpdated?: string
  note?: string | null
}

export interface StockingInboundDocument {
  inboundId: string
  requestId?: string
  warehouseId?: string
  productId?: string
  quantity?: string | number | null
  etaDate?: string | null
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
  createdByUserLogin?: string
  createdDate?: string
  lastUpdated?: string
}

export interface StockingRuleDocument {
  ruleVersionId: string
  name?: string
  statusId?: string
  effectiveFrom?: string
  effectiveTo?: string | null
  configJson?: string
  configHash?: string
  createdByUserLogin?: string
  createdDate?: string
  activatedBy?: string | null
  activatedDate?: string | null
  note?: string | null
}

export interface StockingGap {
  code?: string
  field?: string
  reason?: string
  scope?: Record<string, unknown>
}

export interface StockingConfirmationDocument {
  confirmationId: string
  adviceId?: string
  decision?: string
  confirmedQtyMin?: string | number | null
  confirmedQtyMax?: string | number | null
  confirmedBy?: string
  confirmedAt?: string
  idempotencyKey?: string
  note?: string | null
}

export interface StockingAdviceDocument {
  adviceId: string
  adviceKey?: string
  batchId?: string
  ruleVersionId?: string
  warehouseId?: string
  productId?: string
  categoryCode?: string
  marketCode?: string
  adviceType?: string
  qtyMin?: string | number | null
  qtyMax?: string | number | null
  reorderPoint?: string | number | null
  score?: string | number | null
  reasons?: unknown
  assumptions?: unknown
  gaps?: unknown
  signalsSnapshot?: unknown
  dataAsOf?: string
  asOfDate?: string
  createdByUserLogin?: string
  createdDate?: string
  confirmation?: StockingConfirmationDocument | null
}

export interface StockingWarehouseListResult {
  warehouses: OverseasWarehouseDocument[]
  count: number
}

export interface StockingWarehouseCreateResult {
  warehouse: OverseasWarehouseDocument
}

export interface StockingParamListResult {
  params: StockingParamDocument[]
  count: number
}

export interface StockingParamCreateResult {
  param: StockingParamDocument
  replayed: boolean
}

export interface StockingInboundListResult {
  inbounds: StockingInboundDocument[]
  count: number
}

export interface StockingInboundCreateResult {
  inbound: StockingInboundDocument
  replayed: boolean
}

export interface StockingRuleListResult {
  rules: StockingRuleDocument[]
  count: number
  activeRuleVersionId?: string | null
}

export interface StockingRuleCreateResult {
  rule: StockingRuleDocument
}

export interface StockingRuleActivateResult {
  ruleVersionId: string
  statusId: string
  retiredRuleVersionId?: string | null
}

export interface StockingAdviceComputeResult {
  batchId: string
  ruleVersionId: string
  asOfDate: string
  advice: StockingAdviceDocument[]
  counts: Record<string, number>
  replayedCount: number
}

export interface StockingAdviceQueryResult {
  advice: StockingAdviceDocument[]
  count: number
}

export interface StockingConfirmResult {
  confirmation: StockingConfirmationDocument
  replayed: boolean
}

export interface StockingConfirmationListResult {
  confirmations: StockingConfirmationDocument[]
  count: number
}
