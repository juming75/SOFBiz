import { NextRequest, NextResponse } from "next/server"
import { sdk } from "@/lib/medusa"

const NEXT_COOKIE = "sofbiz_auth_next"

/** 发起微信扫码登录：拿后端返回的授权地址并跳转。 */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("redirect") ?? "/account"
  const redirectTo =
    requested.startsWith("/") && !requested.startsWith("//")
      ? requested
      : "/account"

  const callbackUrl = new URL(
    "/auth/wechat/callback",
    request.nextUrl.origin
  ).toString()

  try {
    const result = await sdk.auth.login("customer", "wechat", {
      callback_url: callbackUrl,
    })
    if (result && typeof result === "object" && "location" in result) {
      const response = NextResponse.redirect(result.location as string)
      response.cookies.set(NEXT_COOKIE, redirectTo, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 10,
      })
      return response
    }
  } catch {
    // 落到下方统一错误页
  }

  return NextResponse.redirect(
    new URL(
      `/login?error=${encodeURIComponent(
        "微信登录暂不可用，请检查微信开放平台配置"
      )}`,
      request.nextUrl.origin
    )
  )
}
