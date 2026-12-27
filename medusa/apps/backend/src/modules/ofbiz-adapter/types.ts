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
export type ErpOrderCreateRequest = components['schemas']['OrderCreateRequest']
export interface ErpSalesDeductionItem {
  orderItemSeqId: string
  productId: string
  facilityId: string
  requestedQuantity: number
  deductedQuantity: number
  shortQuantity: number
  inventoryItemId?: string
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
  items: ErpSalesDeductionItem[]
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
