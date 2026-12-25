import { NextRequest, NextResponse } from "next/server"
import { AUTH_COOKIE_OPTIONS, isActorBound, PENDING_COOKIE_OPTIONS } from "@/lib/auth"
import { transferGuestCart } from "@/lib/cart-transfer"
import { AUTH_COOKIE, PENDING_AUTH_COOKIE } from "@/lib/config"
import { sdk } from "@/lib/medusa"

const NEXT_COOKIE = "sofbiz_auth_next"

function loginError(origin: string, message: string) {
  return NextResponse.redirect(
    new URL(`/login?error=${encodeURIComponent(message)}`, origin)
  )
}

/** 微信授权回调：换取身份，写入登录 Cookie 或进入补全资料页。 */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl
  const params = request.nextUrl.searchParams

  if (params.get("error")) {
    return loginError(origin, "微信授权已取消，请重试")
  }

  const code = params.get("code")
  const state = params.get("state")
  if (!code || !state) {
    return loginError(origin, "微信回调缺少授权参数")
  }

  const cookieNext = request.cookies.get(NEXT_COOKIE)?.value ?? "/account"
  const next =
    cookieNext.startsWith("/") && !cookieNext.startsWith("//")
      ? cookieNext
      : "/account"

  let token: string | null = null
  try {
    const result = await sdk.auth.callback("customer", "wechat", { code, state })
    token = typeof result === "string" ? result : null
  } catch {
    token = null
  }

  if (!token) {
    return loginError(origin, "微信登录失败，请重新扫码")
  }

  if (!isActorBound(token)) {
    const response = NextResponse.redirect(
      new URL(
        `/account/complete-profile?next=${encodeURIComponent(next)}&wechat=1`,
        origin
      )
    )
    response.cookies.set(PENDING_AUTH_COOKIE, token, PENDING_COOKIE_OPTIONS)
    response.cookies.delete(NEXT_COOKIE)
    return response
  }

  await transferGuestCart(token)
  const response = NextResponse.redirect(new URL(next, origin))
  response.cookies.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS)
  response.cookies.delete(NEXT_COOKIE)
  return response
}
