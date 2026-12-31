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
