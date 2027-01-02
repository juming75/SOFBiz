import type { SofbizRole } from "./auth-roles"
import { getOfbizServiceToken } from "./live/ofbiz-token"

/**
 * 服务端调用 OFBiz 统一登录 / 一次性换票（不经浏览器直连）。
 * 基址读取服务端环境变量 OFBIZ_REST_BASE（如 http://127.0.0.1:8089/rest/carpai）。
 */
function baseUrl(): string {
  return (process.env.OFBIZ_REST_BASE ?? "http://127.0.0.1:8089/rest/carpai").replace(/\/+$/, "")
}

interface Envelope<T> {
  code: number
  message?: string
  httpResponseStatus?: number
  data?: T
}

export interface OfbizUnifiedLoginData {
  userLoginId: string
  partyId?: string
  displayName?: string
  roleTypeId: SofbizRole
  /** Phase 4 彻底版：用户当前生效的全部 SecurityGroup groupId 列表（用于 FACTORY 选 ERP 模块落点）。 */
  securityGroups?: string[]
  identityId?: string
  ssoTicket: string
  expiresIn: number
}

export type OfbizLoginOutcome =
  | { ok: true; data: OfbizUnifiedLoginData }
  | { ok: false; definitive: boolean; message: string; code?: number; status?: number }

/** 账号密码登录 OFBiz 并解析业务角色；网络异常返回 definitive=false 以便回退商城客户登录。 */
export async function ofbizUnifiedLogin(
  identifier: string,
  password: string
): Promise<OfbizLoginOutcome> {
  try {
    const response = await fetch(`${baseUrl()}/auth/unified-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ identifier, password }),
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as Envelope<OfbizUnifiedLoginData> | null
    if (!payload) {
      return { ok: false, definitive: false, message: "OFBiz 统一登录响应异常", status: response.status }
    }
    if (payload.code === 0 && payload.data) {
      return { ok: true, data: payload.data }
    }
    // 40105=账号或密码错误；40303=账号未分配业务角色/已禁用；其余（含 5xx）视为不可用，回退客户登录
    const definitive = payload.code === 40303
    return {
      ok: false,
      definitive,
      message: payload.message ?? "登录失败",
      code: payload.code,
      status: response.status,
    }
  } catch {
    return { ok: false, definitive: false, message: "OFBiz 登录服务不可用" }
  }
}

/** 一次性换票换取 OFBiz 短期用户令牌；失败返回 null（不阻断会话建立）。 */
export async function ofbizSsoExchange(ticket: string): Promise<string | null> {
  if (!ticket) return null
  try {
    const response = await fetch(`${baseUrl()}/auth/sso-exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ticket }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as Envelope<{ token?: string }> | null
    if (payload?.code === 0 && typeof payload.data?.token === "string") {
      return payload.data.token
    }
    return null
  } catch {
    return null
  }
}

export type OfbizIssueSsoTicketOutcome =
  | {
      ok: true
      ticket: string
      userLoginId: string
      roleTypeId?: SofbizRole
      partyId?: string | null
    }
  | { ok: false; code?: number; status?: number; message: string }

/**
 * Phase 2 统一登录收敛：Storefront 已通过签名 Cookie 校验统一会话后，
 * 用服务账号令牌向 OFBiz 补签一次性换票（60s 单次消费），供 Medusa Admin SSO 回调兑换会话。
 */
export async function ofbizIssueSsoTicket(
  userLoginId: string
): Promise<OfbizIssueSsoTicketOutcome> {
  if (!userLoginId) {
    return { ok: false, message: "缺少统一会话用户标识" }
  }
  try {
    const token = await getOfbizServiceToken()
    if (!token) {
      return { ok: false, message: "OFBiz 服务令牌不可用（检查 OFBIZ_REST_USER/OFBIZ_REST_PASSWORD 或 OFBIZ_SERVICE_TOKEN）" }
    }
    const response = await fetch(`${baseUrl()}/auth/sso-ticket`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ userLoginId }),
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as
      | Envelope<{ ssoTicket?: string; userLoginId?: string; roleTypeId?: SofbizRole; partyId?: string }>
      | null
    if (payload?.code === 0 && typeof payload.data?.ssoTicket === "string" && payload.data.ssoTicket) {
      return {
        ok: true,
        ticket: payload.data.ssoTicket,
        userLoginId: payload.data.userLoginId ?? userLoginId,
        roleTypeId: payload.data.roleTypeId,
        partyId: payload.data.partyId ?? null,
      }
    }
    return {
      ok: false,
      code: payload?.code,
      status: response.status,
      message: payload?.message ?? "OFBiz 补签换票失败",
    }
  } catch {
    return { ok: false, message: "OFBiz 补签换票服务不可用" }
  }
}

/**
 * OFBiz Web 会话换票入口：/sso/control/login?ticket=...&next=/webtools/control/main。
 * 浏览器直接跳转即可建立 JSESSIONID，无需二次输入口令（Phase 2 统一入口收敛）。
 */
function webBaseUrl(): string {
  const explicit = process.env.OFBIZ_WEB_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, "")
  const webtools = process.env.OFBIZ_WEBTOOLS_URL?.trim()
  if (webtools) {
    const index = webtools.indexOf("/webtools")
    if (index > 0) return webtools.slice(0, index)
  }
  return "http://127.0.0.1:8089"
}

export function ofbizSsoEntryUrl(
  ticket: string | null | undefined,
  next = "/webtools/control/main"
): string | null {
  if (!ticket) return null
  return `${webBaseUrl()}/sso/control/login?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(next)}`
}
