"use server"

import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import {
  AUTH_COOKIE_OPTIONS,
  isActorBound,
  PENDING_COOKIE_OPTIONS,
} from "../auth"
import { transferGuestCart } from "../cart-transfer"
import {
  AUTH_COOKIE,
  MEDUSA_BACKEND_URL,
  MEDUSA_PUBLISHABLE_KEY,
  PENDING_AUTH_COOKIE,
} from "../config"
import { sdk } from "../medusa"

const PHONE_PATTERN = /^1[3-9]\d{9}$/

function fail(message: string): never {
  redirect(`/login?mode=phone&error=${encodeURIComponent(message)}#phone`)
}

function safeRedirect(value: string | null, fallback: string) {
  return value && value.startsWith("/") && !value.startsWith("//")
    ? value
    : fallback
}

export type SendCodeResult = {
  ok: boolean
  message: string
  cooldown?: number
}

/** 触发后端向手机号发送登录验证码。 */
export async function sendPhoneCode(phone: string): Promise<SendCodeResult> {
  const local = String(phone ?? "").replace(/\s/g, "")
  if (!PHONE_PATTERN.test(local)) {
    return { ok: false, message: "请输入有效的 11 位手机号" }
  }

  try {
    const response = await fetch(
      `${MEDUSA_BACKEND_URL}/store/auth/phone/send-code`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-publishable-api-key": MEDUSA_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({ phone: local }),
        cache: "no-store",
      }
    )
    const data = (await response.json().catch(() => ({}))) as {
      message?: string
      dev_mode?: boolean
      cooldown?: number
    }

    if (!response.ok) {
      return { ok: false, message: data.message ?? "验证码发送失败，请稍后重试" }
    }

    return {
      ok: true,
      message: data.dev_mode
        ? "开发模式：验证码已输出到后端日志"
        : "验证码已发送，请查收短信",
      cooldown: data.cooldown ?? 60,
    }
  } catch {
    return { ok: false, message: "短信服务暂不可用，请稍后重试" }
  }
}

/** 手机号 + 短信验证码登录；首次登录跳转补全邮箱建档。 */
export async function loginWithPhone(formData: FormData) {
  const phone = String(formData.get("phone") ?? "").replace(/\s/g, "")
  const code = String(formData.get("code") ?? "").trim()
  const redirectTo = safeRedirect(
    String(formData.get("redirect") ?? "").trim(),
    "/account"
  )

  if (!PHONE_PATTERN.test(phone)) {
    fail("请输入有效的 11 位手机号")
  }
  if (!code) {
    fail("请输入短信验证码")
  }

  const token = await sdk.auth
    .login("customer", "phoneotp", { phone, code })
    .catch(() => null)

  if (typeof token !== "string") {
    fail("验证码不正确或已过期，请重新获取")
  }

  const store = await cookies()

  if (!isActorBound(token)) {
    store.set(PENDING_AUTH_COOKIE, token, PENDING_COOKIE_OPTIONS)
    redirect(
      `/account/complete-profile?next=${encodeURIComponent(redirectTo)}&phone=1`
    )
  }

  store.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS)
  await transferGuestCart(token)
  revalidatePath("/", "layout")
  redirect(redirectTo)
}
