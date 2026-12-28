/**
 * Contract types. Field definitions live in the generated `openapi.d.ts`
 * (source: contracts/openapi/sof-erp-commerce.yaml); this file only re-exports
 * them and adds runtime constants.
 */
import type { components } from './openapi'

export type ErpEnvelope<T> = Omit<components['schemas']['Envelope'], 'data'> & {
  data: T
}

export type ErpProduct = components['schemas']['Product']
export type ErpInventoryAvailability = components['schemas']['InventoryAvailability']
export type ErpPriceQuote = components['schemas']['PriceQuote']
export type ErpOrderLine = components['schemas']['OrderLine']
export type ErpOrderTotals = components['schemas']['OrderTotals']
export type ErpAddress = components['schemas']['Address']
export type ErpCustomer = NonNullable<components['schemas']['OrderCreateRequest']['customer']>
export type ErpChannelInventoryMode = 'SHARED' | 'DEDICATED'

export type ErpOrderCreateRequest = Omit<components['schemas']['OrderCreateRequest'], 'inventoryMode'> & {
  /** 渠道短码（写入 OFBiz OrderAttribute CARPAI_CHANNEL_CODE） */
  channelCode?: string
  /** DEDICATED 仅消耗匹配渠道分配桶；缺省不传，由 OFBiz 按 SHARED 处理 */
  inventoryMode?: ErpChannelInventoryMode
}
export interface ErpSalesDeductionItem {
  orderItemSeqId: string
  productId: string
  facilityId: string
  requestedQuantity: number
  deductedQuantity: number
  shortQuantity: number
  inventoryItemId?: string
}

export interface ErpOrderChannelAllocationConsumption {
  allocationId: string
  facilityId: string
  consumedQuantity: number
}

export interface ErpOrderChannelAllocationSummary {
  channelCode: string
  inventoryMode: ErpChannelInventoryMode
  consumedTotal: number
  shortageQuantity: number
  allocations: ErpOrderChannelAllocationConsumption[]
}

export interface ErpSalesDeductionDocument {
  deductionId?: string
  orderId: string
  channelOrderId?: string
  storeId?: string
  statusId: 'DEDUCTION_PENDING' | 'DEDUCTION_COMPLETED' | 'DEDUCTION_SHORTAGE'
  totalRequested: number
  totalDeducted: number
  totalShortage: number
  createdDate?: string
  idempotentReplay: boolean
  /** DEDICATED 订单的渠道分配消耗摘要（SHARED 不返回） */
  channelAllocation?: ErpOrderChannelAllocationSummary
  items: ErpSalesDeductionItem[]
}

export interface ErpSalesDeductionReversalItemInput {
  deductionItemId?: string
  orderItemSeqId?: string
  productId?: string
  quantity: number
}

export interface ErpSalesDeductionReversalCreateRequest {
  requestId: string
  deductionId?: string
  orderId?: string
  reasonCode: string
  targetFacilityId: string
  note?: string
  approvalUserLoginId?: string
  items: ErpSalesDeductionReversalItemInput[]
}

export interface ErpSalesDeductionReversalItem {
  reversalItemId: string
  deductionItemId: string
  deductionId: string
  orderId: string
  orderItemSeqId?: string | null
  productId: string
  facilityId?: string | null
  targetFacilityId: string
  inventoryItemId?: string | null
  inventoryItemDetailSeqId?: string | null
  quantity: number
  originalDeductedQuantity: number
  cumulativeReversedQuantity: number
  reasonCode: string
}

export interface ErpSalesDeductionReversalDocument {
  reversalId: string
  requestId: string
  deductionId: string
  orderId: string
  channelOrderId?: string | null
  targetFacilityId: string
  reasonCode: string
  note?: string | null
  statusId: 'REVERSAL_COMPLETED' | string
  totalQuantity: number
  approvedByUserLogin?: string | null
  approvedDate?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
  updatedByUserLogin?: string | null
  updatedDate?: string | null
  idempotentReplay: boolean
  items: ErpSalesDeductionReversalItem[]
}

export interface ErpSalesDeductionReversalList {
  items: ErpSalesDeductionReversalDocument[]
  count: number
  total?: number
  limit?: number
  offset?: number
}

export interface ErpSalesDeductionReversalListQuery {
  reversalId?: string
  requestId?: string
  deductionId?: string
  orderId?: string
  statusId?: string
  limit?: number
  offset?: number
}

export interface ErpChannelAllocationCreateRequest {
  requestId: string
  productId: string
  facilityId?: string
  quantity: number
  note?: string
}

export interface ErpChannelAllocationReleaseRequest {
  requestId: string
  quantity?: number
  note?: string
}

export interface ErpChannelAllocationDocument {
  allocationId: string
  requestId: string
  channelCode: string
  productId: string
  facilityId: string
  quantity: number
  consumedQuantity: number
  releasedQuantity: number
  remainingQuantity: number
  statusId: 'ACTIVE' | 'CLOSED'
  note?: string | null
  createdDate?: string
  idempotentReplay: boolean
}

export interface ErpChannelAllocationList {
  items: ErpChannelAllocationDocument[]
  total: number
}

export interface ErpChannelInventoryFacility {
  facilityId: string
  onHand: number
  atp: number
  allocatedRemaining: number
  otherAllocated: number
  freeToAllocate: number
  sellable: number
}

export interface ErpChannelInventoryResponse {
  channelCode: string
  productId: string
  inventoryModeHint?: ErpChannelInventoryMode
  buffer?: number
  facilities: ErpChannelInventoryFacility[]
}

export interface ErpChannelReconcileEntry {
  entryId: string
  allocationId: string
  channelCode: string
  productId: string
  facilityId: string
  entryType: string
  quantity: number
  orderId?: string | null
  orderItemSeqId?: string | null
  requestId?: string | null
  idempotencyKey: string
  createdDate: string
}

export interface ErpChannelReconcileDeduction {
  orderId: string
  deductionId?: string | null
  orderItemSeqId?: string | null
  productId: string
  facilityId?: string | null
  requestedQuantity?: number
  deductedQuantity: number
  shortQuantity?: number
  deductionStatusId?: string | null
  missingDeduction?: boolean
}

export interface ErpChannelReconcileInventory {
  productId: string
  facilityId: string
  onHand: number
  atp: number
  allocatedRemaining: number
  otherAllocated: number
  freeToAllocate: number
}

export interface ErpUnifiedAccount {
  userLoginId: string
  roleTypeId: "FACTORY" | "MERCHANT" | "BUYER"
  partyId?: string | null
  enabled: boolean
  emailMasked?: string | null
  emailHash?: string | null
  medusaUserId?: string | null
}

export interface ErpUnifiedAccountsResponse {
  accounts: ErpUnifiedAccount[]
  total: number
}

export interface ErpChannelReconcileResponse {
  channelCode: string
  generatedAt: string
  allocations: ErpChannelAllocationDocument[]
  entries: ErpChannelReconcileEntry[]
  deductions: ErpChannelReconcileDeduction[]
  inventory: ErpChannelReconcileInventory[]
}

export type ErpOrderCreateResponse = components['schemas']['OrderCreateResponse'] & {
  inventoryDeduction?: ErpSalesDeductionDocument
}
export type ErpOrderStatusEvent = components['schemas']['OrderStatusEvent']
export type ErpOrderStatus = ErpOrderStatusEvent['status']

export interface ErpInventoryTransferRequest {
  productId: string
  fromFacilityId: string
  toFacilityId: string
  quantity: number
  requestId: string
  note?: string
}

export interface ErpFacilityBalance {
  facilityId: string
  onHand: number
  availableToPromise: number
}

export interface ErpInventoryTransferResult {
  transferId: string
  requestId: string
  productId: string
  fromFacilityId: string
  toFacilityId: string
  quantity: number
  statusId: string
  completedAt?: string
  idempotentReplay: boolean
  balances: { from: ErpFacilityBalance; to: ErpFacilityBalance }
}

/** D2 主体-店铺-商品-仓库角色映射，对齐 OFBiz CarpaiFacilityMapping 视图。 */
export type ErpFacilityRole =
  | 'RAW'
  | 'WIP'
  | 'FG'
  | 'GW'
  | 'AS'
  | 'BATCH'
  | 'IN_TRANSIT'
  | 'OVERSEAS'

export interface ErpFacilityMapping {
  mappingId: string
  partyId?: string | null
  storeId?: string | null
  storeCode?: string | null
  productId?: string | null
  productPrefix?: string | null
  categoryId?: string | null
  facilityRole: ErpFacilityRole | string
  facilityId: string
  priority?: number | null
  statusId?: string | null
  validFrom?: string | null
  validTo?: string | null
  sourceType?: string | null
  note?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
  updatedByUserLogin?: string | null
  updatedDate?: string | null
}

export interface ErpFacilityMappingListQuery {
  partyId?: string
  storeId?: string
  storeCode?: string
  productId?: string
  productPrefix?: string
  categoryId?: string
  facilityRole?: string
  facilityId?: string
  statusId?: string
  [key: string]: string | number | undefined
}

export interface ErpFacilityMappingList {
  items: ErpFacilityMapping[]
  count: number
}

export interface ErpFacilityMappingUpsertRequest {
  mappingId?: string
  partyId?: string | null
  storeId?: string | null
  storeCode?: string | null
  productId?: string | null
  productPrefix?: string | null
  categoryId?: string | null
  facilityRole: ErpFacilityRole | string
  facilityId: string
  priority?: number
  statusId?: 'ACTIVE' | 'DISABLED' | string
  validFrom?: string | null
  validTo?: string | null
  sourceType?: 'SEED' | 'MANUAL' | 'IMPORT' | string
  note?: string | null
}

export interface ErpFacilityMappingResolveRequest {
  productId?: string
  storeCode?: string
  partyId?: string
  categoryId?: string
  facilityRole: ErpFacilityRole | string
  /** 显式指定仓库时 OFBiz 直接返回 source=EXPLICIT，不再评分解析。 */
  facilityId?: string
}

export interface ErpFacilityMappingResolveResult extends Partial<ErpFacilityMapping> {
  facilityId: string
  facilityRole: ErpFacilityRole | string
  /** MAPPING=评分命中；EXPLICIT=显式仓直通。 */
  source: 'MAPPING' | 'EXPLICIT' | string
}

export interface ErpFacilityMappingStatusRequest {
  statusId: 'ACTIVE' | 'DISABLED' | string
}

export const ERP_ORDER_STATUSES: readonly ErpOrderStatus[] = [
  'ORDER_CREATED',
  'ORDER_APPROVED',
  'ORDER_IN_PROGRESS',
  'ORDER_SHIPPED',
  'ORDER_COMPLETED',
  'ORDER_CANCELLED',
]

export interface ErpReturnReceiptItemInput {
  returnItemSeqId?: string
  productId?: string
  quantity: number
}

export interface ErpReturnReceiptRequest {
  requestId: string
  items: ErpReturnReceiptItemInput[]
  fromFacilityId?: string
  toFacilityId?: string
  note?: string
}

export interface ErpReturnReceiptResult {
  receiptId: string
  requestId: string
  channelAfterSaleId: string
  returnId: string
  fromFacilityId: string
  toFacilityId: string
  totalQuantity: number
  statusId: string
  createdDate?: string
  idempotentReplay: boolean
  items: Array<{
    returnItemSeqId: string
    productId: string
    quantity: number
    receivedQuantity?: number
    returnQuantity?: number
  }>
}

export interface ErpProductCost {
  productId: string
  currencyUomId: string
  basePrice: number
  logisticsCost: number
  capitalCost: number
  laborCost: number
  otherCost: number
  landedCost: number
  costModelConfigured: boolean
  effectiveDate?: string | null
  updatedByUserLogin?: string | null
  lastUpdated?: string | null
}

/** D3 OFBiz 采购/制造成本快照；敏感数据仅允许进入 Medusa admin-only 模块。 */
export interface ErpCostSnapshot {
  snapshotId: string
  productId: string
  facilityId?: string | null
  costDomain: string
  sourceType?: string | null
  sourceId?: string | null
  unitCost?: number | string | null
  quantity?: number | string | null
  totalCost?: number | string | null
  currencyUomId?: string | null
  weightedAvgUnitCost?: number | string | null
  cumulativeQuantity?: number | string | null
  cumulativeCost?: number | string | null
  detail?: string | Record<string, unknown> | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface ErpCostSnapshotList {
  items: ErpCostSnapshot[]
  count: number
}

export interface ErpCostSnapshotListQuery {
  productId?: string
  facilityId?: string
  costDomain?: string
  sourceType?: string
  sourceId?: string
  currencyUomId?: string
  limit?: number
}

export interface ErpPurchaseCostBackfillRetryRequest {
  backfillId?: string
  receiptId?: string
  productId?: string
  facilityId?: string
  orderId?: string
  orderItemSeqId?: string
  inventoryItemId?: string
  unitCost?: number
  quantityAccepted?: number
}

export interface ErpPriceGuardRequest {
  productId: string
  unitPrice: number
  channelType?: "LIVE" | "ONLINE" | "ALL"
  exceptionId?: string
  currencyUomId?: string
}

export type ErpPriceGuardDecision = "PASS" | "ALLOWED_BY_EXCEPTION"

export interface ErpPriceGuardResult {
  decision: ErpPriceGuardDecision
  productId: string
  unitPrice: number
  landedCost: number
  margin: number
  channelType: string
  exceptionId?: string
}

export interface ErpPriceExceptionRequest {
  productId: string
  floorPrice: number
  reasonTypeId: "PROMOTION" | "CLEARANCE" | "OTHER"
  validTo: string
  channelType?: "LIVE" | "ONLINE" | "ALL"
  validFrom?: string
  note?: string
  currencyUomId?: string
}

export interface ErpPriceException {
  exceptionId: string
  productId: string
  channelType: string
  floorPrice: number
  landedCost: number
  reasonTypeId: string
  statusId: "REQUESTED" | "APPROVED" | "REJECTED"
  requestedByUserLogin: string
  requestedDate: string
  approvedByUserLogin?: string | null
  approvedDate?: string | null
  validFrom: string
  validTo: string
  note?: string | null
}
