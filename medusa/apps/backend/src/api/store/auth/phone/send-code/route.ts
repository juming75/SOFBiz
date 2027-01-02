import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { canSend, issueOtp, normalizePhone } from "../../../../../lib/phone-otp"
import { sendOtpSms } from "../../../../../lib/sms"

/**
 * 发送手机登录验证码。
 *
 * POST /store/auth/phone/send-code  { phone: "13800000000" }
 * 返回 { sent: true, dev_mode: boolean, cooldown: 60 }
 * 未配置短信服务时 dev_mode=true，验证码只出现在后端日志。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  const body = (req.body ?? {}) as Record<string, unknown>
  const phone = normalizePhone(body.phone)

  if (!phone) {
    return res.status(400).json({ message: "请输入有效的中国大陆手机号" })
  }

  const gate = await canSend(phone)
  if (!gate.ok) {
    return res.status(429).json({ message: gate.message })
  }

  const code = await issueOtp(phone)

  try {
    const result = await sendOtpSms(phone, code, logger)
    return res.status(200).json({
      sent: true,
      dev_mode: result.devMode,
      cooldown: 60,
    })
  } catch (error: any) {
    logger.error(`手机验证码发送失败：${error?.message ?? error}`)
    return res
      .status(502)
      .json({ message: "短信发送失败，请稍后重试或使用邮箱登录" })
  }
}
