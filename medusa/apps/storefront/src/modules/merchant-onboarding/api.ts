"use server"

/**
 * ONB-1 商家入驻数据访问层（Server Actions）。
 *
 * 浏览器/服务端统一调用 Medusa BFF 的同源 Store API 前缀 `/store/onboarding/*`，
 * 由 BFF 再代理 OFBiz 权威服务；本文件不直接访问 8089。
 *
 * 鉴权透传：
 * - OFBiz 账号（如 carpai_applicant）登录后，短期 OFBiz JWT 保存在 HttpOnly
 *   统一会话 sofbiz_session 内，这里取出后以 Authorization: Bearer 透传；
 * - 兼容 Medusa 客户登录态 sofbiz_auth_token（同样以 Bearer 透传）。
 * 浏览器组件只调用本文件导出的 Action，不接触任何令牌。
 */

import { MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "@/lib/config"
import { getAuthToken } from "@/lib/auth"
import { getUnifiedSession } from "@/lib/unified-session"
import { FALLBACK_CONFIG } from "./domain"
import {
  OnbApiError,
  type OnbActionResult,
  type OnbApplication,
  type OnbConfig,
  type OnbEnvelope,
  type OnbQualification,
  type RegisterQualificationRequest,
  type SaveApplicationRequest,
} from "./types"

const BASE_PATH = "/store/onboarding"
const REQUEST_TIMEOUT_MS = 15_000

/** 组装鉴权头：优先 OFBiz 统一会话令牌，其次 Medusa 客户 JWT。 */
async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  }
  if (MEDUSA_PUBLISHABLE_KEY) {
    headers["x-publishable-api-key"] = MEDUSA_PUBLISHABLE_KEY
  }
  const unified = await getUnifiedSession()
  if (unified?.ofbizToken) {
    headers.Authorization = `Bearer ${unified.ofbizToken}`
    return headers
  }
  const medusaToken = await getAuthToken()
  if (medusaToken) {
    headers.Authorization = `Bearer ${medusaToken}`
  }
  return headers
}

/**
 * 统一请求：解析 { code, message, httpResponseStatus, data } 信封。
 * HTTP 非 2xx 或 code !== 0 时抛出 OnbApiError，由 runAction 归一化。
 */
async function onbRequest<T>(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${MEDUSA_BACKEND_URL}${BASE_PATH}${path}`, {
      method,
      headers: await buildAuthHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new OnbApiError(50001, "无法连接入驻服务，请确认 Medusa BFF 已启动后重试", 0)
  }

  const rawText = await response.text()
  let envelope: OnbEnvelope<T> | null = null
  if (rawText) {
    try {
      envelope = JSON.parse(rawText) as OnbEnvelope<T>
    } catch {
      envelope = null
    }
  }

  if (!response.ok || !envelope || typeof envelope.code !== "number") {
    const message =
      envelope?.message ||
      (rawText ? `入驻服务响应异常（HTTP ${response.status}）` : `入驻服务暂不可用（HTTP ${response.status}）`)
    const code = envelope?.code ?? (response.status === 403 ? 40311 : response.status === 404 ? 40433 : 50001)
    throw new OnbApiError(code, message, response.status)
  }

  if (envelope.code !== 0) {
    throw new OnbApiError(
      envelope.code,
      envelope.message || "入驻服务返回业务错误",
      envelope.httpResponseStatus ?? response.status
    )
  }
  return envelope.data as T
}

/** 把 OnbApiError/未知异常归一化为 Action 结果联合，保证错误码可到浏览器。 */
async function runAction<T>(task: () => Promise<T>): Promise<OnbActionResult<T>> {
  try {
    return { ok: true, data: await task() }
  } catch (error) {
    if (error instanceof OnbApiError) {
      return {
        ok: false,
        code: error.code,
        message: error.message,
        httpStatus: error.httpStatus,
      }
    }
    const message = error instanceof Error ? error.message : "操作失败，请稍后重试"
    return { ok: false, code: 50001, message, httpStatus: 0 }
  }
}

/* ---------------------------------- 配置 ---------------------------------- */

/** 公开招商配置；BFF 不可用时返回内置兜底配置，保证 /sell 首屏可打开。 */
export async function getOnboardingConfig(): Promise<OnbConfig> {
  try {
    const data = await onbRequest<OnbConfig>("GET", "/config")
    return {
      storeTypes: data.storeTypes?.length ? data.storeTypes : FALLBACK_CONFIG.storeTypes,
      qualTypes: data.qualTypes?.length ? data.qualTypes : FALLBACK_CONFIG.qualTypes,
      categoryPresets: data.categoryPresets?.length
        ? data.categoryPresets
        : FALLBACK_CONFIG.categoryPresets,
      agreement: data.agreement ?? FALLBACK_CONFIG.agreement,
      feeNote: data.feeNote ?? FALLBACK_CONFIG.feeNote,
      processSteps: data.processSteps?.length ? data.processSteps : FALLBACK_CONFIG.processSteps,
    }
  } catch {
    return FALLBACK_CONFIG
  }
}

/* --------------------------------- 申请单 --------------------------------- */

/** 我的申请列表（列表字段由后端掩码）。 */
export async function listMyApplications(): Promise<OnbActionResult<OnbApplication[]>> {
  return runAction(async () => {
    const data = await onbRequest<{ applications?: OnbApplication[] }>(
      "GET",
      "/applications/mine"
    )
    return data.applications ?? []
  })
}

/** 申请详情（含 categories / qualifications / logs）。 */
export async function getApplication(
  applicationNo: string
): Promise<OnbActionResult<OnbApplication>> {
  const no = encodeURIComponent(applicationNo.trim())
  return runAction(async () => {
    const data = await onbRequest<{ application: OnbApplication }>(
      "GET",
      `/applications/${no}`
    )
    return data.application
  })
}

/** 创建申请（默认保存为 DRAFT 草稿；提交由 submitApplication 完成）。 */
export async function createApplication(
  body: SaveApplicationRequest
): Promise<OnbActionResult<OnbApplication>> {
  return runAction(async () => {
    const data = await onbRequest<{ application: OnbApplication }>(
      "POST",
      "/applications",
      body
    )
    return data.application
  })
}

/** 更新草稿/申请内容（PUT 全量保存语义由后端按字段处理）。 */
export async function updateApplication(
  applicationNo: string,
  body: SaveApplicationRequest
): Promise<OnbActionResult<OnbApplication>> {
  const no = encodeURIComponent(applicationNo.trim())
  return runAction(async () => {
    const data = await onbRequest<{ application: OnbApplication }>(
      "PUT",
      `/applications/${no}`,
      body
    )
    return data.application
  })
}

/** 提交申请：DRAFT → SUBMITTED，后端执行提交级强校验。 */
export async function submitApplication(
  applicationNo: string
): Promise<OnbActionResult<OnbApplication>> {
  const no = encodeURIComponent(applicationNo.trim())
  return runAction(async () => {
    const data = await onbRequest<{ application: OnbApplication }>(
      "POST",
      `/applications/${no}/submit`,
      {}
    )
    return data.application
  })
}

/** SUPPLEMENT 状态下补正并重新提交：SUPPLEMENT → SUBMITTED。 */
export async function supplementApplication(
  applicationNo: string,
  body: SaveApplicationRequest
): Promise<OnbActionResult<OnbApplication>> {
  const no = encodeURIComponent(applicationNo.trim())
  return runAction(async () => {
    const data = await onbRequest<{ application: OnbApplication }>(
      "POST",
      `/applications/${no}/supplement`,
      body
    )
    return data.application
  })
}

/* --------------------------------- 资质材料 -------------------------------- */

/** 登记资质元数据（ONB-1 不接收文件流，仅文件名/类型/大小）。 */
export async function registerQualification(
  body: RegisterQualificationRequest
): Promise<OnbActionResult<OnbQualification>> {
  return runAction(async () => {
    const data = await onbRequest<{ qualification: OnbQualification }>(
      "POST",
      "/qualifications",
      body
    )
    return data.qualification
  })
}

/** 查询申请已登记资质列表。 */
export async function listQualifications(
  applicationNo: string
): Promise<OnbActionResult<OnbQualification[]>> {
  const no = encodeURIComponent(applicationNo.trim())
  return runAction(async () => {
    const data = await onbRequest<{ qualifications?: OnbQualification[] }>(
      "GET",
      `/applications/${no}/qualifications`
    )
    return data.qualifications ?? []
  })
}
