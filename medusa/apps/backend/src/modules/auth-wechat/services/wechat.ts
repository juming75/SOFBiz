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

type WechatOptions = {
  appId: string
  appSecret: string
  callbackUrl: string
  /** 是否把 access_token 写入 provider_metadata，默认 false */
  storeTokens?: boolean
}

type WechatTokenResponse = {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  openid?: string
  scope?: string
  unionid?: string
  errcode?: number
  errmsg?: string
}

type WechatUserInfo = {
  openid?: string
  nickname?: string
  sex?: number
  province?: string
  city?: string
  country?: string
  headimgurl?: string
  unionid?: string
  errcode?: number
  errmsg?: string
}

/**
 * 微信开放平台「网站应用」扫码登录。
 *
 * 流程：
 * 1. POST /auth/customer/wechat -> { location }，前台跳转到微信二维码页；
 * 2. 微信回调前台 /auth/wechat/callback?code=&state=；
 * 3. 前台调用 POST /auth/customer/wechat/callback，本方法换取 access_token 与用户信息并建立身份。
 *
 * 需要环境变量：WECHAT_APP_ID / WECHAT_APP_SECRET / WECHAT_CALLBACK_URL
 */
class WechatAuthService extends AbstractAuthModuleProvider {
  static identifier = "wechat"
  static DISPLAY_NAME = "WeChat Authentication"

  private config_: WechatOptions

  static validateOptions(options: Record<string, any>) {
    if (!options.appId) {
      throw new Error("WeChat appId is required")
    }
    if (!options.appSecret) {
      throw new Error("WeChat appSecret is required")
    }
    if (!options.callbackUrl) {
      throw new Error("WeChat callbackUrl is required")
    }
  }

  constructor(...args: any[]) {
    // @ts-ignore 与内置 provider 保持一致的构造方式
    super(...args)
    this.config_ = args[1] ?? ({} as WechatOptions)
  }

  async register(): Promise<AuthenticationResponse> {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "WeChat 登录无需单独注册，扫码成功会自动创建身份"
    )
  }

  async authenticate(
    data: AuthenticationInput,
    authIdentityService: AuthIdentityProviderService
  ): Promise<AuthenticationResponse> {
    const query = (data.query ?? {}) as Record<string, any>
    if (query.error) {
      return {
        success: false,
        error: query.error_description ?? query.error,
      }
    }

    const body = (data.body ?? {}) as Record<string, any>
    const callbackUrl = body.callback_url ?? this.config_.callbackUrl
    const stateKey = randomBytes(32).toString("hex")
    await authIdentityService.setState(stateKey, { callback_url: callbackUrl })

    return {
      success: true,
      location: this.getRedirectUrl(callbackUrl, stateKey),
    }
  }

  async validateCallback(
    data: AuthenticationInput,
    authIdentityService: AuthIdentityProviderService
  ): Promise<AuthenticationResponse> {
    const query = (data.query ?? {}) as Record<string, any>
    const body = (data.body ?? {}) as Record<string, any>

    if (query.error) {
      return {
        success: false,
        error: query.error_description ?? query.error,
      }
    }

    const code = query.code ?? body.code
    if (!code) {
      return { success: false, error: "未收到微信授权码" }
    }

    const stateKey = query.state ?? body.state
    const state = stateKey
      ? await authIdentityService.getState(String(stateKey))
      : null
    if (!state) {
      return { success: false, error: "授权状态已过期，请重新扫码" }
    }

    try {
      const token = await this.exchangeCode(String(code))
      if (!token.access_token || !token.openid) {
        return {
          success: false,
          error: token.errmsg ?? "微信授权失败",
        }
      }

      const user = await this.fetchUserInfo(
        token.access_token,
        token.openid
      )
      const entityId = user.unionid ?? token.unionid ?? token.openid
      const userMetadata = {
        openid: token.openid,
        unionid: user.unionid ?? token.unionid ?? null,
        nickname: user.nickname ?? null,
        avatar_url: user.headimgurl ?? null,
        sex: user.sex ?? null,
        province: user.province ?? null,
        city: user.city ?? null,
        country: user.country ?? null,
      }
      const providerMetadata =
        this.config_.storeTokens === false
          ? {}
          : {
              access_token: token.access_token,
              refresh_token: token.refresh_token ?? null,
              expires_in: token.expires_in ?? null,
              scope: token.scope ?? null,
            }

      let authIdentity
      try {
        authIdentity = await authIdentityService.update(entityId, {
          user_metadata: userMetadata,
          provider_metadata: providerMetadata,
        })
      } catch (error: any) {
        if (error?.type !== MedusaError.Types.NOT_FOUND) {
          return { success: false, error: error?.message ?? "微信登录失败" }
        }
        authIdentity = await authIdentityService.create({
          entity_id: entityId,
          user_metadata: userMetadata,
          provider_metadata: providerMetadata,
        })
      }

      return {
        success: true,
        authIdentity,
        providerData: { user: userMetadata },
      }
    } catch (error: any) {
      return { success: false, error: error?.message ?? "微信登录失败" }
    }
  }

  private async exchangeCode(code: string): Promise<WechatTokenResponse> {
    const url = new URL("https://api.weixin.qq.com/sns/oauth2/access_token")
    url.searchParams.set("appid", this.config_.appId)
    url.searchParams.set("secret", this.config_.appSecret)
    url.searchParams.set("code", code)
    url.searchParams.set("grant_type", "authorization_code")
    const response = await fetch(url, { method: "GET" })
    return (await response.json()) as WechatTokenResponse
  }

  private async fetchUserInfo(
    accessToken: string,
    openid: string
  ): Promise<WechatUserInfo> {
    const url = new URL("https://api.weixin.qq.com/sns/userinfo")
    url.searchParams.set("access_token", accessToken)
    url.searchParams.set("openid", openid)
    url.searchParams.set("lang", "zh_CN")
    const response = await fetch(url, { method: "GET" })
    return (await response.json()) as WechatUserInfo
  }

  private getRedirectUrl(callbackUrl: string, stateKey: string) {
    const url = new URL("https://open.weixin.qq.com/connect/qrconnect")
    url.searchParams.set("appid", this.config_.appId)
    url.searchParams.set("redirect_uri", callbackUrl)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("scope", "snsapi_login")
    url.searchParams.set("state", stateKey)
    return `${url.toString()}#wechat_redirect`
  }
}

export default WechatAuthService
