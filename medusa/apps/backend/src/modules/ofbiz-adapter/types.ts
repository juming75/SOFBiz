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

// ── BOM 可视化（OFBiz /carpai/mes/v1/bom/*） ──

export interface BomNode {
  productId: string
  productName?: string | null
  internalName?: string | null
  productTypeId?: string | null
  depth: number
  isProduction?: boolean
  cycle?: boolean
}

export interface BomEdge {
  fromProductId: string
  toProductId: string
  quantity?: number | null
  scrapFactor?: number | null
  sequenceNum?: number | null
  routingWorkEffortId?: string | null
}

export interface BomExplodeResult {
  productId: string
  productName?: string | null
  productAssocTypeId?: string
  maxDepth?: number
  truncated?: boolean
  nodes: BomNode[]
  edges: BomEdge[]
}

export interface BomWhereUsedResult {
  productId: string
  productName?: string | null
  productAssocTypeId?: string
  maxDepth?: number
  nodes: BomNode[]
  edges: BomEdge[]
}

export interface BomRoutingStep {
  sequenceNum?: number | null
  workEffortId: string
  workEffortName?: string | null
  statusId?: string | null
  workEffortTypeId?: string | null
}

export interface BomRoutingResult {
  routingWorkEffortId?: string | null
  routingName?: string | null
  workEffortTypeId?: string | null
  steps: BomRoutingStep[]
  reason?: string | null
}

// ── 工效分析（OFBiz /carpai/mes/v1/efficiency/*，订阅版 v1 内容） ──

export interface EfficiencyOperationView {
  opSeqId: number
  operationName?: string | null
  laborHours: number
  machineHours: number
  reportCount: number
  operatorCount: number
  stdMinutesPerPc?: number | null
  stdTotalHours?: number | null
  efficiencyPct?: number | null
}

export interface EfficiencyDailyPoint {
  day: string
  goodQty: number
  laborHours: number
  efficiencyPct?: number | null
}

export interface EfficiencyStationResult {
  workEffortId: string
  woId?: string | null
  productId?: string | null
  facilityId?: string | null
  goodQtyTotal: number
  laborHoursTotal: number
  machineHoursTotal: number
  operatorCount: number
  stdTotalHours?: number | null
  efficiencyPct?: number | null
  downtimeMinutes: number
  hasStdRoute: boolean
  operations: EfficiencyOperationView[]
  daily: EfficiencyDailyPoint[]
}

export interface EfficiencyPartyRow {
  partyId: string
  laborHours: number
  reportCount: number
  workOrderCount: number
}

export interface EfficiencyShiftRow {
  shiftId: string
  laborHours: number
  reportCount: number
  workOrderCount: number
}

export interface EfficiencyOverviewResult {
  laborHoursTotal: number
  machineHoursTotal: number
  reportCount: number
  workOrderCount: number
  downtimeMinutes: number
  filters?: Record<string, unknown>
  byParty: EfficiencyPartyRow[]
  byShift: EfficiencyShiftRow[]
}

// ── 排产（PS）基础排班：负荷 / 预警 / 排班表 / 分配保存 / 交期风险 / 工位班次维护 ──

export interface SchedulingWindow {
  dateFrom?: string | null
  dateTo?: string | null
  facilityId?: string | null
}

export interface SchedulingStationLoad {
  workstationId: string
  workstationCode: string
  workstationName?: string | null
  resourceType: "MACHINE" | "MANUAL" | "HYBRID"
  capacityHours: number
  loadHours: number
  utilizationPct: number
  status: "OK" | "OVERLOAD" | "UNDERSTAFF" | "NO_ASSIGN"
  assignedHeadcount?: number
  stdHeadcount?: number | null
}

export interface SchedulingLoadResult extends SchedulingWindow {
  stationCount: number
  overloadCount: number
  understaffCount: number
  stations: SchedulingStationLoad[]
}

export interface SchedulingWarningRow {
  type: "OVERLOAD" | "UNDERSTAFF" | "NO_ASSIGN"
  severity: "HIGH" | "MEDIUM" | "LOW"
  workstationId: string
  workstationCode: string
  message: string
  utilizationPct?: number
  assignedHeadcount?: number
  stdHeadcount?: number
}

export interface SchedulingWarningsResult {
  warningCount: number
  warnings: SchedulingWarningRow[]
}

export interface SchedulingBoardCell {
  assignId: string
  workstationId: string
  workstationCode: string
  shiftTemplateId: string
  assignDate?: string | null
  partyId?: string | null
  teamLabel?: string | null
  equipmentId?: string | null
  plannedHours: number
  statusId: string
}

export interface SchedulingBoardDay {
  day: string
  cells: SchedulingBoardCell[]
}

export interface SchedulingBoardResult extends SchedulingWindow {
  stations: Array<{
    workstationId: string
    workstationCode: string
    workstationName?: string | null
    resourceType: string
  }>
  shifts: Array<{
    shiftTemplateId: string
    shiftCode: string
    shiftName?: string | null
    hoursPerShift: number
  }>
  assignCount: number
  byDay: SchedulingBoardDay[]
}

export interface SchedulingAssignSaveRequest extends SchedulingWindow {
  workstationId: string
  shiftTemplateId?: string | null
  assignDate?: string | null
  partyId?: string | null
  teamLabel?: string | null
  equipmentId?: string | null
  plannedHours?: number
}

export interface SchedulingAssignSaveResult {
  assignId: string
  updated: boolean
  plannedHours?: number | null
}

export interface SchedulingRiskOrder {
  workEffortId: string
  woId?: string | null
  productId?: string | null
  mesStatus?: string | null
  dueDate?: string | null
  riskLevel: "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN"
  riskMessage?: string | null
}

export interface SchedulingRiskResult extends SchedulingWindow {
  orderCount: number
  highCount: number
  mediumCount: number
  lowCount: number
  unknownCount: number
  riskyStationCount: number
  orders: SchedulingRiskOrder[]
}

export interface SchedulingWorkstationSaveRequest {
  workstationId?: string | null
  workstationCode?: string | null
  workstationName?: string | null
  facilityId?: string | null
  resourceType?: string | null
  laborCountStd?: number | null
  machineCapacityHours?: number | null
  statusId?: string | null
  remarks?: string | null
}

export interface SchedulingWorkstationSaveResult {
  workstationId: string
  workstationCode: string
  resourceType: string
  statusId: string
  updated: boolean
}

export interface SchedulingShiftSaveRequest {
  shiftTemplateId?: string | null
  shiftCode?: string | null
  shiftName?: string | null
  startHhmm?: string | null
  endHhmm?: string | null
  hoursPerShift?: number | null
  statusId?: string | null
  remarks?: string | null
}

export interface SchedulingShiftSaveResult {
  shiftTemplateId: string
  shiftCode: string
  statusId: string
  updated: boolean
}

// ── APS 排程方案（OFBiz /carpai/mes/v1/scheduling/plans） ──

export interface SchedulePlanRow {
  schedulePlanId: string
  planCode: string
  facilityId?: string | null
  windowFrom?: string | null
  windowThru?: string | null
  slotCount: number
  workstationCount: number
  workOrderCount: number
  operationCount: number
  assignedOperationCount: number
  lateOperationCount: number
  hardScore: number
  softScore: number
  elapsedMs: number
  statusId: string
  promisedDate?: string | null
  promisedWrittenCount?: number | null
}

export interface SchedulePlanList {
  total: number
  plans: SchedulePlanRow[]
}

export interface SchedulePlanOpDetail {
  opDetailId: string
  workEffortId: string
  workOrderId: string
  opSeq: number
  operationName?: string | null
  workstationId?: string | null
  workstationCode?: string | null
  resourceType?: string | null
  slotIndex?: number | null
  dueSlotIndex?: number | null
  lateSlots?: number | null
  laborHours?: number | null
  machineHours?: number | null
  plannedStartAt?: string | null
  plannedEndAt?: string | null
}

export interface SchedulePlanDetail {
  plan: SchedulePlanRow
  details: SchedulePlanOpDetail[]
}

export interface SchedulePlanTransitionResult {
  schedulePlanId: string
  planCode?: string | null
  statusId: string
  promisedWrittenCount?: number
  promisedSkipped?: string[]
  message: string
}

// ── 高级报表 v1（OFBiz /carpai/mes/v1/reports/{efficiency,quality,cost} 三张固定模板） ──

export interface ReportEfficiencyRow {
  workEffortId: string
  woId?: string | null
  productId?: string | null
  facilityId?: string | null
  mesStatus?: string | null
  goodQty: number
  scrapQty?: number | null
  laborHours: number
  stdHours?: number | null
  efficiencyPct?: number | null
  lastReportTs?: string | null
}

export interface ReportEfficiencyResult {
  template: string
  rows: ReportEfficiencyRow[]
  total: number
  summary: {
    laborHoursTotal: number
    goodQtyTotal: number
    unitLaborHoursHint?: number | null
  }
  filters?: Record<string, unknown>
}

export interface ReportDefectParetoRow {
  defectCode: string
  count: number
  cumulativePct?: number | null
}

export interface ReportQualityResult {
  template: string
  total: number
  passCount: number
  failCount: number
  reworkCount: number
  firstPassYieldPct?: number | null
  defectPareto: ReportDefectParetoRow[]
  byInspectionType: Record<string, number>
  filters?: Record<string, unknown>
}

export interface ReportCostRow {
  productId: string
  quantity: number
}

export interface ReportCostResult {
  template: string
  consumptionCount: number
  totalQuantity: number
  rows: ReportCostRow[]
  filters?: Record<string, unknown>
}

// ── QC SPC 控制图（OFBiz /carpai/qc/v1/analysis/control-chart） ──

export type QcChartType = 'XBAR_R' | 'XBAR_S' | 'I_MR' | 'P' | 'C' | 'U'

export interface QcControlChartQuery {
  chartType?: QcChartType | string
  inspectionType?: string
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

// ──────────────────────────────────────────────────────────────────────
// QC 方案库 / 检验单 / 处置单（管理端写操作；字段对齐 CarpaiQcSupport.*View）
// ──────────────────────────────────────────────────────────────────────

export interface QcPlanView {
  planId: string | number
  planName: string
  planVersion: number
  inspectionType: string
  productId?: string | null
  facilityId?: string | null
  samplingType: string
  sampleQty?: number | null
  aqlCode?: string | null
  statusId: string
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface QcPlanItemView {
  planItemId: string | number
  planId: string | number
  seqId: string
  itemName: string
  itemType?: string | null
  standardDesc?: string | null
  targetValue?: number | null
  upperTolerance?: number | null
  lowerTolerance?: number | null
  unit?: string | null
  criticalFlag?: string | null
  requiredFlag?: string | null
}

export interface QcPlanItemInput {
  seqId?: string
  itemName: string
  itemType?: string
  standardDesc?: string
  targetValue?: number | string
  upperTolerance?: number | string
  lowerTolerance?: number | string
  unit?: string
  criticalFlag?: string
  requiredFlag?: string
}

export interface QcPlanSaveRequest {
  planId?: string | number
  inspectionType: string
  planName: string
  samplingType?: string
  sampleQty?: number | string
  planVersion?: number | string
  productId?: string
  facilityId?: string
  aqlCode?: string
  remarks?: string
  items?: QcPlanItemInput[]
  [key: string]: unknown
}

export interface QcPlanList {
  items: QcPlanView[]
  count: number
}

export interface QcPlanSaveResult {
  plan: QcPlanView
  items: QcPlanItemView[]
  created?: boolean
}

export interface QcPlanDetail {
  plan: QcPlanView
  items: QcPlanItemView[]
}

export interface QcOrderView {
  inspectionId: string | number
  inspectionNo: string
  inspectionType: string
  sourceType?: string | null
  sourceRefId?: string | null
  workEffortId?: string | null
  opSeqId?: number | null
  productId: string
  lotId?: string | null
  snId?: string | null
  planId?: string | number | null
  planVersion?: number | null
  planRevisionId?: string | null
  sourceQty?: number | null
  sampleQty?: number | null
  inspectedQty?: number | null
  passQty?: number | null
  failQty?: number | null
  statusId: string
  inspectorPartyId?: string | null
  facilityId?: string | null
  dispositionId?: string | number | null
  plannedDate?: string | null
  actualStartTs?: string | null
  actualEndTs?: string | null
  remarks?: string | null
  createdDate?: string | null
}

export interface QcOrderList {
  items: QcOrderView[]
  count: number
}

export interface QcOrderRecordView {
  qcRecordId: string | number
  inspectionId: string | number
  seqId: string
  planItemId?: string | number | null
  itemName: string
  itemType?: string | null
  standardDesc?: string | null
  targetValue?: number | null
  upperTolerance?: number | null
  lowerTolerance?: number | null
  measuredValue?: number | null
  unit?: string | null
  verdict: string
  defectCode?: string | null
  defectQty?: number | null
  remark?: string | null
  sourceFlag?: string | null
  recordedBy?: string | null
  recordedTs?: string | null
}

export interface QcOrderDetail {
  order: QcOrderView
  records: QcOrderRecordView[]
  dispositions: QcDispositionView[]
  plan?: QcPlanView | null
}

export interface QcOrderCreateRequest {
  inspectionType: string
  sourceType?: string
  productId: string
  sourceQty: number | string
  workEffortId?: string
  opSeqId?: number | string
  inspectorPartyId?: string
  facilityId?: string
  plannedDate?: string
  planId?: string | number
  planRevisionId?: string
  sampleQty?: number | string
  lotId?: string
  snId?: string
  sourceRefId?: string
  remarks?: string
  [key: string]: unknown
}

export interface QcOrderCreateResult {
  order: QcOrderView
  plan?: QcPlanView | null
}

export interface QcOrderRecordInput {
  seqId?: string
  planItemId?: string | number
  itemName: string
  itemType?: string
  standardDesc?: string
  targetValue?: number | string
  upperTolerance?: number | string
  lowerTolerance?: number | string
  unit?: string
  measuredValue?: number | string
  verdict: string
  defectCode?: string
  defectQty?: number | string
  remark?: string
}

export interface QcOrderSubmitRequest {
  records: QcOrderRecordInput[]
  completed?: boolean | string
  remarks?: string
  [key: string]: unknown
}

export interface QcOrderSubmitResult {
  inspectionId: string | number
  inspectionNo: string
  statusId: string
  finalized: boolean
  inspectedQty: number
  passQty: number
  failQty: number
  sampleQty?: number | null
  touchedSeqs?: string[]
}

export interface QcOrderActionResult {
  order: QcOrderView
}

export interface QcOrderCancelRequest {
  remarks?: string
}

export interface QcDispositionView {
  dispositionId: string | number
  dispositionNo: string
  inspectionId: string | number
  failQty?: number | null
  dispositionType: string
  qtyConceded?: number | null
  qtyToRework?: number | null
  qtyToReturn?: number | null
  qtyScrapped?: number | null
  reason?: string | null
  statusId: string
  proposedBy?: string | null
  proposedTs?: string | null
  decidedBy?: string | null
  decidedTs?: string | null
  executedTs?: string | null
  reworkWorkEffortId?: string | null
  remarks?: string | null
  createdDate?: string | null
}

export interface QcDispositionList {
  items: QcDispositionView[]
  count: number
}

export interface QcDispositionCreateRequest {
  dispositionType: string
  qtyConceded?: number | string
  qtyToRework?: number | string
  qtyToReturn?: number | string
  qtyScrapped?: number | string
  reason?: string
  remarks?: string
  [key: string]: unknown
}

export interface QcDispositionCreateResult {
  disposition: QcDispositionView
}

export interface QcDispositionDecideRequest {
  decision: "APPROVED" | "REJECTED" | string
  remarks?: string
  [key: string]: unknown
}

export interface QcDispositionExecuteRequest {
  reworkWorkEffortId?: string
  [key: string]: unknown
}

export interface QcDispositionResult {
  disposition: QcDispositionView
  orderStatusId?: string
}

// ── 统计 4 图（check-sheet / pareto / stratefy / histogram） ──

export interface QcStatsQuery {
  inspectionType?: string
  facilityId?: string
  dateFrom?: string
  dateTo?: string
  [key: string]: unknown
}

export interface QcCheckSheetTotals {
  orders: number
  inspectedQty: number
  failQty: number
}

export interface QcCheckSheetResult {
  filters: Record<string, unknown>
  totals: QcCheckSheetTotals
  statusCounts: Record<string, number>
  rows: QcOrderView[]
}

export interface QcStratifyQuery extends QcStatsQuery {
  strateby?: string
  strataBy?: string
}

export interface QcParetoItem {
  key: string
  count: number
  percent: number
  cumulativePercent: number
  vitalFew: boolean
}

export interface QcParetoResult {
  strataBy: string
  totalDefects: number
  items: QcParetoItem[]
}

export interface QcParetoQuery extends QcStatsQuery {
  strataBy?: string
  topN?: number | string
}

export interface QcStratifRow {
  stratum: string
  failRecords: number
  inspectedQty?: number | null
  failQty?: number | null
  defectRate?: number | null
}

export interface QcStratifResult {
  strataBy: string
  rows: QcStratifRow[]
}

export interface QcHistogramBin {
  binIndex: number
  from: number
  to: number
  count: number
}

export interface QcHistogramQuery extends QcStatsQuery {
  itemName?: string
}

export interface QcHistogramResult {
  n: number
  itemName?: string | null
  mean?: number | null
  stdDev?: number | null
  min?: number | null
  max?: number | null
  bins: QcHistogramBin[]
}

// ──────────────────────────────────────────────────────────────────────
// IE 生产工程看板（OFBiz /carpai/ie/v1/*，IE-COST-1/2；字段对齐 CarpaiIec2Services.*View）
// ──────────────────────────────────────────────────────────────────────

// 产线拓扑 / 节拍（/ie/v1/lines）

export interface IeLineOperationView {
  lineOpId?: string | null
  lineId?: string | null
  opSeqId?: number | null
  operationName?: string | null
  cycleTimeStd?: number | null
  laborCount?: number | null
  workstationFacilityId?: string | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IeLineView {
  lineId: string
  lineName?: string | null
  facilityId?: string | null
  taktMinutesPerPiece?: number | null
  availableMinutesPerDay?: number | null
  dailyDemand?: number | null
  taktComputed?: boolean
  statusId?: string | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
  operations?: IeLineOperationView[]
}

export interface IeLineListQuery {
  lineId?: string
  facilityId?: string
  statusId?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IeLineList {
  items: IeLineView[]
  count: number
  pageSize: number
  pageIndex: number
}

export interface IeLineDetail {
  line: IeLineView
}

export interface IeLineSaveRequest {
  lineId?: string
  lineName?: string
  facilityId?: string
  taktMinutesPerPiece?: number | string
  availableMinutesPerDay?: number | string
  dailyDemand?: number | string
  statusId?: string
  remarks?: string
}

export interface IeLineSaveResult {
  line: IeLineView
  taktComputed?: boolean
}

// 线平衡（/ie/v1/lines/{lineId}/balance）

export interface IeLineBalanceOp {
  opSeqId?: number | null
  operationName?: string | null
  cycleTimeStd?: number | null
  ratioPct?: number | null
}

export interface IeLineBalanceData {
  lineId: string
  opCount: number
  ctComplete: boolean
  sumCycleTime: number
  maxCycleTime: number
  balancePct: number
  bottleneckOpSeqId?: number | null
  taktMinutesPerPiece?: number | null
  bottleneckExceedsTakt: boolean
  operations: IeLineBalanceOp[]
}

// OEE 三因子（/ie/v1/facilities/{facilityId}/oee）

export interface IeOeeQuery {
  windowFrom?: string
  windowThru?: string
  lineId?: string
  [key: string]: string | number | undefined
}

export interface IeOeeData {
  facilityId: string
  windowFrom?: string | null
  windowThru?: string | null
  availableMinutes: number
  downtimeMinutes: number
  runMinutes: number
  goodQty: number
  scrapQty: number
  reworkQty: number
  availabilityPct: number
  performancePct: number
  performanceComputed: boolean
  qualityPct: number
  oeePct: number
  calendarConfigured?: boolean
}

// 产品级人效（/ie/v1/products/{productId}/labor-efficiency）

export interface IeLaborEfficiencyQuery {
  windowFrom?: string
  windowThru?: string
  [key: string]: string | number | undefined
}

export interface IeLaborEfficiencyData {
  productId: string
  windowFrom?: string | null
  windowThru?: string | null
  producedQty?: number | null
  actualHours: number
  stdHours: number
  standardMinutesPerPiece?: number | null
  efficiencyPct: number
  ratePerHour?: number | null
  laborCost?: number | null
}

// 标准成本差异（/ie/v1/cost-variances）

export interface IeCostVarianceQuery {
  productId?: string
  workEffortId?: string
  varianceType?: string
  windowFrom?: string
  windowThru?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IeCostVarianceItemView {
  varianceId: string
  productId?: string | null
  workEffortId?: string | null
  varianceType?: string | null
  stdAmount?: number | null
  actualAmount?: number | null
  stdHours?: number | null
  actualHours?: number | null
  rateStd?: number | null
  rateActual?: number | null
  amount?: number | null
  asOfDate?: string | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IeCostVarianceList {
  items: IeCostVarianceItemView[]
  count: number
  pageSize: number
  pageIndex: number
  totalAmount: number
}

// 防错检查点（/ie/v1/poka-yokes）

export interface IePokaYokeQuery {
  lineId?: string
  statusId?: string
  checkType?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IePokaYokeView {
  checkpointId: string
  lineId?: string | null
  opSeqId?: number | null
  checkType?: string | null
  checkItemName?: string | null
  failureAction?: string | null
  statusId?: string | null
  lastCheckResult?: string | null
  lastCheckedDate?: string | null
  failCount?: number | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IePokaYokeList {
  items: IePokaYokeView[]
  count: number
  pageSize: number
  pageIndex: number
}

// TPM 点检（/ie/v1/inspections）

export interface IeInspectionQuery {
  facilityId?: string
  assetId?: string
  periodType?: string
  dueWithinDays?: number
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IeInspectionView {
  inspectionId: string
  assetId?: string | null
  facilityId?: string | null
  periodType?: string | null
  checkItemName?: string | null
  lastInspectionDate?: string | null
  nextInspectionDate?: string | null
  result?: string | null
  operatorUserLogin?: string | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IeInspectionList {
  items: IeInspectionView[]
  count: number
  pageSize: number
  pageIndex: number
}

// 停机台账 / 利用率（IE-COST-1：/ie/v1/downtime、/ie/v1/facilities/{facilityId}/utilization）

export interface IeDowntimeQuery {
  facilityId?: string
  downtimeReasonTypeId?: string
  windowFrom?: string
  windowThru?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IeDowntimeItemView {
  downtimeId: string
  facilityId?: string | null
  downtimeReasonTypeId?: string | null
  workEffortId?: string | null
  fromDate?: string | null
  thruDate?: string | null
  quantity?: number | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IeDowntimeList {
  items: IeDowntimeItemView[]
  count: number
  total: number
  pageIndex: number
  pageSize: number
  totalMinutes?: number | null
}

export interface IeUtilizationData {
  facilityId: string
  windowFrom?: string | null
  windowThru?: string | null
  availableMinutes: number
  downtimeMinutes: number
  utilizationPct: number
  downtimeCount: number
  calendarConfigured?: boolean
}

// 人机工效风险评估（IE-COST-4：/ie/v1/ergo-assessments[/{assessmentId}]）

export interface IeErgoAssessmentQuery {
  facilityId?: string
  lineId?: string
  workerUserLogin?: string
  method?: string
  riskLevel?: string
  statusId?: string
  windowFrom?: string
  windowThru?: string
  pageIndex?: number
  pageSize?: number
  [key: string]: string | number | undefined
}

export interface IeErgoAssessmentView {
  assessmentId: string
  facilityId: string
  lineId?: string | null
  opSeqId?: number | null
  workerUserLogin?: string | null
  method: string
  score: number
  riskLevel: string
  bodyRegions?: string | null
  statusId: string
  correctiveAction?: string | null
  assessmentDate?: string | null
  remarks?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
}

export interface IeErgoAssessmentList {
  items: IeErgoAssessmentView[]
  count: number
  pageSize: number
  pageIndex: number
  total: number
  openCount: number
  riskSummary: Record<string, { count: number; pct: number }>
}
