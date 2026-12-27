import { NextResponse } from "next/server"
import { canAccessMerchantAdmin } from "@/lib/auth-roles"
import { ofbizIssueSsoTicket } from "@/lib/ofbiz-auth"
import { getUnifiedSession } from "@/lib/unified-session"

export const dynamic = "force-dynamic"

const MEDUSA_LOGIN_PATH = "/app/login"

/**
 * 合法回调 origin 白名单：优先 SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS，
 * 否则回落 MEDUSA_ADMIN_URL，再加本地默认 origin。仅允许 /app/login 路径，防开放重定向。
 */
function allowedCallbackOrigins(): string[] {
  const configured =
    process.env.SOFBIZ_MEDUSA_ALLOWED_CALLBACK_ORIGINS ||
    process.env.MEDUSA_ADMIN_URL ||
    ""
  const candidates = [
    ...configured.split(","),
    "http://127.0.0.1:9000",
    "http://localhost:9000",
  ]
  const origins = new Set<string>()
  for (const item of candidates) {
    const trimmed = item.trim()
    if (!trimmed) continue
    try {
      origins.add(new URL(trimmed).origin)
    } catch {
      // 忽略非法配置项
    }
  }
  return [...origins]
}

/**
 * SOFBiz 统一登录 → Medusa 商户后台（/app）SSO 转交路由（Phase 2 收敛）。
 *
 * Medusa sofbiz auth provider 生成一次性 state 后把浏览器导向
 * `/login?redirect=/auth/sso/medusa?state=...&callback=<medusa /app/login>`。
 * 本路由在用户完成统一登录（或已持有统一会话）后：
 * 1. 校验 state 非空、callback 属于白名单 origin 且路径为 /app/login；
 * 2. 校验统一会话角色具备 merchant.admin 能力（FACTORY/MERCHANT，BUYER 拒绝）；
 * 3. 服务端向 OFBiz 补签一次性换票（60s 单次消费）；
 * 4. 302 回 Medusa 回调 `/app/login?auth_provider=sofbiz&code=<ticket>&state=<state>`，
 *    由 Medusa sofbiz provider 校验 state 并换票后签发管理员会话。
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const state = url.searchParams.get("state")?.trim() ?? ""
  const callbackRaw = url.searchParams.get("callback")?.trim() ?? ""
  const selfPath = `${url.pathname}${url.search}`

  const loginError = (message: string) =>
    NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(message)}`, url.origin)
    )

  let callback: URL | null = null
  try {
    callback = callbackRaw ? new URL(callbackRaw) : null
  } catch {
    callback = null
  }
  if (
    !state ||
    !callback ||
    callback.protocol === "javascript:" ||
    !allowedCallbackOrigins().includes(callback.origin) ||
    callback.pathname !== MEDUSA_LOGIN_PATH
  ) {
    return loginError("商户后台统一登录参数非法或已过期，请返回商户后台重新发起登录")
  }

  const session = await getUnifiedSession()
  if (!session) {
    return NextResponse.redirect(
      new URL(`/login?redirect=${encodeURIComponent(selfPath)}`, url.origin)
    )
  }
  if (!canAccessMerchantAdmin(session.role)) {
    return loginError("当前账号角色无权进入 SOFBiz 商户后台（仅商户销售/工厂企业管理员可登录）")
  }

  const issued = await ofbizIssueSsoTicket(session.uid)
  if (!issued.ok) {
    return loginError(`统一登录换取商户后台凭据失败：${issued.message}`)
  }

  callback.searchParams.set("auth_provider", "sofbiz")
  callback.searchParams.set("code", issued.ticket)
  callback.searchParams.set("state", state)
  return NextResponse.redirect(callback.toString())
}
