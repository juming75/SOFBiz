import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { OfbizApiError } from "../modules/ofbiz-adapter/client"
import type {
  MesDashboardData,
  MesDashboardQuery,
  MesReportQuery,
  MesReportsData,
  MesSpcData,
  MesSpcQuery,
  OrgCreatePartyRequest,
  OrgCreateUserLoginRequest,
  OrgPartyDetail,
  OrgPartyList,
  OrgPartyListQuery,
  OrgRoleTypeList,
  OrgUpdatePartyRequest,
  OrgUserLoginView,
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
  QcHistogramQuery,
  QcHistogramResult,
  IeLineList,
  IeLineListQuery,
  IeLineSaveRequest,
  IeLineSaveResult,
  IeLineBalanceData,
  IeLineDetail,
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
  QcParetoQuery,
  QcParetoResult,
  QcStatsQuery,
  QcStratifyQuery,
  QcStratifResult,
  QcPlanRevisionDetail,
  QcPlanRevisionList,
  QcPlanRevisionPublishResult,
} from "../modules/ofbiz-adapter/types"

/**
 * 组织/人员管理（Party 模型）管理端代理共享工具。
 * OFBiz /carpai/org/v1/* 为权威写入方，Medusa 只做会话代理与入参校验。
 * MES/QC 车间看板复用同一 adapter（只读），错误透传与查询工具共用。
 */
export interface OrgAdapter {
  listOrgParties(query?: OrgPartyListQuery): Promise<OrgPartyList>
  getOrgParty(partyId: string): Promise<OrgPartyDetail>
  createOrgParty(payload: OrgCreatePartyRequest): Promise<OrgPartyDetail>
  updateOrgParty(partyId: string, payload: OrgUpdatePartyRequest): Promise<OrgPartyDetail>
  setOrgPartyStatus(partyId: string, statusId: string): Promise<OrgPartyDetail>
  assignOrgRole(partyId: string, roleTypeId: string): Promise<Record<string, unknown>>
  revokeOrgRole(partyId: string, roleTypeId: string): Promise<OrgPartyDetail>
  createOrgUserLogin(partyId: string, payload: OrgCreateUserLoginRequest): Promise<OrgUserLoginView>
  enableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView>
  disableOrgUserLogin(userLoginId: string): Promise<OrgUserLoginView>
  listOrgRoles(query?: { keyword?: string; limit?: string | number }): Promise<OrgRoleTypeList>
  getMesDashboard(query?: MesDashboardQuery): Promise<MesDashboardData>
  getMesReports(query?: MesReportQuery): Promise<MesReportsData>
  getMesSpc(query?: MesSpcQuery): Promise<MesSpcData>
  getQcDashboard(query?: QcDashboardQuery): Promise<QcDashboardData>
  getQcPlanRevisions(planId: string): Promise<QcPlanRevisionList>
  publishQcPlanRevision(
    planId: string,
    payload?: { changeRemarks?: string }
  ): Promise<QcPlanRevisionPublishResult>
  getQcPlanRevision(revisionId: string): Promise<QcPlanRevisionDetail>
  lookupQcAql(query: {
    lotSize: number | string
    aql: string
    severity?: string
  }): Promise<QcAqlLookupResult>
  getQcControlChart(query?: QcControlChartQuery): Promise<QcControlChartData>
  getQcCapability(query?: QcCapabilityQuery): Promise<QcCapabilityData>
  jugeQcLot(payload: QcLotJudgeRequest): Promise<QcLotJudgeResult>
  listQcLotJudgements(query: QcLotJudgesQuery): Promise<QcLotJudgesResult>
  listQcPlans(query?: Record<string, unknown>): Promise<QcPlanList>
  saveQcPlan(payload: QcPlanSaveRequest): Promise<QcPlanSaveResult>
  getQcPlan(planId: string | number): Promise<QcPlanDetail>
  activateQcPlan(planId: string | number): Promise<{ plan: QcPlanView }>
  disableQcPlan(planId: string | number): Promise<{ plan: QcPlanView }>
  listQcOrders(query?: Record<string, unknown>): Promise<QcOrderList>
  createQcOrder(payload: QcOrderCreateRequest): Promise<QcOrderCreateResult>
  getQcOrder(inspectionId: string | number): Promise<QcOrderDetail>
  startQcOrder(inspectionId: string | number): Promise<QcOrderActionResult>
  submitQcOrderResult(
    inspectionId: string | number,
    payload: QcOrderSubmitRequest
  ): Promise<QcOrderSubmitResult>
  cancelQcOrder(inspectionId: string | number, remarks?: string): Promise<QcOrderActionResult>
  listQcDispositions(query?: Record<string, unknown>): Promise<QcDispositionList>
  createQcDisposition(
    inspectionId: string | number,
    payload: QcDispositionCreateRequest
  ): Promise<QcDispositionCreateResult>
  decideQcDisposition(
    dispositionId: string | number,
    payload: QcDispositionDecideRequest
  ): Promise<QcDispositionResult>
  executeQcDisposition(
    dispositionId: string | number,
    payload?: QcDispositionExecuteRequest
  ): Promise<QcDispositionResult>
  getQcCheckSheet(query?: QcStatsQuery): Promise<QcCheckSheetResult>
  getQcPareto(query?: QcParetoQuery): Promise<QcParetoResult>
  getQcStratify(query?: QcStratifyQuery): Promise<QcStratifResult>
  getQcHistogram(query?: QcHistogramQuery): Promise<QcHistogramResult>
  getBomExplode(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomExplodeResult>
  getBomWhereUsed(query: {
    productId: string
    maxDepth?: number
  }): Promise<BomWhereUsedResult>
  getBomRouting(query: {
    routingWorkEffortId?: string
    productId?: string
  }): Promise<BomRoutingResult>
  getEfficiencyStation(query: {
    workEffortId: string
  }): Promise<EfficiencyStationResult>
  getEfficiencyOverview(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string }
  ): Promise<EfficiencyOverviewResult>
  getReportEfficiency(
    query: {
      dateFrom?: string
      dateTo?: string
      facilityId?: string
      limit?: number
    }
  ): Promise<ReportEfficiencyResult>
  getReportQuality(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string }
  ): Promise<ReportQualityResult>
  getReportCost(
    query: { dateFrom?: string; dateTo?: string; facilityId?: string }
  ): Promise<ReportCostResult>
  getSchedulingLoad(query: SchedulingWindow): Promise<SchedulingLoadResult>
  getSchedulingWarnings(query: SchedulingWindow): Promise<SchedulingWarningsResult>
  getSchedulingBoard(query: SchedulingWindow): Promise<SchedulingBoardResult>
  getSchedulingRisk(query: SchedulingWindow): Promise<SchedulingRiskResult>
  saveSchedulingAssign(payload: SchedulingAssignSaveRequest): Promise<SchedulingAssignSaveResult>
  saveSchedulingWorkstation(payload: SchedulingWorkstationSaveRequest): Promise<SchedulingWorkstationSaveResult>
  saveSchedulingShift(payload: SchedulingShiftSaveRequest): Promise<SchedulingShiftSaveResult>
  listSchedulePlans(query?: { facilityId?: string; statusId?: string }): Promise<SchedulePlanList>
  getSchedulePlanDetail(schedulePlanId: string): Promise<SchedulePlanDetail>
  transitionSchedulePlan(schedulePlanId: string, targetStatus: string): Promise<SchedulePlanTransitionResult>
  listIeLines(query?: IeLineListQuery): Promise<IeLineList>
  getIeLine(lineId: string): Promise<IeLineDetail>
  saveIeLine(payload: IeLineSaveRequest): Promise<IeLineSaveResult>
  saveIeLineOperation(lineId: string, payload: Record<string, unknown>): Promise<Record<string, unknown>>
  getIeLineBalance(lineId: string): Promise<IeLineBalanceData>
  getIeOee(facilityId: string, query?: IeOeeQuery): Promise<IeOeeData>
  getIeLaborEfficiency(productId: string, query?: IeLaborEfficiencyQuery): Promise<IeLaborEfficiencyData>
  listIeCostVariances(query?: IeCostVarianceQuery): Promise<IeCostVarianceList>
  saveIeCostVariance(payload: Record<string, unknown>): Promise<Record<string, unknown>>
  listIePokaYokes(query?: IePokaYokeQuery): Promise<IePokaYokeList>
  saveIePokaYoke(payload: Record<string, unknown>): Promise<Record<string, unknown>>
  listIeInspections(query?: IeInspectionQuery): Promise<IeInspectionList>
  saveIeInspection(payload: Record<string, unknown>): Promise<Record<string, unknown>>
  listIeDowntime(query?: IeDowntimeQuery): Promise<IeDowntimeList>
  getIeUtilization(
    facilityId: string,
    query?: { windowFrom?: string; windowThru?: string }
  ): Promise<IeUtilizationData>
  listIeErgoAssessments(query?: IeErgoAssessmentQuery): Promise<IeErgoAssessmentList>
  saveIeErgoAssessment(payload: Record<string, unknown>): Promise<Record<string, unknown>>
}

export function resolveOrgAdapter(req: MedusaRequest): OrgAdapter {
  return req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as OrgAdapter
}

/** 统一错误透传：OFBiz 业务错误原样（code/message/HTTP 状态），其余 502。 */
export function sendOrgError(res: MedusaResponse, error: unknown): void {
  if (error instanceof OfbizApiError) {
    const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
    res.status(status).json({ code: error.code, message: error.message })
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  res.status(502).json({ code: 50202, message })
}

export function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

export function queryScalar(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    return queryScalar(value[0])
  }
  if (typeof value === "string" && value.trim()) return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

export function bodyScalar(value: unknown): string | undefined {
  return queryScalar(value)
}
