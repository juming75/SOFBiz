import { randomBytes } from "crypto"
import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityProviderService,
} from "@medusajs/framework/types"
import {
  AbstractAuthModuleProvider,
  MedusaError,
} from "@medusajs/framework/utils"

type SofbizAuthOptions = {
  /** SOFBiz 统一登录页地址，例如 http://127.0.0.1:8123/login */
  unifiedLoginUrl: string
  /** Storefront 统一会话转交路由路径，默认 /auth/sso/medusa */
  storefrontSsoPath?: string
  /** OFBiz carpai REST 基址，例如 http://127.0.0.1:8089/rest/carpai */
  ofbizRestBase: string
  /** Medusa 管理端回调白名单 origin（如 http://127.0.0.1:9000） */
  allowedCallbackOrigins: string[]
  /** OAuth state 有效期（秒），默认 300 */
  stateTtlSeconds?: number
}

type SofbizState = {
  callback_url: string
}

type OfbizEnvelope<T> = {
  code: number
  message?: string
  data?: T
}

type OfbizExchangeData = {
  userLoginId?: string
  roleTypeId?: string
  partyId?: string
  medusaUserId?: string
}

const ADMIN_LOGIN_PATH = "/app/login"
const ADMIN_ALLOWED_ROLES = new Set(["MERCHANT", "FACTORY"])

/**
 * SOFBiz 统一登录（Medusa Admin SSO，redirect flow）。
 *
 * 流程（Medusa 2.23 dashboard 内置登录页仅渲染 redirect provider 的 SSO 按钮）：
 * 1. POST /auth/user/sofbiz { callback_url } → { location }：本服务生成一次性 state（存 cache，含回调地址），
 *    location 指向 Storefront 统一登录页 /login?redirect=/auth/sso/medusa?state=...&callback=...；
 * 2. 用户在 SOFBiz 统一登录页完成账号认证，Storefront 以签名会话向 OFBiz 补签一次性换票，
 *    再 302 回 Medusa 回调地址 `/app/login?auth_provider=sofbiz&code=<ticket>&state=<state>`；
 * 3. dashboard 调 GET /auth/user/sofbiz/callback → 本服务校验 state，用 ticket 调 OFBiz 一次性换票，
 *    仅放行 MERCHANT/FACTORY 角色，并要求该 OFBiz 账号已由管理员绑定到 Medusa 用户（provider_identity
 *    provider=sofbiz）；未绑定拒绝，不自动创建管理员账号。
 */
class SofbizAuthService extends AbstractAuthModuleProvider {
  static identifier = "sofbiz"
  static DISPLAY_NAME = "SOFBiz 统一登录"

  private config_: SofbizAuthOptions

  static validateOptions(options: Record<string, any>) {
    if (!options.unifiedLoginUrl) {
      throw new Error("SOFBiz unifiedLoginUrl is required")
    }
    if (!options.ofbizRestBase) {
      throw new Error("SOFBiz ofbizRestBase is required")
    }
    if (
      !Array.isArray(options.allowedCallbackOrigins) ||
      options.allowedCallbackOrigins.length === 0
    ) {
      throw new Error("SOFBiz allowedCallbackOrigins is required")
    }
  }

  constructor(...args: any[]) {
    // @ts-ignore 与内置 provider 保持一致的构造方式
    super(...args)
    this.config_ = args[1] ?? ({} as SofbizAuthOptions)
  }

  async register(): Promise<AuthenticationResponse> {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "SOFBiz 统一登录账号由 OFBiz 统一账号体系管理，不支持在商户后台单独注册"
    )
  }

  async authenticate(
    data: AuthenticationInput,
    authIdentityService: AuthIdentityProviderService
  ): Promise<AuthenticationResponse> {
    const body = (data.body ?? {}) as Record<string, any>
    const callbackUrl =
      typeof body.callback_url === "string" ? body.callback_url.trim() : ""
    if (!this.isAllowedCallback(callbackUrl)) {
      return {
        success: false,
        error: "回调地址不在白名单内，请从 SOFBiz 商户后台登录页发起登录",
      }
    }

    const stateKey = randomBytes(32).toString("hex")
    await authIdentityService.setState(
      stateKey,
      { callback_url: callbackUrl } satisfies SofbizState,
      this.config_.stateTtlSeconds ?? 300
    )

    const ssoPath = this.config_.storefrontSsoPath || "/auth/sso/medusa"
    const handoffTarget = `${ssoPath}?state=${encodeURIComponent(stateKey)}&callback=${encodeURIComponent(callbackUrl)}`
    let location: string
    try {
      const loginUrl = new URL(this.config_.unifiedLoginUrl)
      loginUrl.searchParams.set("redirect", handoffTarget)
      location = loginUrl.toString()
    } catch {
      return { success: false, error: "SOFBiz 统一登录地址配置非法" }
    }
    return { success: true, location }
  }

  async validateCallback(
    data: AuthenticationInput,
    authIdentityService: AuthIdentityProviderService
  ): Promise<AuthenticationResponse> {
    const query = (data.query ?? {}) as Record<string, any>
    const body = (data.body ?? {}) as Record<string, any>

    const stateKey = query.state ?? body.state
    const state = stateKey
      ? ((await authIdentityService.getState(String(stateKey))) as SofbizState | null)
      : null
    if (!state || !state.callback_url) {
      return { success: false, error: "统一登录状态已过期，请返回商户后台重新登录" }
    }
    if (!this.isAllowedCallback(state.callback_url)) {
      return { success: false, error: "登录回调地址校验失败" }
    }

    const ticket = query.code ?? body.code
    if (!ticket) {
      return { success: false, error: "缺少统一登录换票凭据" }
    }

    let exchanged: OfbizExchangeData
    try {
      exchanged = await this.exchangeTicket(String(ticket))
    } catch (error: any) {
      return { success: false, error: error?.message ?? "统一登录换票失败" }
    }

    const userLoginId = exchanged.userLoginId
    const roleTypeId = exchanged.roleTypeId
    if (!userLoginId || !roleTypeId) {
      return { success: false, error: "统一登录换票响应缺少用户或角色信息" }
    }
    if (!ADMIN_ALLOWED_ROLES.has(roleTypeId)) {
      return {
        success: false,
        error: "当前 SOFBiz 角色无权进入商户后台（仅商户销售/工厂企业管理员可登录）",
      }
    }

    let authIdentity: any
    try {
      authIdentity = await authIdentityService.retrieve({ entity_id: userLoginId })
    } catch (error: any) {
      if (error?.type === MedusaError.Types.NOT_FOUND) {
        return {
          success: false,
          error: `OFBiz 账号 ${userLoginId} 尚未绑定商户后台用户，请先由管理员完成绑定`,
        }
      }
      return { success: false, error: error?.message ?? "查询统一登录绑定关系失败" }
    }

    if (!authIdentity?.app_metadata?.user_id) {
      return {
        success: false,
        error: `OFBiz 账号 ${userLoginId} 的绑定关系缺少商户后台用户，请重新绑定`,
      }
    }

    const userMetadata = {
      userLoginId,
      roleTypeId,
      partyId: exchanged.partyId ?? null,
      ssoProvider: "sofbiz",
      lastSsoLoginAt: new Date().toISOString(),
    }
    try {
      const updated = await authIdentityService.update(userLoginId, {
        user_metadata: userMetadata,
      })
      return {
        success: true,
        authIdentity: updated ?? authIdentity,
        providerData: { user: userMetadata },
      }
    } catch (error: any) {
      return { success: false, error: error?.message ?? "更新统一登录绑定信息失败" }
    }
  }

  private async exchangeTicket(ticket: string): Promise<OfbizExchangeData> {
    const base = this.config_.ofbizRestBase.replace(/\/+$/, "")
    const response = await fetch(`${base}/auth/sso-exchange`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": "zh-CN",
      },
      body: JSON.stringify({ ticket }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
    const payload = (await response.json().catch(() => null)) as
      | OfbizEnvelope<OfbizExchangeData>
      | null
    if (!payload) {
      throw new Error("OFBiz 统一登录换票响应异常")
    }
    if (payload.code !== 0 || !payload.data) {
      throw new Error(payload.message || "统一登录换票被拒绝")
    }
    return payload.data
  }

  private isAllowedCallback(callbackUrl: string): boolean {
    if (!callbackUrl) {
      return false
    }
    let parsed: URL
    try {
      parsed = new URL(callbackUrl)
    } catch {
      return false
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false
    }
    if (parsed.pathname !== ADMIN_LOGIN_PATH) {
      return false
    }
    return this.config_.allowedCallbackOrigins.includes(parsed.origin)
  }
}

export default SofbizAuthService
