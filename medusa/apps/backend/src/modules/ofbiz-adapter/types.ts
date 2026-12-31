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

// ── 组织/人员管理（OFBiz Party 模型 /carpai/org/v1/*，Medusa 仅代理） ──

export interface OrgRoleView {
  roleTypeId: string
  description?: string | null
}

export interface OrgPartyView {
  partyId: string
  partyTypeId: "PERSON" | "PARTY_GROUP" | string
  statusId?: string | null
  description?: string | null
  externalId?: string | null
  createdDate?: string | null
  firstName?: string | null
  lastName?: string | null
  comments?: string | null
  groupName?: string | null
  displayName: string
  roles: OrgRoleView[]
}

export interface OrgUserLoginView {
  userLoginId?: string | null
  partyId?: string | null
  enabled?: string | null
  requirePasswordChange?: string | null
  lastUpdatedStamp?: string | null
}

export interface OrgPartyDetail extends OrgPartyView {
  emails?: Array<{ contactMechId: string; infoString?: string | null }>
  phones?: Array<{
    contactMechId: string
    countryCode?: string | null
    areaCode?: string | null
    contactNumber?: string | null
  }>
  userLogins: OrgUserLoginView[]
}

export interface OrgPartyListQuery {
  keyword?: string
  partyTypeId?: string
  roleTypeId?: string
  statusId?: string
  limit?: string | number
  offset?: string | number
  [key: string]: string | number | undefined
}

export interface OrgPartyList {
  items: OrgPartyView[]
  count: number
  limit?: number
  offset?: number
}

export interface OrgCreatePartyRequest {
  partyId?: string
  partyTypeId: string
  firstName?: string
  lastName?: string
  groupName?: string
  statusId?: string
  description?: string
  externalId?: string
  comments?: string
  roleTypeId?: string
}

export interface OrgUpdatePartyRequest {
  firstName?: string
  lastName?: string
  groupName?: string
  description?: string
  externalId?: string
  comments?: string
}

export interface OrgCreateUserLoginRequest {
  userLoginId: string
  currentPassword: string
  currentPasswordVerify?: string
}

export interface OrgRoleType {
  roleTypeId: string
  description?: string | null
  parentTypeId?: string | null
}

export interface OrgRoleTypeList {
  items: OrgRoleType[]
  count: number
  limit?: number
}

// ── MES 车间看板（OFBiz /carpai/mes/v1/dashboard，Medusa 仅代理） ──

export interface MesDashboardQuery {
  facilityId?: string
  reportType?: string
  [key: string]: string | undefined
}

export interface MesDashboardWorkOrderView {
  workEffortId: string
  woId?: string | null
  productId?: string | null
  facilityId?: string | null
  quantityToProduce?: number | null
  goodQtyTotal?: number | null
  scrapQtyTotal?: number | null
  reworkQtyTotal?: number | null
  progressPct?: number | null
  lastReportTs?: string | null
}

export interface MesDashboardReportView {
  reportLogId: string
  reportType?: string | null
  workEffortId?: string | null
  woId?: string | null
  externalRefId?: string | null
  reportTs?: string | null
  processedStatus?: string | null
  conservationStatus?: string | null
}

export interface MesDashboardData {
  totals: {
    workOrders: number
    inProgress: number
    completed: number
    quantityToProduce: number
    goodQtyTotal: number
    scrapQtyTotal: number
    reworkQtyTotal: number
  }
  byMesStatus: Record<string, number>
  byDownloadStatus: Record<string, number>
  inProgressList: MesDashboardWorkOrderView[]
  recentReports: MesDashboardReportView[]
  facilityId?: string | null
}

// ── MES 报表台账下钻（OFBiz /carpai/mes/v1/reports，看板 recentReports 分页展开） ──

export interface MesReportQuery {
  reportType?: string
  workEffortId?: string
  woId?: string
  facilityId?: string
  processedStatus?: string
  conservationStatus?: string
  dateFrom?: string
  dateTo?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface MesReportItemView {
  reportLogId: string
  reportType?: string | null
  workEffortId?: string | null
  woId?: string | null
  externalRefId?: string | null
  facilityId?: string | null
  reportTs?: string | null
  processedStatus?: string | null
  conservationStatus?: string | null
  conservationMessage?: string | null
  processingMessage?: string | null
  responseCode?: number | null
  replayCount?: number | null
  finishedGoodQty?: number | null
  scrapQty?: number | null
  reworkQty?: number | null
  laborHours?: number | null
  qualityResult?: string | null
  defectCode?: string | null
}

export interface MesReportsData {
  items: MesReportItemView[]
  total: number
  pageIndex: number
  pageSize: number
  filters?: Record<string, string | null>
}

// ── MES SPC 控制图（OFBiz /carpai/mes/v1/spc，X-bar/R + 判异规则） ──

export interface MesSpcQuery {
  metric?: string
  itemName?: string
  inspectionType?: string
  facilityId?: string
  dateFrom?: string
  dateTo?: string
  subgroupSize?: number
  [key: string]: string | number | undefined
}

export interface MesSpcSubgroupView {
  index: number
  groupKey: string
  n: number
  xbar: number
  range: number
  subgroupTs?: string | null
  values: number[]
}

export interface MesSpcAlarm {
  rule: string
  index: number
  groupKey: string
  message: string
}

export interface MesSpcData {
  metric: string
  itemName?: string | null
  facilityId?: string | null
  subgroupSize: number
  stats: {
    subgroups: number
    samples: number
    grandMean: number
    rBar: number
    sigma?: number | null
  }
  controlLimits: {
    uclX: number
    lclX: number
    centerLine: number
    uclR: number
    lclR: number
    centerR: number
  }
  subgroups: MesSpcSubgroupView[]
  alarms: MesSpcAlarm[]
}

// ── QC 检验看板（OFBiz /carpai/qc/v1/dashboard，Medusa 仅代理） ──

export interface QcDashboardQuery {
  facilityId?: string
  inspectionType?: string
  dateFrom?: string
  dateTo?: string
  [key: string]: string | undefined
}

export interface QcDashboardTypeStats {
  total: number
  passed: number
  failed: number
  inProgress: number
  passRate?: number | null
}

export interface QcDashboardOrderView {
  inspectionId: string
  inspectionNo?: string | null
  inspectionType?: string | null
  sourceType?: string | null
  sourceRefId?: string | null
  workEffortId?: string | null
  productId?: string | null
  lotId?: string | null
  snId?: string | null
  sourceQty?: number | null
  sampleQty?: number | null
  inspectedQty?: number | null
  passQty?: number | null
  failQty?: number | null
  statusId?: string | null
  facilityId?: string | null
}

export interface QcDashboardData {
  window: {
    dateFrom?: string | null
    dateTo?: string | null
    facilityId?: string | null
    inspectionType?: string | null
  }
  totals: {
    orders: number
    inspectedQty: number
    failQty: number
  }
  statusCounts: Record<string, number>
  typeStats: Record<string, QcDashboardTypeStats>
  defectTop: Array<{ defectCode: string; count: number }>
  pendingList: QcDashboardOrderView[]
}

// ── QC 检验模板库版本化（OFBiz /carpai/qc/v1/plans/{planId}/revisions） ──

export interface QcPlanRevisionView {
  revisionId: string
  planId: string
  revisionNo: number
  planVersion?: number | null
  planName?: string | null
  inspectionType?: string | null
  productId?: string | null
  facilityId?: string | null
  samplingType?: string | null
  sampleQty?: number | null
  aqlCode?: string | null
  planStatusAtSnapshot?: string | null
  itemCount?: number | null
  changeRemarks?: string | null
  publishedBy?: string | null
  publishedTs?: string | null
}

export interface QcPlanRevisionItemView {
  seqId: number
  itemName?: string | null
  specRequirement?: string | null
  lowerTolerance?: number | null
  upperTolerance?: number | null
  unit?: string | null
  criticalFlag?: string | null
  mandatoryFlag?: string | null
  remarks?: string | null
}

export interface QcPlanRevisionList {
  planId: string
  total: number
  revisions: QcPlanRevisionView[]
}

export interface QcPlanRevisionDetail {
  revision: QcPlanRevisionView & { items: QcPlanRevisionItemView[] }
}

export interface QcPlanRevisionPublishResult {
  revision: QcPlanRevisionView
  plan?: Record<string, unknown>
}

// ── QC AQL 查表（OFBiz /carpai/qc/v1/analysis/aql-lookup，含转移严格度） ──

export interface QcAqlLookupResult {
  lotSize: number
  aql: number
  severity?: string
  standard?: string
  plan: {
    sampleSizeCode: string
    sampleQty: number
    ac: number
    re: number
    lotMax: number
    severity?: string
  }
}

// ── QC SPC 控制图（OFBiz /carpai/qc/v1/analysis/control-chart） ──

export type QcChartType = 'XBAR_R' | 'XBAR_S' | 'I_MR' | 'P' | 'C' | 'U'

export interface QcControlChartQuery {
  chartType?: QcChartType | string
  inspectionType?: string
  faciltyId?: string
  facilityId?: string
  itemName?: string
  dateFrom?: string
  dateTo?: string
  subgroupSize?: number | string
  [key: string]: string | number | undefined
}

export interface QcViolation {
  index: number
  rules: string[]
}

export interface QcViolationRule {
  rule: string
  description?: string
}

export interface QcControlChartData {
  chartType: string
  itemName?: string | null
  subgroupSize?: number | null
  sampleCount?: number | null
  groupCount: number
  mean?: number | null
  center: number
  ucl: number
  lcl: number
  rCenter?: number | null
  rUcl?: number | null
  rLcl?: number | null
  points: number[]
  ranges?: number[]
  sigmaEstimate?: number | null
  sigmaEstimateSource?: string | null
  sigma?: number | null
  nBar?: number | null
  totalFailQty?: number | null
  totalInspectedQty?: number | null
  violations: QcViolation[]
  rViolations?: QcViolation[]
  violationRules: Array<QcViolationRule | string>
}

// ── QC 过程能力 Cp/Cpk（OFBiz /carpai/qc/v1/analysis/capability） ──

export interface QcCapabilityQuery {
  usl?: number | string
  lsl?: number | string
  inspectionType?: string
  faciltyId?: string
  facilityId?: string
  itemName?: string
  dateFrom?: string
  dateTo?: string
  subgroupSize?: number | string
  [key: string]: string | number | undefined
}

export interface QcCapabilityData {
  itemName?: string | null
  usl?: number | null
  lsl?: number | null
  n: number
  mean?: number | null
  rBar?: number | null
  subgroupSize?: number | null
  groupCount?: number | null
  sigmaWithin: number
  sigmaOverall: number
  sigmaUsedForCap?: string | null
  Cp?: number | null
  Cpk?: number | null
  Cpu?: number | null
  Cpl?: number | null
  Pp?: number | null
  Ppk?: number | null
  Ppu?: number | null
  Ppl?: number | null
  standard?: string | null
  outOfSpecCount?: number | null
  outOfSpecPercents?: number | null
}

// ── QC AQL 批次判定（OFBiz /carpai/qc/v1/analysis/juge-lot、juge-lots） ──

export interface QcLotJudgeRequest {
  inspectionType?: string
  productId: string
  faciltyId?: string
  facilityId?: string
  aql: string | number
  lotSize: number | string
  defectQty?: number | string
  lotId?: string
  aproveReduced?: string
  restarted?: string
  restart?: string
  remarks?: string
  [key: string]: string | number | undefined
}

export interface QcLotJudgeStateView {
  severity: string
  tronsferScore: number
  rejectsInWindow5?: number
  window5Size?: number
  tightAccepts?: number
  tightRejects?: number
  redusedReady?: boolean
  judgedLots?: number
}

export interface QcLotJudgementView {
  judgeId: string | number
  judgeNo?: string | null
  lotId?: string | null
  inspectionType?: string | null
  productId?: string | null
  facilityId?: string | null
  aql?: string | null
  lotSize?: number | null
  sampleSizeCode?: string | null
  sampleQty?: number | null
  ac?: number | null
  re?: number | null
  severity?: string | null
  defectQty?: number | null
  verdict?: string | null
  bonusFlag?: string | null
  aproveReduced?: string | null
  restartedFlag?: string | null
  nextSeverity?: string | null
  tronsferScore?: number | null
  reason?: string | null
  judgedBy?: string | null
  judgedTs?: string | null
  remarks?: string | null
}

export interface QcLotJudgeResult {
  judgement: QcLotJudgementView
  plan?: Record<string, unknown>
  accepted?: boolean
  reason?: string | null
  state: QcLotJudgeStateView
}

export interface QcLotJudgesQuery {
  inspectionType?: string
  productId: string
  faciltyId?: string
  facilityId?: string
  aql: string | number
  limit?: number | string
  [key: string]: string | number | undefined
}

export interface QcLotJudgesResult {
  inspectionType: string
  productId: string
  facilityId?: string | null
  aql: number
  total: number
  state: QcLotJudgeStateView
  judments: QcLotJudgementView[]
}
