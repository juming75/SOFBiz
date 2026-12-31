/**
 * MES 车间看板（工单进度/检验看板/不良 Pareto）Admin UI 共享类型与请求封装。
 * 数据来自 /admin/mes/dashboard 与 /admin/qc/dashboard 代理路由；
 * OFBiz /carpai/mes/v1/dashboard 与 /carpai/qc/v1/dashboard 为权威数据源。
 */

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

// ── MES 报表台账下钻（/admin/mes/reports 代理 → OFBiz /carpai/mes/v1/reports） ──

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

export const PROCESSED_STATUS_OPTIONS = ["PROCESSED", "WARNING", "FAILED"] as const

export const CONSERVATION_STATUS_LABEL: Record<string, string> = {
  OK: "通过",
  DEVIATION: "偏差",
  NA: "NA",
}

export const QUALITY_RESULT_LABEL: Record<string, string> = {
  PASS: "合格",
  FAIL: "不合格",
  REWORK: "返工",
}

export const MES_STATUS_LABEL: Record<string, string> = {
  RELEASED: "已下达",
  IN_PROGRESS: "进行中",
  COMPLETED: "已完成",
  ON_HOLD: "暂停",
  SCRAPPED: "已报废",
  UNKNOWN: "未知",
}

export const DOWNLOAD_STATUS_LABEL: Record<string, string> = {
  NOT_SENT: "未下发",
  SENT: "已下发",
  FAILED: "下发失败",
  EXTERNAL: "外部工单",
  UNKNOWN: "未知",
}

export const REPORT_TYPE_LABEL: Record<string, string> = {
  COMPLETION: "完工回传",
  TIME: "工时回报",
  QUALITY: "质量结果",
  CONSUMPTION: "物料消耗",
}

export const PROCESSED_STATUS_LABEL: Record<string, string> = {
  PROCESSED: "已处理",
  WARNING: "告警",
  FAILED: "失败",
}

export const QC_STATUS_LABEL: Record<string, string> = {
  QC_CREATED: "已创建",
  QC_IN_PROGRESS: "检验中",
  QC_PASSED: "合格",
  QC_FAILED: "不合格",
  QC_DISPOSITIONED: "已处置",
  QC_CANCELLED: "已取消",
}

export const INSPECTION_TYPE_LABEL: Record<string, string> = {
  IQC: "来料检验",
  IPQC: "过程检验",
  OQC: "出货检验",
  FCT: "功能测试",
}

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1.5 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

export class MesApiError extends Error {
  status: number
  payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "MesApiError"
    this.status = status
    this.payload = payload
  }
}

/** 统一管理端请求：携带会话 Cookie，JSON 解析，错误只透传后端 message。 */
export async function mesFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = null
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string"
        ? String((body as Record<string, unknown>).message)
        : `请求失败 (${res.status})`
    throw new MesApiError(message, res.status, body)
  }
  return (body ?? {}) as T
}

export function getMesDashboard(
  query: { facilityId?: string; reportType?: string } = {}
): Promise<MesDashboardData> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return mesFetch(`/admin/mes/dashboard${qs ? `?${qs}` : ""}`)
}

export function getQcDashboard(
  query: { facilityId?: string; inspectionType?: string; dateFrom?: string; dateTo?: string } = {}
): Promise<QcDashboardData> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return mesFetch(`/admin/qc/dashboard${qs ? `?${qs}` : ""}`)
}

export function getMesReports(
  query: {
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
  } = {}
): Promise<MesReportsData> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return mesFetch(`/admin/mes/reports${qs ? `?${qs}` : ""}`)
}

// ── SPC 控制图（/admin/mes/spc 代理 → OFBiz /carpai/mes/v1/spc） ──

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

export const SPC_METRIC_LABEL: Record<string, string> = {
  MEASURE: "计量值（检验实测）",
  LABOR_HOURS: "工时（MES 回报）",
}

export const SPC_ALARM_LABEL: Record<string, string> = {
  R1_OUT_OF_CONTROL: "规则1：单点超出控制限",
  R2_NINE_ABOVE: "规则2：连续9点在中心线上方",
  R2_NINE_BELOW: "规则2：连续9点在中心线下方",
  R5_TWO_OF_THREE_BEYOND_2SIGMA: "规则5：连续3点中2点超±2σ",
  R8_STRATIFICATION_8_WITHIN_1SIGMA: "规则8：连续8点在±1σ内（分层）",
}

export function getMesSpc(
  query: {
    metric?: string
    itemName?: string
    inspectionType?: string
    facilityId?: string
    dateFrom?: string
    dateTo?: string
    subgroupSize?: number
  } = {}
): Promise<MesSpcData> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return mesFetch(`/admin/mes/spc${qs ? `?${qs}` : ""}`)
}

// ── QC 检验模板库版本化 + AQL 查表 ──

export const AQL_VALUES = ["0.25", "0.4", "0.65", "1.0", "1.5", "2.5", "4.0"] as const

export const AQL_SEVERITY_LABEL: Record<string, string> = {
  NORMAL: "正常检验",
  TIGHTENED: "加严检验",
  REDUCED: "放宽检验",
}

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

export interface QcPlanRevisionList {
  planId: string
  total: number
  revisions: QcPlanRevisionView[]
}

export function lookupQcAql(query: {
  lotSize: number
  aql: string
  severity?: string
}): Promise<QcAqlLookupResult> {
  const search = new URLSearchParams()
  search.set("lotSize", String(query.lotSize))
  search.set("aql", query.aql)
  if (query.severity) {
    search.set("severity", query.severity)
  }
  return mesFetch(`/admin/qc/aql-lookup?${search.toString()}`)
}

export function listQcPlanRevisions(planId: string): Promise<QcPlanRevisionList> {
  return mesFetch(`/admin/qc/plans/${encodeURIComponent(planId)}/revisions`)
}

export function publishQcPlanRevision(
  planId: string,
  changeRemarks?: string
): Promise<{ revision: QcPlanRevisionView }> {
  return mesFetch(`/admin/qc/plans/${encodeURIComponent(planId)}/revisions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changeRemarks ? { changeRemarks } : {}),
  })
}

// ── 工效分析（/admin/mes/efficiency/* 代理 → OFBiz /carpai/mes/v1/efficiency/*，订阅版 v1 内容） ──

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

export interface EfficiencyStationData {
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

export interface EfficiencyOverviewData {
  laborHoursTotal: number
  machineHoursTotal: number
  reportCount: number
  workOrderCount: number
  downtimeMinutes: number
  filters?: Record<string, unknown>
  byParty: Array<{ partyId: string; laborHours: number; reportCount: number; workOrderCount: number }>
  byShift: Array<{ shiftId: string; laborHours: number; reportCount: number; workOrderCount: number }>
}

// ── 高级报表 v1（/admin/mes/reports/{efficiency,quality,cost} → 三张固定模板） ──

export interface ReportEfficiencyData {
  template: string
  rows: Array<{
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
  }>
  total: number
  summary: {
    laborHoursTotal: number
    goodQtyTotal: number
    unitLaborHoursHint?: number | null
  }
  filters?: Record<string, unknown>
}

export interface ReportQualityData {
  template: string
  total: number
  passCount: number
  failCount: number
  reworkCount: number
  firstPassYieldPct?: number | null
  defectPareto: Array<{ defectCode: string; count: number; cumulativePct?: number | null }>
  byInspectionType: Record<string, number>
  filters?: Record<string, unknown>
}

export interface ReportCostData {
  template: string
  consumptionCount: number
  totalQuantity: number
  rows: Array<{ productId: string; quantity: number }>
  filters?: Record<string, unknown>
}

function buildMesQuery(query: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ""
}

export function getEfficiencyStation(workEffortId: string): Promise<EfficiencyStationData> {
  return mesFetch(
    `/admin/mes/efficiency/station${buildMesQuery({ workEffortId })}`
  )
}

export function getEfficiencyOverview(
  query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
): Promise<EfficiencyOverviewData> {
  return mesFetch(`/admin/mes/efficiency/overview${buildMesQuery(query)}`)
}

export function getReportEfficiency(
  query: {
    dateFrom?: string
    dateTo?: string
    facilityId?: string
    limit?: number
  } = {}
): Promise<ReportEfficiencyData> {
  return mesFetch(`/admin/mes/reports/efficiency${buildMesQuery(query)}`)
}

export function getReportQuality(
  query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
): Promise<ReportQualityData> {
  return mesFetch(`/admin/mes/reports/quality${buildMesQuery(query)}`)
}

export function getReportCost(
  query: { dateFrom?: string; dateTo?: string; facilityId?: string } = {}
): Promise<ReportCostData> {
  return mesFetch(`/admin/mes/reports/cost${buildMesQuery(query)}`)
}

// ── 排产（PS）基础排班（/admin/mes/scheduling/* 代理 → OFBiz /carpai/mes/v1/scheduling/*） ──

export interface SchedulingWindow {
  dateFrom?: string
  dateTo?: string
  facilityId?: string
  [key: string]: string | undefined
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

export interface SchedulingLoadData {
  window: { dateFrom?: string | null; dateTo?: string | null; facilityId?: string | null }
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

export interface SchedulingWarningsData {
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

export interface SchedulingBoardData {
  window: { dateFrom?: string | null; dateTo?: string | null; facilityId?: string | null }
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
  byDay: Array<{ day: string; cells: SchedulingBoardCell[] }>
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

export interface SchedulingRiskData {
  window: { dateFrom?: string | null; dateTo?: string | null; facilityId?: string | null }
  orderCount: number
  highCount: number
  mediumCount: number
  lowCount: number
  unknownCount: number
  riskyStationCount: number
  orders: SchedulingRiskOrder[]
}

export function getSchedulingLoad(query: SchedulingWindow = {}): Promise<SchedulingLoadData> {
  return mesFetch(`/admin/mes/scheduling/load${buildMesQuery(query)}`)
}

export function getSchedulingWarnings(query: SchedulingWindow = {}): Promise<SchedulingWarningsData> {
  return mesFetch(`/admin/mes/scheduling/warnings${buildMesQuery(query)}`)
}

export function getSchedulingBoard(query: SchedulingWindow = {}): Promise<SchedulingBoardData> {
  return mesFetch(`/admin/mes/scheduling/board${buildMesQuery(query)}`)
}

export function getSchedulingRisk(query: SchedulingWindow = {}): Promise<SchedulingRiskData> {
  return mesFetch(`/admin/mes/scheduling/risk${buildMesQuery(query)}`)
}

export async function saveSchedulingAssign(payload: {
  workstationId: string
  shiftTemplateId?: string
  assignDate?: string
  partyId?: string
  teamLabel?: string
  equipmentId?: string
  plannedHours?: number
}): Promise<{ assignId: string; updated: boolean; plannedHours?: number | null }> {
  const res = await fetch("/admin/mes/scheduling/assign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.message || `排班保存失败（${res.status}）`)
  return json.data
}

export async function saveSchedulingWorkstation(payload: {
  workstationCode: string
  workstationName?: string
  facilityId?: string
  resourceType?: string
  laborCountStd?: number
  machineCapacityHours?: number
  statusId?: string
  remarks?: string
}): Promise<{ workstationId: string; workstationCode: string; resourceType: string; statusId: string; updated: boolean }> {
  const res = await fetch("/admin/mes/scheduling/workstation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.message || `工位保存失败（${res.status}）`)
  return json.data
}

export async function saveSchedulingShift(payload: {
  shiftCode: string
  shiftName?: string
  startHhmm?: string
  endHhmm?: string
  hoursPerShift?: number
  statusId?: string
  remarks?: string
}): Promise<{ shiftTemplateId: string; shiftCode: string; statusId: string; updated: boolean }> {
  const res = await fetch("/admin/mes/scheduling/shift", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.message || `班次保存失败（${res.status}）`)
  return json.data
}

// ── APS 排程方案（甘特图） ──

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

export interface SchedulePlanList {
  total: number
  plans: SchedulePlanRow[]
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

export function getSchedulePlans(query: { facilityId?: string; statusId?: string } = {}): Promise<SchedulePlanList> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  // 代理路由返回 { data } 包装（与 scheduling/board 一致），mesFetch 不剥壳，此处手动解包。
  return mesFetch<{ data: SchedulePlanList }>(`/admin/mes/scheduling/plans${qs ? `?${qs}` : ""}`).then(
    (body) => (body?.data ?? { total: 0, plans: [] }) as SchedulePlanList
  )
}

export function getSchedulePlanDetail(schedulePlanId: string): Promise<SchedulePlanDetail> {
  return mesFetch<{ data: SchedulePlanDetail }>(
    `/admin/mes/scheduling/plans/${encodeURIComponent(schedulePlanId)}`
  ).then((body) => body?.data as SchedulePlanDetail)
}

export async function transitionSchedulePlan(
  schedulePlanId: string,
  targetStatus: string
): Promise<SchedulePlanTransitionResult> {
  const res = await fetch(`/admin/mes/scheduling/plans/${encodeURIComponent(schedulePlanId)}/transition`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetStatus }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.message || `状态流转失败（${res.status}）`)
  return json.data
}

export function formatDateTime(value?: string | null): string {
  if (!value) {
    return "-"
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return date.toLocaleString("zh-CN", { hour12: false })
}

export function formatQty(value?: number | null): string {
  if (value === undefined || value === null) {
    return "-"
  }
  const num = Number(value)
  if (Number.isNaN(num)) {
    return String(value)
  }
  return num % 1 === 0 ? String(num) : num.toFixed(2)
}
