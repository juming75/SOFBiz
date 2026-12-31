/**
 * QC 质量分析（SPC 控制图 / 过程能力 Cp Cpk / AQL 批次判定与转移 / AQL 查表）Admin 请求封装。
 * 数据来自 /admin/qc/{control-chart,capability,juge-lot,juge-lots,aql-lookup} 代理路由；
 * OFBiz /carpai/qc/v1/analysis/* 为权威数据源。
 */

import { mesFetch } from "../mes/shared"
import type {
  QcPlanDetail,
  QcPlanList,
  QcPlanRevisionDetail,
  QcPlanRevisionList,
  QcPlanRevisionPublishResult,
  QcPlanSaveRequest,
  QcPlanSaveResult,
  QcOrderActionResult,
  QcOrderCreateRequest,
  QcOrderCreateResult,
  QcOrderDetail,
  QcOrderList,
  QcOrderSubmitRequest,
  QcOrderSubmitResult,
  QcDispositionCreateRequest,
  QcDispositionCreateResult,
  QcDispositionList,
  QcDispositionResult,
  QcCheckSheetResult,
  QcHistogramQuery,
  QcHistogramResult,
  QcParetoQuery,
  QcParetoResult,
  QcStatsQuery,
  QcStratifyQuery,
  QcStratifResult,
} from "../../../modules/ofbiz-adapter/types"

function queryString(query: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ""
}

// ── SPC 控制图（/admin/qc/control-chart → OFBiz /carpai/qc/v1/analysis/control-chart） ──

export interface QcViolation {
  index: number
  rules: string[]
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
  violationRules: string[]
}

export const QC_CHART_TYPE_LABEL: Record<string, string> = {
  XBAR_R: "X̄-R 均值极差图（子组计量值）",
  XBAR_S: "X̄-S 均值标准差图（子组计量值）",
  I_MR: "I-MR 单体移动极差图（逐件计量值）",
  P: "P 不合格品率图（按检验批）",
  C: "C 不合格数图（按检验批）",
  U: "U 单位不合格数图（按检验批）",
}

export const QC_VIOLATION_RULE_LABEL: Record<string, string> = {
  R1: "规则1：单点超出控制限",
  R2: "规则2：连续 9 点在中心线同侧",
  R3: "规则3：连续 6 点递增/递减",
  R5: "规则5：连续 3 点中 2 点超 ±2σ",
}

export function getQcControlChart(
  query: {
    chartType?: string
    inspectionType?: string
    facilityId?: string
    itemName?: string
    dateFrom?: string
    dateTo?: string
    subgroupSize?: number | string
  } = {}
): Promise<QcControlChartData> {
  return mesFetch(`/admin/qc/control-chart${queryString(query)}`)
}

// ── 过程能力 Cp/Cpk（/admin/qc/capability → OFBiz /carpai/qc/v1/analysis/capability） ──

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

export function getQcCapability(
  query: {
    usl?: number | string
    lsl?: number | string
    inspectionType?: string
    facilityId?: string
    itemName?: string
    dateFrom?: string
    dateTo?: string
    subgroupSize?: number | string
  } = {}
): Promise<QcCapabilityData> {
  return mesFetch(`/admin/qc/capability${queryString(query)}`)
}

// ── AQL 批次判定与转移（/admin/qc/judge-lot、/admin/qc/judge-lots） ──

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
  aprovalReduced?: string | null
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

export interface QcLotJudgesResult {
  inspectionType: string
  productId: string
  facilityId?: string | null
  aql: number
  total: number
  state: QcLotJudgeStateView
  judments: QcLotJudgementView[]
}

export interface QcLotJudgeInput {
  inspectionType?: string
  productId: string
  facilityId?: string
  aql: string
  lotSize: number
  defectQty: number
  lotId?: string
  aproveReduced?: string
  restart?: string
  remarks?: string
}

export function jugeQcLot(payload: QcLotJudgeInput): Promise<QcLotJudgeResult> {
  return mesFetch(`/admin/qc/judge-lot`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function listQcLotJudgements(query: {
  productId: string
  aql: string
  inspectionType?: string
  facilityId?: string
  limit?: number
}): Promise<QcLotJudgesResult> {
  return mesFetch(`/admin/qc/judge-lots${queryString(query)}`)
}

// ──────────────────────────────────────────────────────────────────────
// QC 方案库 / 检验单 / 处置单 / 统计 4 图（写操作与统计）
// ──────────────────────────────────────────────────────────────────────

export function listQcPlans(query: Record<string, unknown> = {}): Promise<QcPlanList> {
  return mesFetch(`/admin/qc/plans${queryString(query)}`)
}

export function saveQcPlan(payload: QcPlanSaveRequest): Promise<QcPlanSaveResult> {
  return mesFetch(`/admin/qc/plans`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function getQcPlan(planId: string | number): Promise<QcPlanDetail> {
  return mesFetch(`/admin/qc/plans/${planId}`)
}

export function activateQcPlan(planId: string | number): Promise<{ plan: unknown }> {
  return mesFetch(`/admin/qc/plans/${planId}/activate`, { method: "POST", body: "{}" })
}

export function disableQcPlan(planId: string | number): Promise<{ plan: unknown }> {
  return mesFetch(`/admin/qc/plans/${planId}/disable`, { method: "POST", body: "{}" })
}

export function listQcPlanRevisions(planId: string | number): Promise<QcPlanRevisionList> {
  return mesFetch(`/admin/qc/plans/${planId}/revisions`)
}

export function publishQcPlanRevision(
  planId: string | number,
  changeRemarks?: string
): Promise<QcPlanRevisionPublishResult> {
  return mesFetch(`/admin/qc/plans/${planId}/revisions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ changeRemarks }),
  })
}

export function getQcPlanRevision(revisionId: string | number): Promise<QcPlanRevisionDetail> {
  return mesFetch(`/admin/qc/plan-revisions/${revisionId}`)
}

export function listQcOrders(query: Record<string, unknown> = {}): Promise<QcOrderList> {
  return mesFetch(`/admin/qc/orders${queryString(query)}`)
}

export function createQcOrder(payload: QcOrderCreateRequest): Promise<QcOrderCreateResult> {
  return mesFetch(`/admin/qc/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function getQcOrder(inspectionId: string | number): Promise<QcOrderDetail> {
  return mesFetch(`/admin/qc/orders/${inspectionId}`)
}

export function startQcOrder(inspectionId: string | number): Promise<QcOrderActionResult> {
  return mesFetch(`/admin/qc/orders/${inspectionId}/start`, { method: "POST", body: "{}" })
}

export function submitQcOrderResult(
  inspectionId: string | number,
  payload: QcOrderSubmitRequest
): Promise<QcOrderSubmitResult> {
  return mesFetch(`/admin/qc/orders/${inspectionId}/result`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function cancelQcOrder(
  inspectionId: string | number,
  remarks?: string
): Promise<QcOrderActionResult> {
  return mesFetch(`/admin/qc/orders/${inspectionId}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ remarks }),
  })
}

export function listQcDispositions(
  query: Record<string, unknown> = {}
): Promise<QcDispositionList> {
  return mesFetch(`/admin/qc/dispositions${queryString(query)}`)
}

export function createQcDisposition(
  inspectionId: string | number,
  payload: QcDispositionCreateRequest
): Promise<QcDispositionCreateResult> {
  return mesFetch(`/admin/qc/orders/${inspectionId}/dispositions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

export function decideQcDisposition(
  dispositionId: string | number,
  decision: string,
  remarks?: string
): Promise<QcDispositionResult> {
  return mesFetch(`/admin/qc/dispositions/${dispositionId}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, remarks }),
  })
}

export function executeQcDisposition(
  dispositionId: string | number,
  reworkWorkEffortId?: string
): Promise<QcDispositionResult> {
  return mesFetch(`/admin/qc/dispositions/${dispositionId}/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reworkWorkEffortId }),
  })
}

export function getQcCheckSheet(query: QcStatsQuery = {}): Promise<QcCheckSheetResult> {
  return mesFetch(`/admin/qc/stats/check-sheet${queryString(query)}`)
}

export function getQcPareto(query: QcParetoQuery = {}): Promise<QcParetoResult> {
  return mesFetch(`/admin/qc/stats/pareto${queryString(query)}`)
}

export function getQcStratify(query: QcStratifyQuery = {}): Promise<QcStratifResult> {
  return mesFetch(`/admin/qc/stats/stratify${queryString(query)}`)
}

export function getQcHistogram(query: QcHistogramQuery = {}): Promise<QcHistogramResult> {
  return mesFetch(`/admin/qc/stats/histogram${queryString(query)}`)
}
