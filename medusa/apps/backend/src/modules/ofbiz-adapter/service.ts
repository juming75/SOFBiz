import { MedusaService } from "@medusajs/framework/utils"
import { OfbizClient } from "./client"
import OfbizOrderStatusEvent from "./models/ofbiz-order-status-event"
import type {
  ErpChannelAllocationCreateRequest,
  ErpChannelAllocationDocument,
  ErpChannelAllocationList,
  ErpChannelAllocationReleaseRequest,
  ErpChannelInventoryResponse,
  ErpChannelReconcileResponse,
  ErpUnifiedAccountsResponse,
  ErpInventoryAvailability,
  ErpInventoryTransferRequest,
  ErpInventoryTransferResult,
  ErpFacilityMapping,
  ErpFacilityMappingList,
  ErpFacilityMappingListQuery,
  ErpFacilityMappingResolveRequest,
  ErpFacilityMappingResolveResult,
  ErpFacilityMappingStatusRequest,
  ErpFacilityMappingUpsertRequest,
  ErpOrderCreateRequest,
  ErpOrderCreateResponse,
  ErpPriceException,
  ErpPriceExceptionRequest,
  ErpPriceGuardRequest,
  ErpPriceGuardResult,
  ErpPriceQuote,
  ErpProduct,
  ErpProductCost,
  ErpCostSnapshot,
  ErpCostSnapshotListQuery,
  ErpPurchaseCostBackfillRetryRequest,
  ErpReturnReceiptRequest,
  ErpReturnReceiptResult,
  ErpSalesDeductionDocument,
  ErpSalesDeductionReversalCreateRequest,
  ErpSalesDeductionReversalDocument,
  ErpSalesDeductionReversalList,
  ErpSalesDeductionReversalListQuery,
  BomExplodeResult,
  BomRoutingResult,
  BomWhereUsedResult,
  EfficiencyStationResult,
  EfficiencyOverviewResult,
  ReportEfficiencyResult,
  ReportQualityResult,
  ReportCostResult,
  SchedulingWindow,
  SchedulingLoadResult,
  SchedulingWarningsResult,
  SchedulingBoardResult,
  SchedulingRiskResult,
  SchedulingAssignSaveRequest,
  SchedulingAssignSaveResult,
  SchedulingWorkstationSaveRequest,
  SchedulingWorkstationSaveResult,
  SchedulingShiftSaveRequest,
  SchedulingShiftSaveResult,
  SchedulePlanList,
  SchedulePlanDetail,
  SchedulePlanTransitionResult,
  OrgCreatePartyRequest,
  OrgCreateUserLoginRequest,
  OrgPartyDetail,
  OrgPartyList,
  OrgPartyListQuery,
  OrgRoleTypeList,
  OrgUpdatePartyRequest,
  OrgUserLoginView,
  MesDashboardData,
  MesDashboardQuery,
  MesReportQuery,
  MesReportsData,
  MesSpcData,
  MesSpcQuery,
  QcAqlLookupResult,
  QcCapabilityData,
  QcCapabilityQuery,
  QcControlChartData,
  QcControlChartQuery,
  QcDashboardData,
  QcDashboardQuery,
  QcLotJudgeRequest,
  QcLotJudgeResult,
  QcLotJudgesQuery,
  QcLotJudgesResult,
  QcDispositionCreateRequest,
  QcDispositionCreateResult,
  QcDispositionDecideRequest,
  QcDispositionExecuteRequest,
  QcDispositionList,
  QcDispositionResult,
  QcOrderActionResult,
  QcOrderCreateRequest,
  QcOrderCreateResult,
  QcOrderDetail,
  QcOrderList,
  QcOrderSubmitRequest,
  QcOrderSubmitResult,
  QcPlanDetail,
  QcPlanList,
  QcPlanSaveRequest,
  QcPlanSaveResult,
  QcPlanView,
  QcCheckSheetResult,
  QcHistogramQuery,
  QcHistogramResult,
  QcParetoQuery,
  QcParetoResult,
  QcStatsQuery,
  QcStratifyQuery,
  QcStratifResult,
  QcPlanRevisionDetail,
  QcPlanRevisionList,
  QcPlanRevisionPublishResult,
  IeLineList,
  IeLineListQuery,
  IeLineSaveRequest,
  IeLineSaveResult,
  IeLineDetail,
  IeLineBalanceData,
  IeOeeData,
  IeOeeQuery,
  IeLaborEfficiencyData,
  IeLaborEfficiencyQuery,
  IeCostVarianceList,
  IeCostVarianceQuery,
  IePokaYokeList,
  IePokaYokeQuery,
  IeInspectionList,
  IeInspectionQuery,
  IeDowntimeList,
  IeDowntimeQuery,
  IeUtilizationData,
  IeErgoAssessmentList,
  IeErgoAssessmentQuery,
} from "./types"
import type {
  CostRateListResult,
  FxRateListResult,
  MarginComputeResult,
  MarginGapsResult,
  MarginSummaryData,
  MarginWaterfallResult,
} from "./seller-profit-types"
import type {
  StockingAdviceComputeResult,
  StockingAdviceQueryResult,
  StockingConfirmResult,
  StockingConfirmationListResult,
  StockingInboundCreateResult,
  StockingInboundListResult,
  StockingParamCreateResult,
  StockingParamListResult,
  StockingRuleActivateResult,
  StockingRuleCreateResult,
  StockingRuleListResult,
  StockingWarehouseCreateResult,
  StockingWarehouseListResult,
} from "./seller-stocking-types"
import type {
  ComplianceEvidenceCreateResult,
  ComplianceEvidenceListResult,
  ComplianceGateCheckListResult,
  ComplianceGateCheckResult,
  ComplianceLookupResult,
  ComplianceRuleCreateResult,
  ComplianceRuleDetailResult,
  ComplianceRuleListResult,
  ComplianceRuleTransitionResult,
} from "./seller-compliance-types"
import type {
  LiveCheckoutValidateRequest,
  LiveCheckoutValidateResult,
  LiveCouponGrantDto,
  LiveCueDto,
  LiveMessageDto,
  LiveOrderAttributionRequest,
  LiveOrderAttributionResult,
  LiveOverviewAnalytics,
  LiveProductDto,
  LiveReconcileResult,
  LiveRobotConfigDto,
  LiveRoomDto,
  LiveSessionAnalytics,
  LiveSessionDto,
  LiveStockPolicy,
  LiveStockPolicyUpsertRequest,
} from "./live-types"

/**
 * OFBiz adapter: exposes the commerce contract to other Medusa modules.
 */
class OfbizAdapterModuleService extends MedusaService({
  OfbizOrderStatusEvent,
}) {
  private readonly client = new OfbizClient()

  getProduct(productId: string): Promise<ErpProduct> {
    return this.client.getProduct(productId)
  }

  bindMedusaIdentity(payload: {
    userLoginId: string
    medusaUserId: string
  }): Promise<{
    identityId: string
    userLoginId: string
    partyId?: string
    roleTypeId: string
    medusaUserId: string
  }> {
    return this.client.bindMedusaIdentity(payload)
  }

  getOrderInventoryDeduction(orderId: string): Promise<ErpSalesDeductionDocument> {
    return this.client.getOrderInventoryDeduction(orderId)
  }

  deductOrderInventory(orderId: string): Promise<ErpSalesDeductionDocument> {
    return this.client.deductOrderInventory(orderId)
  }

  listSalesDeductionReversals(
    query?: ErpSalesDeductionReversalListQuery
  ): Promise<ErpSalesDeductionReversalList> {
    return this.client.listSalesDeductionReversals(query)
  }

  createSalesDeductionReversal(
    payload: ErpSalesDeductionReversalCreateRequest
  ): Promise<ErpSalesDeductionReversalDocument> {
    return this.client.createSalesDeductionReversal(payload)
  }

  getSalesDeductionReversal(reversalId: string): Promise<ErpSalesDeductionReversalDocument> {
    return this.client.getSalesDeductionReversal(reversalId)
  }

  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]> {
    return this.client.getInventory(productId, facilityId)
  }

  transferInventory(payload: ErpInventoryTransferRequest): Promise<ErpInventoryTransferResult> {
    return this.client.transferInventory(payload)
  }

  listFacilityMappings(query?: ErpFacilityMappingListQuery): Promise<ErpFacilityMappingList> {
    return this.client.listFacilityMappings(query)
  }

  upsertFacilityMapping(payload: ErpFacilityMappingUpsertRequest): Promise<ErpFacilityMapping> {
    return this.client.upsertFacilityMapping(payload)
  }

  resolveFacilityMapping(
    payload: ErpFacilityMappingResolveRequest
  ): Promise<ErpFacilityMappingResolveResult> {
    return this.client.resolveFacilityMapping(payload)
  }

  // ── 组织/人员管理（Party 模型代理） ──

  listOrgParties(query?: OrgPartyListQuery): Promise<OrgPartyList> {
    return this.client.listOrgParties(query)
  }

  getOrgParty(partyId: string): Promise<OrgPartyDetail> {
    return this.client.getOrgParty(partyId)
  }

  createOrgParty(payload: OrgCreatePartyRequest): Promise<OrgPartyDetail> {
    return this.client.createOrgParty(payload)
  }

  updateOrgParty(partyId: string, payload: OrgUpdatePartyRequest): Promise<OrgPartyDetail> {
    return this.client.updateOrgParty(partyId, payload)
  }

  setOrgPartyStatus(partyId: string, statusId: string): Promise<OrgPartyDetail> {
    return this.client.setOrgPartyStatus(partyId, statusId)
  }

  assignOrgRole(partyId: string, roleTypeId: string): Promise<Record<string, unknown>> {
    return this.client.assignOrgRole(partyId, roleTypeId)
  }

  revokeOrgRole(partyId: string, roleTypeId: string): Promise<OrgPartyDetail> {
    return this.client.revokeOrgRole(partyId, roleTypeId)
  }

  createOrgUserLogin(partyId: string, payload: OrgCreateUserLoginRequest): Promise<OrgUserLoginView> {
    return this.client.createOrgUserLogin(partyId, payload)
  }

  enableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView> {
    return this.client.enableOrgUserLogin(userLoginId)
  }

  disableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView> {
    return this.client.disableOrgUserLogin(userLoginId)
  }

  listOrgRoles(query?: { keyword?: string; limit?: string | number }): Promise<OrgRoleTypeList> {
    return this.client.listOrgRoles(query)
  }

  // ── MES/QC 车间看板（管理端只读代理） ──

  getMesDashboard(query?: MesDashboardQuery): Promise<MesDashboardData> {
    return this.client.getMesDashboard(query ?? {})
  }

  getQcDashboard(query?: QcDashboardQuery): Promise<QcDashboardData> {
    return this.client.getQcDashboard(query ?? {})
  }

  getMesReports(query?: MesReportQuery): Promise<MesReportsData> {
    return this.client.getMesReports(query ?? {})
  }

  getMesSpc(query?: MesSpcQuery): Promise<MesSpcData> {
    return this.client.getMesSpc(query ?? {})
  }

  getQcPlanRevisions(planId: string): Promise<QcPlanRevisionList> {
    return this.client.getQcPlanRevisions(planId)
  }

  publishQcPlanRevision(
    planId: string,
    payload: { changeRemarks?: string } = {}
  ): Promise<QcPlanRevisionPublishResult> {
    return this.client.publishQcPlanRevision(planId, payload)
  }

  getQcPlanRevision(revisionId: string): Promise<QcPlanRevisionDetail> {
    return this.client.getQcPlanRevision(revisionId)
  }

  lookupQcAql(query: {
    lotSize: number | string
    aql: string
    severity?: string
  }): Promise<QcAqlLookupResult> {
    return this.client.lookupQcAql(query)
  }

  getBomExplode(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomExplodeResult> {
    return this.client.getBomExplode(query)
  }

  getBomWhereUsed(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomWhereUsedResult> {
    return this.client.getBomWhereUsed(query)
  }

  getBomRouting(query: {
    routingWorkEffortId?: string
    productId?: string
  }): Promise<BomRoutingResult> {
    return this.client.getBomRouting(query)
  }

  getEfficiencyStation(query: {
    workEffortId: string
  }): Promise<EfficiencyStationResult> {
    return this.client.getEfficiencyStation(query)
  }

  getEfficiencyOverview(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<EfficiencyOverviewResult> {
    return this.client.getEfficiencyOverview(query)
  }

  getReportEfficiency(
    query: {
      dateFrom?: string
      dateTo?: string
      facilityId?: string
      limit?: number
    } = {}
  ): Promise<ReportEfficiencyResult> {
    return this.client.getReportEfficiency(query)
  }

  getReportQuality(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<ReportQualityResult> {
    return this.client.getReportQuality(query)
  }

  getReportCost(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
  ): Promise<ReportCostResult> {
    return this.client.getReportCost(query)
  }

  getSchedulingLoad(query: SchedulingWindow = {}): Promise<SchedulingLoadResult> {
    return this.client.getSchedulingLoad(query)
  }

  getSchedulingWarnings(query: SchedulingWindow = {}): Promise<SchedulingWarningsResult> {
    return this.client.getSchedulingWarnings(query)
  }

  getSchedulingBoard(query: SchedulingWindow = {}): Promise<SchedulingBoardResult> {
    return this.client.getSchedulingBoard(query)
  }

  getSchedulingRisk(query: SchedulingWindow = {}): Promise<SchedulingRiskResult> {
    return this.client.getSchedulingRisk(query)
  }

  saveSchedulingAssign(payload: SchedulingAssignSaveRequest): Promise<SchedulingAssignSaveResult> {
    return this.client.saveSchedulingAssign(payload)
  }

  saveSchedulingWorkstation(
    payload: SchedulingWorkstationSaveRequest
  ): Promise<SchedulingWorkstationSaveResult> {
    return this.client.saveSchedulingWorkstation(payload)
  }

  saveSchedulingShift(
    payload: SchedulingShiftSaveRequest
  ): Promise<SchedulingShiftSaveResult> {
    return this.client.saveSchedulingShift(payload)
  }

  listSchedulePlans(
    query: { facilityId?: string; statusId?: string } = {}
  ): Promise<SchedulePlanList> {
    return this.client.listSchedulePlans(query)
  }

  getSchedulePlanDetail(schedulePlanId: string): Promise<SchedulePlanDetail> {
    return this.client.getSchedulePlanDetail(schedulePlanId)
  }

  transitionSchedulePlan(
    schedulePlanId: string,
    targetStatus: string
  ): Promise<SchedulePlanTransitionResult> {
    return this.client.transitionSchedulePlan(schedulePlanId, targetStatus)
  }

  getQcControlChart(query?: QcControlChartQuery): Promise<QcControlChartData> {
    return this.client.getQcControlChart(query ?? {})
  }

  getQcCapability(query?: QcCapabilityQuery): Promise<QcCapabilityData> {
    return this.client.getQcCapability(query ?? {})
  }

  jugeQcLot(payload: QcLotJudgeRequest): Promise<QcLotJudgeResult> {
    return this.client.jugeQcLot(payload)
  }

  listQcLotJudgements(query: QcLotJudgesQuery): Promise<QcLotJudgesResult> {
    return this.client.listQcLotJudgements(query)
  }

  listQcPlans(query: Record<string, unknown> = {}): Promise<QcPlanList> {
    return this.client.listQcPlans(query)
  }

  saveQcPlan(payload: QcPlanSaveRequest): Promise<QcPlanSaveResult> {
    return this.client.saveQcPlan(payload)
  }

  getQcPlan(planId: string | number): Promise<QcPlanDetail> {
    return this.client.getQcPlan(planId)
  }

  activateQcPlan(planId: string | number): Promise<{ plan: QcPlanView }> {
    return this.client.activateQcPlan(planId)
  }

  disableQcPlan(planId: string | number): Promise<{ plan: QcPlanView }> {
    return this.client.disableQcPlan(planId)
  }

  listQcOrders(query: Record<string, unknown> = {}): Promise<QcOrderList> {
    return this.client.listQcOrders(query)
  }

  createQcOrder(payload: QcOrderCreateRequest): Promise<QcOrderCreateResult> {
    return this.client.createQcOrder(payload)
  }

  getQcOrder(inspectionId: string | number): Promise<QcOrderDetail> {
    return this.client.getQcOrder(inspectionId)
  }

  startQcOrder(inspectionId: string | number): Promise<QcOrderActionResult> {
    return this.client.startQcOrder(inspectionId)
  }

  submitQcOrderResult(
    inspectionId: string | number,
    payload: QcOrderSubmitRequest
  ): Promise<QcOrderSubmitResult> {
    return this.client.submitQcOrderResult(inspectionId, payload)
  }

  cancelQcOrder(
    inspectionId: string | number,
    remarks?: string
  ): Promise<QcOrderActionResult> {
    return this.client.cancelQcOrder(inspectionId, remarks)
  }

  listQcDispositions(query: Record<string, unknown> = {}): Promise<QcDispositionList> {
    return this.client.listQcDispositions(query)
  }

  createQcDisposition(
    inspectionId: string | number,
    payload: QcDispositionCreateRequest
  ): Promise<QcDispositionCreateResult> {
    return this.client.createQcDisposition(inspectionId, payload)
  }

  decideQcDisposition(
    dispositionId: string | number,
    payload: QcDispositionDecideRequest
  ): Promise<QcDispositionResult> {
    return this.client.decideQcDisposition(dispositionId, payload)
  }

  executeQcDisposition(
    dispositionId: string | number,
    payload: QcDispositionExecuteRequest = {}
  ): Promise<QcDispositionResult> {
    return this.client.executeQcDisposition(dispositionId, payload)
  }

  getQcCheckSheet(query: QcStatsQuery = {}): Promise<QcCheckSheetResult> {
    return this.client.getQcCheckSheet(query)
  }

  getQcPareto(query: QcParetoQuery = {}): Promise<QcParetoResult> {
    return this.client.getQcPareto(query)
  }

  getQcStratify(query: QcStratifyQuery = {}): Promise<QcStratifResult> {
    return this.client.getQcStratify(query)
  }

  getQcHistogram(query: QcHistogramQuery = {}): Promise<QcHistogramResult> {
    return this.client.getQcHistogram(query)
  }

  setFacilityMappingStatus(
    mappingId: string,
    payload: ErpFacilityMappingStatusRequest
  ): Promise<ErpFacilityMapping> {
    return this.client.setFacilityMappingStatus(mappingId, payload)
  }

  getPrice(productId: string, params: { partyId?: string; quantity?: number } = {}): Promise<ErpPriceQuote> {
    return this.client.getPrice(productId, params)
  }

  getChannelInventory(
    channelCode: string,
    productId: string,
    params: { facilityId?: string; buffer?: number; inventoryMode?: string } = {}
  ): Promise<ErpChannelInventoryResponse> {
    return this.client.getChannelInventory(channelCode, productId, params)
  }

  listChannelAllocations(
    channelCode: string,
    params: { productId?: string; facilityId?: string; statusId?: string; limit?: number } = {}
  ): Promise<ErpChannelAllocationList> {
    return this.client.listChannelAllocations(channelCode, params)
  }

  createChannelAllocation(
    channelCode: string,
    payload: ErpChannelAllocationCreateRequest
  ): Promise<ErpChannelAllocationDocument> {
    return this.client.createChannelAllocation(channelCode, payload)
  }

  releaseChannelAllocation(
    channelCode: string,
    allocationId: string,
    payload: ErpChannelAllocationReleaseRequest
  ): Promise<ErpChannelAllocationDocument> {
    return this.client.releaseChannelAllocation(channelCode, allocationId, payload)
  }

  listUnifiedAccounts(): Promise<ErpUnifiedAccountsResponse> {
    return this.client.listUnifiedAccounts()
  }

  reconcileChannel(
    channelCode: string,
    params: { productId?: string } = {}
  ): Promise<ErpChannelReconcileResponse> {
    return this.client.reconcileChannel(channelCode, params)
  }

  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse> {
    return this.client.createOrder(payload)
  }

  createAfterSale(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.createAfterSale(payload)
  }

  getAfterSale(channelAfterSaleId: string): Promise<Record<string, unknown>> {
    return this.client.getAfterSale(channelAfterSaleId)
  }

  updateAfterSaleStatus(
    channelAfterSaleId: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.client.updateAfterSaleStatus(channelAfterSaleId, payload)
  }

  receiveReturn(channelAfterSaleId: string, payload: ErpReturnReceiptRequest): Promise<ErpReturnReceiptResult> {
    return this.client.receiveReturn(channelAfterSaleId, payload)
  }

  getProductCost(productId: string, currencyUomId?: string): Promise<ErpProductCost> {
    return this.client.getProductCost(productId, currencyUomId)
  }

  listCostSnapshots(
    productIdOrQuery?: string | ErpCostSnapshotListQuery,
    params?: Omit<ErpCostSnapshotListQuery, "productId">
  ): Promise<ErpCostSnapshot[]> {
    return this.client.listCostSnapshots(productIdOrQuery, params)
  }

  retryPurchaseCostBackfill(
    backfillId: string,
    payload?: ErpPurchaseCostBackfillRetryRequest
  ): Promise<Record<string, unknown>> {
    return this.client.retryPurchaseCostBackfill(backfillId, payload)
  }

  retryPurchaseReceiptCostBackfill(
    receiptId: string,
    payload?: ErpPurchaseCostBackfillRetryRequest
  ): Promise<Record<string, unknown>> {
    return this.client.retryPurchaseReceiptCostBackfill(receiptId, payload)
  }

  evaluatePrice(payload: ErpPriceGuardRequest): Promise<ErpPriceGuardResult> {
    return this.client.evaluatePrice(payload)
  }

  requestPriceException(payload: ErpPriceExceptionRequest): Promise<ErpPriceException> {
    return this.client.requestPriceException(payload)
  }

  approvePriceException(
    exceptionId: string,
    payload: { decision: "APPROVED" | "REJECTED"; validFrom?: string; validTo?: string; note?: string }
  ): Promise<ErpPriceException> {
    return this.client.approvePriceException(exceptionId, payload)
  }

  getDailyReconciliation(params: {
    date?: string
    windowStart?: string
    windowEnd?: string
    limit?: number
  }): Promise<Record<string, unknown>> {
    return this.client.getDailyReconciliation(params)
  }

  // ── M14 直播频道（管理端代理 + 订单归因） ──

  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: LiveOrderAttributionRequest
  ): Promise<LiveOrderAttributionResult> {
    return this.client.recordLiveOrderAttribution(liveSessionId, payload)
  }

  reconcileLiveCounts(liveSessionId: string): Promise<LiveReconcileResult> {
    return this.client.reconcileLiveCounts(liveSessionId)
  }

  listLiveRooms(params: { storeId?: string; statusId?: string } = {}): Promise<{ items: LiveRoomDto[]; count: number }> {
    return this.client.listLiveRooms(params)
  }

  getLiveRoom(liveRoomId: string): Promise<LiveRoomDto> {
    return this.client.getLiveRoom(liveRoomId)
  }

  getLiveSessionState(liveSessionId: string): Promise<{
    session?: { liveSessionId?: string; storeId?: string; liveRoomId?: string }
    room?: { liveRoomId?: string; storeId?: string }
  }> {
    return this.client.getLiveSessionState(liveSessionId)
  }

  listLiveSessions(liveRoomId: string): Promise<{ items: LiveSessionDto[]; count: number }> {
    return this.client.listLiveSessions(liveRoomId)
  }

  startLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.client.startLiveSession(liveSessionId)
  }

  endLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.client.endLiveSession(liveSessionId)
  }

  listLiveMessages(
    liveSessionId: string,
    params: { auditStatusId?: string; limit?: number; liveMessageId?: string } = {}
  ): Promise<{ items: LiveMessageDto[]; count: number; total?: number }> {
    return this.client.listLiveMessages(liveSessionId, params)
  }

  listLiveProducts(liveSessionId: string): Promise<{ items: LiveProductDto[]; count: number }> {
    return this.client.listLiveProducts(liveSessionId)
  }

  validateLiveCheckout(
    liveSessionId: string,
    payload: LiveCheckoutValidateRequest
  ): Promise<LiveCheckoutValidateResult> {
    return this.client.validateLiveCheckout(liveSessionId, payload)
  }

  // ── M14 直播管理端（T17/T21/T22） ──

  createLiveRoom(payload: Record<string, unknown>): Promise<LiveRoomDto> {
    return this.client.createLiveRoom(payload)
  }

  updateLiveRoom(liveRoomId: string, payload: Record<string, unknown>): Promise<LiveRoomDto> {
    return this.client.updateLiveRoom(liveRoomId, payload)
  }

  createLiveSession(payload: Record<string, unknown>): Promise<LiveSessionDto> {
    return this.client.createLiveSession(payload)
  }

  listLiveCues(liveSessionId: string): Promise<{ items: LiveCueDto[]; count: number }> {
    return this.client.listLiveCues(liveSessionId)
  }

  createLiveCue(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveCueDto> {
    return this.client.createLiveCue(liveSessionId, payload)
  }

  updateLiveCue(scriptCueId: string, payload: Record<string, unknown>): Promise<LiveCueDto> {
    return this.client.updateLiveCue(scriptCueId, payload)
  }

  deleteLiveCue(scriptCueId: string): Promise<{ deleted: string }> {
    return this.client.deleteLiveCue(scriptCueId)
  }

  runLiveCue(
    liveSessionId: string,
    scriptCueId: string,
    payload: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    return this.client.runLiveCue(liveSessionId, scriptCueId, payload)
  }

  addLiveProduct(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveProductDto> {
    return this.client.addLiveProduct(liveSessionId, payload)
  }

  updateLiveProduct(liveProductId: string, payload: Record<string, unknown>): Promise<LiveProductDto> {
    return this.client.updateLiveProduct(liveProductId, payload)
  }

  removeLiveProduct(liveProductId: string): Promise<{ deleted: string }> {
    return this.client.removeLiveProduct(liveProductId)
  }

  getLiveProductStockPolicy(liveProductId: string): Promise<LiveStockPolicy> {
    return this.client.getLiveProductStockPolicy(liveProductId)
  }

  upsertLiveProductStockPolicy(
    liveProductId: string,
    payload: LiveStockPolicyUpsertRequest
  ): Promise<LiveStockPolicy> {
    return this.client.upsertLiveProductStockPolicy(liveProductId, payload)
  }

  moderateLiveMessage(
    liveMessageId: string,
    payload: { action?: string; auditStatusId?: string }
  ): Promise<LiveMessageDto> {
    return this.client.moderateLiveMessage(liveMessageId, payload)
  }

  listLiveRobotConfigs(params: { storeId?: string } = {}): Promise<{ items: LiveRobotConfigDto[]; count: number }> {
    return this.client.listLiveRobotConfigs(params)
  }

  createLiveRobotConfig(payload: Record<string, unknown>): Promise<LiveRobotConfigDto> {
    return this.client.createLiveRobotConfig(payload)
  }

  listLiveCouponGrants(liveSessionId: string): Promise<{ items: LiveCouponGrantDto[]; count: number }> {
    return this.client.listLiveCouponGrants(liveSessionId)
  }

  getLiveSessionAnalytics(liveSessionId: string): Promise<LiveSessionAnalytics> {
    return this.client.getLiveSessionAnalytics(liveSessionId)
  }

  getLiveOverviewAnalytics(params: { storeId?: string; liveRoomId?: string } = {}): Promise<LiveOverviewAnalytics> {
    return this.client.getLiveOverviewAnalytics(params)
  }

  async findStatusEvent(eventId: string) {
    const [event] = await this.listOfbizOrderStatusEvents({ id: eventId }, { take: 1 })
    return event ?? null
  }

  // ── P1a 利润瀑布与落地成本 ──

  listCostRates(params: Record<string, string | number | undefined> = {}): Promise<CostRateListResult> {
    return this.client.listCostRates(params)
  }

  createCostRate(payload: Record<string, unknown>): Promise<{ rate: Record<string, unknown>; replayed: boolean }> {
    return this.client.createCostRate(payload)
  }

  disableCostRate(
    rateId: string,
    payload: { note?: string } = {}
  ): Promise<{ rateId: string; statusId: string; replayed: boolean }> {
    return this.client.disableCostRate(rateId, payload)
  }

  listFxRates(params: Record<string, string | number | undefined> = {}): Promise<FxRateListResult> {
    return this.client.listFxRates(params)
  }

  createFxRate(payload: Record<string, unknown>): Promise<{ fxRate: Record<string, unknown>; replayed: boolean }> {
    return this.client.createFxRate(payload)
  }

  computeMarginWaterfall(payload: {
    orderId?: string
    orderIds?: string[]
    recalculate?: boolean
  }): Promise<MarginComputeResult> {
    return this.client.computeMarginWaterfall(payload)
  }

  queryMarginWaterfall(params: Record<string, string | number | undefined> = {}): Promise<MarginWaterfallResult> {
    return this.client.queryMarginWaterfall(params)
  }

  getMarginSummary(params: {
    from: string
    to: string
    storeId?: string
    groupBy?: string
    currencyUomId?: string
  }): Promise<MarginSummaryData> {
    return this.client.getMarginSummary(params)
  }

  listMarginGaps(params: Record<string, string | number | undefined> = {}): Promise<MarginGapsResult> {
    return this.client.listMarginGaps(params)
  }

  // ── P1b 海外仓备货决策 ──

  listOverseasWarehouses(params: Record<string, string | number | undefined> = {}): Promise<StockingWarehouseListResult> {
    return this.client.listOverseasWarehouses(params)
  }

  createOverseasWarehouse(payload: Record<string, unknown>): Promise<StockingWarehouseCreateResult> {
    return this.client.createOverseasWarehouse(payload)
  }

  listStockingParams(params: Record<string, string | number | undefined> = {}): Promise<StockingParamListResult> {
    return this.client.listStockingParams(params)
  }

  createStockingParam(payload: Record<string, unknown>): Promise<StockingParamCreateResult> {
    return this.client.createStockingParam(payload)
  }

  listStockingInbounds(params: Record<string, string | number | undefined> = {}): Promise<StockingInboundListResult> {
    return this.client.listStockingInbounds(params)
  }

  createStockingInbound(payload: Record<string, unknown>): Promise<StockingInboundCreateResult> {
    return this.client.createStockingInbound(payload)
  }

  listStockingRules(params: Record<string, string | number | undefined> = {}): Promise<StockingRuleListResult> {
    return this.client.listStockingRules(params)
  }

  createStockingRule(payload: Record<string, unknown>): Promise<StockingRuleCreateResult> {
    return this.client.createStockingRule(payload)
  }

  activateStockingRule(ruleVersionId: string): Promise<StockingRuleActivateResult> {
    return this.client.activateStockingRule(ruleVersionId)
  }

  computeStockingAdvice(payload: Record<string, unknown>): Promise<StockingAdviceComputeResult> {
    return this.client.computeStockingAdvice(payload)
  }

  queryStockingAdvice(params: Record<string, string | number | undefined> = {}): Promise<StockingAdviceQueryResult> {
    return this.client.queryStockingAdvice(params)
  }

  confirmStockingAdvice(adviceId: string, payload: Record<string, unknown>): Promise<StockingConfirmResult> {
    return this.client.confirmStockingAdvice(adviceId, payload)
  }

  listStockingConfirmations(adviceId: string): Promise<StockingConfirmationListResult> {
    return this.client.listStockingConfirmations(adviceId)
  }

  // ── P1c 合规知识库与门禁 ──

  listComplianceRules(params: Record<string, string | number | undefined> = {}): Promise<ComplianceRuleListResult> {
    return this.client.listComplianceRules(params)
  }

  getComplianceRule(ruleId: string): Promise<ComplianceRuleDetailResult> {
    return this.client.getComplianceRule(ruleId)
  }

  createComplianceRule(payload: Record<string, unknown>): Promise<ComplianceRuleCreateResult> {
    return this.client.createComplianceRule(payload)
  }

  submitComplianceRule(ruleId: string): Promise<ComplianceRuleTransitionResult> {
    return this.client.submitComplianceRule(ruleId)
  }

  reviewComplianceRule(ruleId: string, payload: Record<string, unknown>): Promise<ComplianceRuleTransitionResult> {
    return this.client.reviewComplianceRule(ruleId, payload)
  }

  expireComplianceRule(ruleId: string, payload: Record<string, unknown> = {}): Promise<ComplianceRuleTransitionResult> {
    return this.client.expireComplianceRule(ruleId, payload)
  }

  listComplianceEvidence(params: Record<string, string | number | undefined> = {}): Promise<ComplianceEvidenceListResult> {
    return this.client.listComplianceEvidence(params)
  }

  createComplianceEvidence(payload: Record<string, unknown>): Promise<ComplianceEvidenceCreateResult> {
    return this.client.createComplianceEvidence(payload)
  }

  lookupCompliance(params: Record<string, string | number | undefined> = {}): Promise<ComplianceLookupResult> {
    return this.client.lookupCompliance(params)
  }

  checkComplianceGate(payload: Record<string, unknown>): Promise<ComplianceGateCheckResult> {
    return this.client.checkComplianceGate(payload)
  }

  listComplianceGateChecks(params: Record<string, string | number | undefined> = {}): Promise<ComplianceGateCheckListResult> {
    return this.client.listComplianceGateChecks(params)
  }

  // ── IE 生产工程看板（OFBiz /carpai/ie/v1/*，管理端会话代理） ──

  listIeLines(query?: IeLineListQuery): Promise<IeLineList> {
    return this.client.listIeLines(query ?? {})
  }

  getIeLine(lineId: string): Promise<IeLineDetail> {
    return this.client.getIeLine(lineId)
  }

  saveIeLine(payload: IeLineSaveRequest): Promise<IeLineSaveResult> {
    return this.client.saveIeLine(payload)
  }

  saveIeLineOperation(lineId: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.saveIeLineOperation(lineId, payload)
  }

  getIeLineBalance(lineId: string): Promise<IeLineBalanceData> {
    return this.client.getIeLineBalance(lineId)
  }

  getIeOee(facilityId: string, query?: IeOeeQuery): Promise<IeOeeData> {
    return this.client.getIeOee(facilityId, query ?? {})
  }

  getIeLaborEfficiency(productId: string, query?: IeLaborEfficiencyQuery): Promise<IeLaborEfficiencyData> {
    return this.client.getIeLaborEfficiency(productId, query ?? {})
  }

  listIeCostVariances(query?: IeCostVarianceQuery): Promise<IeCostVarianceList> {
    return this.client.listIeCostVariances(query ?? {})
  }

  saveIeCostVariance(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.saveIeCostVariance(payload)
  }

  listIePokaYokes(query?: IePokaYokeQuery): Promise<IePokaYokeList> {
    return this.client.listIePokaYokes(query ?? {})
  }

  saveIePokaYoke(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.saveIePokaYoke(payload)
  }

  listIeInspections(query?: IeInspectionQuery): Promise<IeInspectionList> {
    return this.client.listIeInspections(query ?? {})
  }

  saveIeInspection(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.saveIeInspection(payload)
  }

  listIeDowntime(query?: IeDowntimeQuery): Promise<IeDowntimeList> {
    return this.client.listIeDowntime(query ?? {})
  }

  getIeUtilization(
    facilityId: string,
    query?: { windowFrom?: string; windowThru?: string }
  ): Promise<IeUtilizationData> {
    return this.client.getIeUtilization(facilityId, query ?? {})
  }

  listIeErgoAssessments(query?: IeErgoAssessmentQuery): Promise<IeErgoAssessmentList> {
    return this.client.listIeErgoAssessments(query ?? {})
  }

  saveIeErgoAssessment(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.client.saveIeErgoAssessment(payload)
  }
}

export default OfbizAdapterModuleService
