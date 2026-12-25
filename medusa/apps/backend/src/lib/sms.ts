import { createHmac, randomUUID } from "crypto"

type Logger = {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

/** RFC3986 编码，阿里云签名要求。 */
function percentEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function aliyunSignature(
  params: Record<string, string>,
  accessKeySecret: string
) {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join("&")
  const stringToSign = `GET&%2F&${percentEncode(canonical)}`
  const signature = createHmac("sha1", `${accessKeySecret}&`)
    .update(stringToSign)
    .digest("base64")
  return { canonical, signature }
}

/**
 * 发送登录验证码短信。
 *
 * - 配置了阿里云短信四要素时走真实发送；
 * - 未配置时降级为开发模式：验证码只写入后端日志，不对外返回。
 *
 * 需要的环境变量：
 *   ALIYUN_SMS_ACCESS_KEY_ID
 *   ALIYUN_SMS_ACCESS_KEY_SECRET
 *   ALIYUN_SMS_SIGN_NAME
 *   ALIYUN_SMS_TEMPLATE_CODE
 * 可选：
 *   ALIYUN_SMS_TEMPLATE_PARAM_KEY（默认 code）
 */
export async function sendOtpSms(
  phone: string,
  code: string,
  logger: Logger
): Promise<{ delivered: boolean; devMode: boolean }> {
  const accessKeyId = process.env.ALIYUN_SMS_ACCESS_KEY_ID
  const accessKeySecret = process.env.ALIYUN_SMS_ACCESS_KEY_SECRET
  const signName = process.env.ALIYUN_SMS_SIGN_NAME
  const templateCode = process.env.ALIYUN_SMS_TEMPLATE_CODE

  if (!accessKeyId || !accessKeySecret || !signName || !templateCode) {
    logger.warn(
      `[DEV] 未配置阿里云短信，登录验证码 ${code}（手机号 ${phone}），5 分钟内有效`
    )
    return { delivered: false, devMode: true }
  }

  const templateParamKey = process.env.ALIYUN_SMS_TEMPLATE_PARAM_KEY ?? "code"
  const params: Record<string, string> = {
    AccessKeyId: accessKeyId,
    Action: "SendSms",
    Format: "JSON",
    PhoneNumbers: phone,
    RegionId: "cn-hangzhou",
    SignName: signName,
    SignatureMethod: "HMAC-SHA1",
    SignatureNonce: randomUUID(),
    SignatureVersion: "1.0",
    TemplateCode: templateCode,
    TemplateParam: JSON.stringify({ [templateParamKey]: code }),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    Version: "2017-05-25",
  }

  const { canonical, signature } = aliyunSignature(params, accessKeySecret)
  const url = `https://dysmsapi.aliyuncs.com/?${canonical}&Signature=${percentEncode(
    signature
  )}`

  const response = await fetch(url, { method: "GET" })
  const result = (await response.json().catch(() => null)) as {
    Code?: string
    Message?: string
    RequestId?: string
  } | null

  if (!response.ok || !result || result.Code !== "OK") {
    throw new Error(
      `Aliyun SMS failed: ${result?.Code ?? response.status} ${
        result?.Message ?? response.statusText
      }`
    )
  }

  logger.info(`登录验证码已发送至 ${phone}（RequestId ${result.RequestId}）`)
  return { delivered: true, devMode: false }
}
