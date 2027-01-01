/**
 * IE 生产工程看板 Admin UI 共享类型与请求封装（mapping §6 缺口第 2/4/5/6 项）。
 * 数据来自 /admin/ie/* 代理路由；OFBiz /carpai/ie/v1/* 为权威数据源。
 * 类型直接复用 ofbiz-adapter 服务端类型（与 QC 域同模式）。
 */

import type {
  IeCostVarianceList,
  IeDowntimeList,
  IeErgoAssessmentList,
  IeInspectionList,
  IeLaborEfficiencyData,
  IeLineBalanceData,
  IeLineDetail,
  IeLineList,
  IeLineSaveResult,
  IeOeeData,
  IePokaYokeList,
  IeUtilizationData,
} from "../../../modules/ofbiz-adapter/types"

export type {
  IeLineOperationView,
  IeLineView,
  IeLineList,
  IeLineDetail,
  IeLineSaveResult,
  IeLineBalanceData,
  IeOeeData,
  IeLaborEfficiencyData,
  IeCostVarianceItemView,
  IeCostVarianceList,
  IePokaYokeView,
  IePokaYokeList,
  IeInspectionView,
  IeInspectionList,
  IeDowntimeItemView,
  IeDowntimeList,
  IeUtilizationData,
  IeErgoAssessmentView,
  IeErgoAssessmentList,
} from "../../../modules/ofbiz-adapter/types"

export const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1.5 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

// ── 枚举 label（与 OFBiz CarpaiIecSupport / entitymodel-iec2.xml 常量一致） ──

export const LINE_STATUS_LABEL: Record<string, string> = {
  LINE_STATUS_ACTIVE: "启用",
  LINE_STATUS_DISABLED: "停用",
}

export const VARIANCE_TYPE_LABEL: Record<string, string> = {
  MATERIAL_PRICE: "材料价格",
  MATERIAL_QTY: "材料用量",
  LABOR_RATE: "人工费率",
  LABOR_EFF: "人工效率",
  OVERHEAD: "制造费用",
}

export const CHECK_TYPE_LABEL: Record<string, string> = {
  SENSOR: "传感器",
  VISION: "视觉",
  BARCODE: "条码",
  TORQUE: "扭矩",
  WEIGHT: "称重",
  COUNT: "计数",
  OTHER: "其他",
}

export const FAILURE_ACTION_LABEL: Record<string, string> = {
  STOP_LINE: "停线",
  ALARM: "告警",
  LOG: "记录",
}

export const CHECK_STATUS_LABEL: Record<string, string> = {
  CHECK_STATUS_ACTIVE: "启用",
  CHECK_STATUS_DISABLED: "停用",
}

export const CHECK_RESULT_LABEL: Record<string, string> = {
  CHECK_RESULT_PASS: "通过",
  CHECK_RESULT_FAIL: "失败",
}

export const INSPECT_PERIOD_LABEL: Record<string, string> = {
  DAILY: "每日",
  WEEKLY: "每周",
  MONTHLY: "每月",
  QUARTERLY: "每季",
  YEARLY: "每年",
}

export const INSPECT_RESULT_LABEL: Record<string, string> = {
  INSPECT_RESULT_OK: "正常",
  INSPECT_RESULT_ABNORMAL: "异常",
  INSPECT_RESULT_REPAIR: "需维修",
}

// ── 人机工效（IE-COST-4，与 OFBiz CarpaiIecSupport 常量一致） ──

export const ERGO_METHOD_LABEL: Record<string, string> = {
  RULA: "RULA",
  REBA: "REBA",
  NIOSH: "NIOSH",
  CUSTOM: "自定义",
}

export const ERGO_RISK_LABEL: Record<string, string> = {
  ERGO_RISK_LOW: "低",
  ERGO_RISK_MODERATE: "中",
  ERGO_RISK_HIGH: "高",
  ERGO_RISK_CRITICAL: "严重",
}

export const ERGO_ASSESS_STATUS_LABEL: Record<string, string> = {
  ERGO_ASSESS_OPEN: "开放",
  ERGO_ASSESS_CLOSED: "已闭环",
}

// ── 浏览器端请求（只带 Admin 会话 Cookie，鉴权在代理路由服务端完成） ──

export class IeApiError extends Error {
  status: number
  payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "IeApiError"
    this.status = status
    this.payload = payload
  }
}

async function ieFetch<T>(path: string, init?: RequestInit): Promise<T> {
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
    throw new IeApiError(message, res.status, body)
  }
  return (body ?? {}) as T
}

function buildQuery(query: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ""
}

export function listIeLines(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IeLineList>(`/admin/ie/lines${buildQuery(query)}`)
}

export function getIeLine(lineId: string) {
  return ieFetch<IeLineDetail>(`/admin/ie/lines/${encodeURIComponent(lineId)}`)
}

export function getIeLineBalance(lineId: string) {
  return ieFetch<IeLineBalanceData>(
    `/admin/ie/lines/${encodeURIComponent(lineId)}/balance`
  )
}

export function saveIeLine(payload: Record<string, unknown>) {
  return ieFetch<IeLineSaveResult>(`/admin/ie/lines`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function getIeOee(
  facilityId: string,
  query: Record<string, string | number | undefined> = {}
) {
  return ieFetch<IeOeeData>(
    `/admin/ie/facilities/${encodeURIComponent(facilityId)}/oee${buildQuery(query)}`
  )
}

export function getIeUtilization(
  facilityId: string,
  query: Record<string, string | number | undefined> = {}
) {
  return ieFetch<IeUtilizationData>(
    `/admin/ie/facilities/${encodeURIComponent(facilityId)}/utilization${buildQuery(query)}`
  )
}

export function getIeLaborEfficiency(
  productId: string,
  query: Record<string, string | number | undefined> = {}
) {
  return ieFetch<IeLaborEfficiencyData>(
    `/admin/ie/products/${encodeURIComponent(productId)}/labor-efficiency${buildQuery(query)}`
  )
}

export function listIeCostVariances(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IeCostVarianceList>(`/admin/ie/cost-variances${buildQuery(query)}`)
}

export function listIePokaYokes(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IePokaYokeList>(`/admin/ie/poka-yokes${buildQuery(query)}`)
}

export function listIeInspections(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IeInspectionList>(`/admin/ie/inspections${buildQuery(query)}`)
}

export function listIeDowntime(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IeDowntimeList>(`/admin/ie/downtime${buildQuery(query)}`)
}

export function listIeErgoAssessments(query: Record<string, string | number | undefined> = {}) {
  return ieFetch<IeErgoAssessmentList>(`/admin/ie/ergo-assessments${buildQuery(query)}`)
}

export function saveIeErgoAssessment(payload: Record<string, unknown>) {
  return ieFetch<Record<string, unknown>>(`/admin/ie/ergo-assessments`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

// ── 格式化工具 ──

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

export function formatMoney(value?: number | null): string {
  if (value === undefined || value === null) {
    return "-"
  }
  const num = Number(value)
  if (Number.isNaN(num)) {
    return String(value)
  }
  return num.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 近 N 天窗口：返回 OFBiz 口径 yyyy-MM-ddTHH:mm（本机时区，后端按 Asia/Shanghai 解析）。 */
export function recentWindow(days: number): { windowFrom: string; windowThru: string } {
  const fmt = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return {
    windowFrom: fmt(new Date(Date.now() - days * 24 * 60 * 60 * 1000)),
    windowThru: fmt(new Date()),
  }
}
