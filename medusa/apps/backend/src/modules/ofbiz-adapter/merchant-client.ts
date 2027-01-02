import { OfbizApiError } from "./client"
import type {
  MerchantApplicationDetailEnvelopeData,
  MerchantApplicationEnvelopeData,
  MerchantApplicationListEnvelopeData,
  MerchantCallResult,
  MerchantProvisionEnvelopeData,
  MerchantQualificationEnvelopeData,
  MerchantQualificationListEnvelopeData,
  MerchantReviewQueueEnvelopeData,
  MyApplicationsQuery,
  OnboardingConfig,
  OfbizEnvelope,
  QualificationRegisterRequest,
  ReviewActionRequest,
  ReviewQueueQuery,
  SaveApplicationRequest,
} from "./merchant-onboarding-types"

/**
 * ONB-1 凭据作用域的 OFBiz 商家入驻客户端（S5 BFF）。
 *
 * 与通用 {@link OfbizClient} 的关键差异：OFBiz 从 JWT 的 userLogin 取操作人，
 * 并对申请归属（申请人）/审核员组（CARPAI_ONB_REVIEWER）做鉴权，因此
 * 申请人面与审核面必须使用各自凭据换票，不能用单一服务账号调全部接口。
 * 每个 surface 持有独立的 Bearer 缓存与单飞换票。
 */
export type MerchantSurface = "applicant" | "reviewer"

const REQUEST_TIMEOUT_MS = 15_000
const PROVISION_TIMEOUT_MS = 20_000
const RETRY_DELAYS_MS = [250, 750]

interface MerchantRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  path: string
  body?: unknown
  timeoutMs?: number
}

function buildQuery(query: Record<string, unknown> | undefined): string {
  const search = new URLSearchParams()
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        search.set(key, String(value))
      }
    }
  }
  const queryString = search.toString()
  return queryString ? `?${queryString}` : ""
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class MerchantOnboardingClient {
  private readonly surface: MerchantSurface
  private token: { value: string; expiresAt: number } | null = null
  /** 冷启动/过期瞬间的并发请求共享同一次换票。 */
  private tokenInflight: Promise<string> | null = null

  constructor(surface: MerchantSurface) {
    this.surface = surface
  }

  private get baseUrl(): string {
    const url = process.env.OFBIZ_REST_URL
    if (!url) {
      throw new OfbizApiError(50001, "OFBIZ_REST_URL is not configured", 500)
    }
    return url.replace(/\/+$/, "")
  }

  /**
   * applicant 优先 OFBIZ_ONB_APPLICANT_*，缺失回退通用 OFBIZ_REST_*；
   * reviewer 同理。本地演示账号为 carpai_applicant / carpai_reviewer。
   */
  private resolveCredentials(): { user: string; password: string } {
    const prefix = this.surface === "applicant" ? "OFBIZ_ONB_APPLICANT" : "OFBIZ_ONB_REVIEWER"
    const scopedUser = process.env[`${prefix}_USER`]
    const scopedPassword = process.env[`${prefix}_PASSWORD`]
    const user = scopedUser || process.env.OFBIZ_REST_USER
    const password = scopedPassword || process.env.OFBIZ_REST_PASSWORD
    if (!user || !password) {
      throw new OfbizApiError(
        50001,
        `OFBIZ ONB ${this.surface} credentials are not configured (${prefix}_USER/PASSWORD or OFBIZ_REST_USER/PASSWORD)`,
        500
      )
    }
    return { user, password }
  }

  private basicAuthHeader(): string {
    const { user, password } = this.resolveCredentials()
    return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`
  }

  private async getAccessToken(force: boolean): Promise<string> {
    if (!force && this.token && this.token.expiresAt - 60_000 > Date.now()) {
      return this.token.value
    }
    if (!force && this.tokenInflight) {
      return this.tokenInflight
    }
    const inflight = this.fetchAccessToken()
    if (!force) {
      this.tokenInflight = inflight
      try {
        return await inflight
      } finally {
        this.tokenInflight = null
      }
    }
    return inflight
  }

  private async fetchAccessToken(): Promise<string> {
    const response = await fetch(`${this.baseUrl}/auth/carpai/token`, {
      method: "POST",
      headers: {
        Authorization: this.basicAuthHeader(),
        Accept: "application/json",
        "Accept-Language": "zh-CN",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const payload = (await response.json().catch(() => null)) as
      | (OfbizEnvelope<{ access_token?: string; expires_in?: number | string }> & {
          access_token?: string
        })
      | { access_token?: string; expires_in?: number | string }
      | null
    const data =
      payload && typeof payload === "object" && "data" in payload
        ? (payload as OfbizEnvelope<{ access_token?: string; expires_in?: number | string }>).data
        : (payload as { access_token?: string; expires_in?: number | string } | null)
    const accessToken = data?.access_token
    if (!response.ok || !accessToken) {
      throw new OfbizApiError(50001, "OFBIZ token response missing access_token", response.status || 502)
    }
    const expiresIn = Number(data?.expires_in ?? 1800)
    this.token = {
      value: accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
    }
    return this.token.value
  }

  private finalize<T>(payload: unknown, httpStatus: number): MerchantCallResult<T> {
    if (payload && typeof payload === "object" && typeof (payload as { code?: unknown }).code === "number") {
      const envelope = payload as OfbizEnvelope<T>
      if (envelope.code === 0 && httpStatus >= 200 && httpStatus < 300) {
        return { httpStatus, envelope }
      }
      throw new OfbizApiError(
        envelope.code,
        envelope.message ?? "OFBiz business error",
        httpStatus >= 400 && httpStatus < 600 ? httpStatus : 502
      )
    }
    if (httpStatus >= 200 && httpStatus < 300) {
      return {
        httpStatus,
        envelope: { code: 0, message: "ok", httpResponseStatus: httpStatus, data: payload as T },
      }
    }
    let message = `OFBiz request failed with status ${httpStatus}`
    if (payload && typeof payload === "object") {
      const upstreamMessage = (payload as { message?: unknown }).message
      if (typeof upstreamMessage === "string" && upstreamMessage) {
        message = upstreamMessage
      }
    }
    throw new OfbizApiError(httpStatus, message, httpStatus)
  }

  private async request<T>({
    method = "GET",
    path,
    body,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: MerchantRequestOptions): Promise<MerchantCallResult<T>> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Accept-Language": "zh-CN",
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json"
    }

    let attempt = 0
    let authRetried = false
    while (true) {
      headers.Authorization = `Bearer ${await this.getAccessToken(false)}`
      try {
        const response = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (response.status === 401 && !authRetried) {
          authRetried = true
          await this.getAccessToken(true)
          continue
        }
        const payload = await response.json().catch(() => null)
        if (response.status >= 500 && attempt < RETRY_DELAYS_MS.length) {
          await delay(RETRY_DELAYS_MS[attempt])
          attempt += 1
          continue
        }
        return this.finalize<T>(payload, response.status)
      } catch (error) {
        if (error instanceof OfbizApiError) {
          throw error
        }
        if (attempt < RETRY_DELAYS_MS.length) {
          await delay(RETRY_DELAYS_MS[attempt])
          attempt += 1
          continue
        }
        throw error instanceof Error ? error : new OfbizApiError(50001, "OFBiz request failed", 502)
      }
    }
  }

  // ── 申请人面（/carpai/merchant/*，除 review 外） ──

  getConfig(): Promise<MerchantCallResult<OnboardingConfig>> {
    return this.request<OnboardingConfig>({
      path: "/carpai/merchant/onboarding/config",
    })
  }

  createApplication(
    body: SaveApplicationRequest
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: "/carpai/merchant/applications",
      body,
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }

  listMyApplications(
    query: MyApplicationsQuery = {}
  ): Promise<MerchantCallResult<MerchantApplicationListEnvelopeData>> {
    return this.request<MerchantApplicationListEnvelopeData>({
      path: `/carpai/merchant/applications/mine${buildQuery(query as Record<string, unknown>)}`,
    })
  }

  getApplication(
    applicationNo: string
  ): Promise<MerchantCallResult<MerchantApplicationDetailEnvelopeData>> {
    return this.request<MerchantApplicationDetailEnvelopeData>({
      path: `/carpai/merchant/applications/${encodeURIComponent(applicationNo)}`,
    })
  }

  updateApplication(
    applicationNo: string,
    body: SaveApplicationRequest
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "PUT",
      path: `/carpai/merchant/applications/${encodeURIComponent(applicationNo)}`,
      body,
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }

  submitApplication(
    applicationNo: string
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/applications/${encodeURIComponent(applicationNo)}/submit`,
      body: {},
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }

  resubmitSupplement(
    applicationNo: string,
    body: SaveApplicationRequest = {}
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/applications/${encodeURIComponent(applicationNo)}/supplement`,
      body,
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }

  registerQualification(
    body: QualificationRegisterRequest
  ): Promise<MerchantCallResult<MerchantQualificationEnvelopeData>> {
    return this.request<MerchantQualificationEnvelopeData>({
      method: "POST",
      path: "/carpai/merchant/qualifications",
      body,
    })
  }

  listQualifications(
    applicationNo: string
  ): Promise<MerchantCallResult<MerchantQualificationListEnvelopeData>> {
    return this.request<MerchantQualificationListEnvelopeData>({
      path: `/carpai/merchant/applications/${encodeURIComponent(applicationNo)}/qualifications`,
    })
  }

  // ── 审核面（/carpai/merchant/review/*，仅 CARPAI_ONB_REVIEWER/FULLADMIN） ──

  listReviewQueue(
    query: ReviewQueueQuery = {}
  ): Promise<MerchantCallResult<MerchantReviewQueueEnvelopeData>> {
    return this.request<MerchantReviewQueueEnvelopeData>({
      path: `/carpai/merchant/review/applications${buildQuery(query as Record<string, unknown>)}`,
    })
  }

  getReviewDetail(
    applicationNo: string
  ): Promise<MerchantCallResult<MerchantApplicationDetailEnvelopeData>> {
    return this.request<MerchantApplicationDetailEnvelopeData>({
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}`,
    })
  }

  accept(
    applicationNo: string,
    body: ReviewActionRequest = {}
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}/accept`,
      body,
    })
  }

  requestSupplement(
    applicationNo: string,
    body: ReviewActionRequest
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}/supplement-request`,
      body,
    })
  }

  approve(
    applicationNo: string,
    body: ReviewActionRequest = {}
  ): Promise<MerchantCallResult<MerchantProvisionEnvelopeData>> {
    return this.request<MerchantProvisionEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}/approve`,
      body,
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }

  reject(
    applicationNo: string,
    body: ReviewActionRequest
  ): Promise<MerchantCallResult<MerchantApplicationEnvelopeData>> {
    return this.request<MerchantApplicationEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}/reject`,
      body,
    })
  }

  retryProvision(
    applicationNo: string
  ): Promise<MerchantCallResult<MerchantProvisionEnvelopeData>> {
    return this.request<MerchantProvisionEnvelopeData>({
      method: "POST",
      path: `/carpai/merchant/review/applications/${encodeURIComponent(applicationNo)}/provision-retry`,
      body: {},
      timeoutMs: PROVISION_TIMEOUT_MS,
    })
  }
}

const clients = new Map<MerchantSurface, MerchantOnboardingClient>()

/** 获取按 surface 缓存的凭据作用域客户端（applicant / reviewer 各一单例）。 */
export function getMerchantOnboardingClient(surface: MerchantSurface): MerchantOnboardingClient {
  let client = clients.get(surface)
  if (!client) {
    client = new MerchantOnboardingClient(surface)
    clients.set(surface, client)
  }
  return client
}
