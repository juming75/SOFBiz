/**
 * ONB-1 审核台 Admin BFF 请求封装（仅浏览器端使用）。
 * 同源前缀 /admin/onboarding，统一信封 { code, message, httpResponseStatus, data }：
 * code === 0 取 data，否则抛 OnbApiError 并由页面按 code 做分支提示。
 * 仅携带管理端会话 Cookie（credentials: include），不拼装任何鉴权头。
 */

import type {
  OnbApplicationDetail,
  OnbApplicationListData,
  OnbConfigData,
} from "./types"

const ONB_BASE = "/admin/onboarding"

/** 业务错误：保留业务码与 HTTP 状态，供 40311/40433/40916/42259/50001 分支处理 */
export class OnbApiError extends Error {
  code: number | string
  httpStatus: number

  constructor(message: string, code: number | string, httpStatus: number) {
    super(message)
    this.name = "OnbApiError"
    this.code = code
    this.httpStatus = httpStatus
  }
}

interface EnvelopeBody {
  code?: number | string
  message?: unknown
  httpResponseStatus?: number
  data?: unknown
}

/** 统一请求：解析信封；code===0 返回 data，其余抛 OnbApiError */
export async function onbFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      credentials: "include",
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    })
  } catch {
    throw new OnbApiError("网络异常，无法连接审核服务，请稍后重试", "NETWORK", 0)
  }

  const text = await res.text()
  let body: EnvelopeBody | null = null
  if (text) {
    try {
      body = JSON.parse(text) as EnvelopeBody
    } catch {
      body = null
    }
  }

  if (body && typeof body === "object" && "code" in body && body.code !== undefined) {
    if (body.code === 0) {
      return (body.data ?? null) as T
    }
    const message =
      typeof body.message === "string" && body.message.trim()
        ? body.message
        : `请求失败（业务码 ${String(body.code)}）`
    throw new OnbApiError(
      message,
      body.code,
      typeof body.httpResponseStatus === "number" ? body.httpResponseStatus : res.status
    )
  }

  // 非信封错误体（如网关/会话失效返回的 Medusa 默认错误）
  if (!res.ok) {
    const rawMessage =
      body && typeof body.message === "string" && body.message.trim()
        ? body.message
        : `请求失败 (${res.status})`
    throw new OnbApiError(rawMessage, res.status, res.status)
  }

  return (body ?? null) as T
}

export interface ListApplicationsParams {
  status?: string
  storeType?: string
  keyword?: string
  page?: number
  pageSize?: number
}

/** GET /admin/onboarding/applications */
export async function listApplications(
  params: ListApplicationsParams
): Promise<OnbApplicationListData> {
  const query = new URLSearchParams()
  if (params.status) query.set("status", params.status)
  if (params.storeType) query.set("storeType", params.storeType)
  const keyword = params.keyword?.trim()
  if (keyword) query.set("keyword", keyword)
  query.set("page", String(params.page ?? 1))
  query.set("pageSize", String(params.pageSize ?? 20))
  const data = await onbFetch<OnbApplicationListData>(
    `${ONB_BASE}/applications?${query.toString()}`
  )
  // 容错：BFF 异常情况下可能缺字段，统一补齐避免页面崩溃
  return {
    applications: Array.isArray(data?.applications) ? data.applications : [],
    total: typeof data?.total === "number" ? data.total : 0,
    page: typeof data?.page === "number" ? data.page : (params.page ?? 1),
    pageSize: typeof data?.pageSize === "number" ? data.pageSize : (params.pageSize ?? 20),
  }
}

/** GET /admin/onboarding/applications/{applicationNo} */
export async function getApplication(
  applicationNo: string
): Promise<OnbApplicationDetail> {
  const data = await onbFetch<{ application: OnbApplicationDetail }>(
    `${ONB_BASE}/applications/${encodeURIComponent(applicationNo)}`
  )
  if (!data || !data.application) {
    throw new OnbApiError("审核详情响应缺少 application 字段", "BAD_RESPONSE", 200)
  }
  return data.application
}

/** GET /admin/onboarding/config（队列页暂不依赖，保留给后续类目/协议配置化） */
export async function getOnboardingConfig(): Promise<OnbConfigData> {
  return onbFetch<OnbConfigData>(`${ONB_BASE}/config`)
}

export type ReviewActionKind =
  | "accept"
  | "supplement-request"
  | "approve"
  | "reject"
  | "provision-retry"

/** 审核动作统一入口；成功后页面自行重新拉取详情 */
export async function postReviewAction(
  applicationNo: string,
  action: ReviewActionKind,
  body: Record<string, unknown> = {}
): Promise<void> {
  await onbFetch<unknown>(
    `${ONB_BASE}/applications/${encodeURIComponent(applicationNo)}/${action}`,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  )
}

export async function acceptApplication(
  applicationNo: string,
  comment?: string
): Promise<void> {
  const trimmed = comment?.trim()
  await postReviewAction(applicationNo, "accept", trimmed ? { comment: trimmed } : {})
}

export async function requestSupplement(
  applicationNo: string,
  comment: string
): Promise<void> {
  await postReviewAction(applicationNo, "supplement-request", { comment })
}

export async function approveApplication(
  applicationNo: string,
  comment?: string
): Promise<void> {
  const trimmed = comment?.trim()
  await postReviewAction(applicationNo, "approve", trimmed ? { comment: trimmed } : {})
}

export async function rejectApplication(
  applicationNo: string,
  comment: string
): Promise<void> {
  await postReviewAction(applicationNo, "reject", { comment })
}

export async function retryProvision(applicationNo: string): Promise<void> {
  await postReviewAction(applicationNo, "provision-retry", {})
}

/** 兼容 OFBiz 时间字符串（"2026-12-30 10:00:00.0"）与 ISO 8601 的解析 */
function parseDate(value?: string | number | Date | null): Date | null {
  if (value === null || value === undefined || value === "") return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === "number") {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)
    ? value.replace(" ", "T")
    : value
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 完整时间：YYYY-MM-DD HH:mm:ss（24 小时制） */
export function formatDateTime(value?: string | number | Date | null): string {
  const d = parseDate(value)
  if (!d) return value ? String(value) : "-"
  const pad = (n: number) => String(n).padStart(2, "0")
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

/** 仅日期：YYYY-MM-DD */
export function formatDate(value?: string | number | Date | null): string {
  const d = parseDate(value)
  if (!d) return value ? String(value) : "-"
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 资质文件大小：B / KB / MB 自适应 */
export function formatFileSize(size?: number | string | null): string {
  if (size === null || size === undefined || size === "") return "-"
  const bytes = typeof size === "number" ? size : Number(size)
  if (!Number.isFinite(bytes) || bytes < 0) return "-"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
