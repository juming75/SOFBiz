import type { SofbizRole } from "./auth-roles"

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
