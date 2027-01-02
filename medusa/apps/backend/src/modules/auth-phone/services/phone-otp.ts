import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityProviderService,
} from "@medusajs/framework/types"
import {
  AbstractAuthModuleProvider,
  MedusaError,
} from "@medusajs/framework/utils"
import { normalizePhone, verifyOtp } from "../../../lib/phone-otp"

/**
 * 手机号 + 短信验证码 认证提供方。
 *
 * 登录即注册：首次通过验证的号码会自动创建 auth identity（emailpass 之外的第二身份）。
 * 对应的客户档案由前台在拿到 actorless token 后补齐（邮箱 + 姓名）。
 */
class PhoneOtpAuthService extends AbstractAuthModuleProvider {
  static identifier = "phoneotp"
  static DISPLAY_NAME = "Phone OTP Authentication"

  constructor(...args: any[]) {
    // @ts-ignore 与内置 provider 保持一致的构造方式
    super(...args)
  }

  async register(): Promise<AuthenticationResponse> {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Phone OTP 登录无需单独注册，首次验证码登录会自动创建账号"
    )
  }

  async authenticate(
    data: AuthenticationInput,
    authIdentityService: AuthIdentityProviderService
  ): Promise<AuthenticationResponse> {
    const body = (data.body ?? {}) as Record<string, unknown>
    const phone = normalizePhone(body.phone)
    const code = body.code

    if (!phone) {
      return { success: false, error: "请输入有效的中国大陆手机号" }
    }
    if (typeof code !== "string" || !code.trim()) {
      return { success: false, error: "请输入短信验证码" }
    }

    const result = await verifyOtp(phone, code)
    if (!result.ok) {
      return { success: false, error: result.message }
    }

    const userMetadata = {
      phone,
      phone_verified_at: new Date().toISOString(),
    }

    try {
      const authIdentity = await authIdentityService.update(phone, {
        user_metadata: userMetadata,
      })
      return { success: true, authIdentity }
    } catch (error: any) {
      if (error?.type === MedusaError.Types.NOT_FOUND) {
        const authIdentity = await authIdentityService.create({
          entity_id: phone,
          user_metadata: userMetadata,
        })
        return { success: true, authIdentity }
      }
      return { success: false, error: error?.message ?? "登录失败" }
    }
  }
}

export default PhoneOtpAuthService
