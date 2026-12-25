import { randomInt } from "crypto"

/**
 * 手机验证码的进程内存储。
 *
 * 说明：当前为单实例部署，验证码保存在进程内存中即可；
 * 若后续多实例部署，需要替换为 Redis 等共享存储。
 */

const OTP_TTL_MS = 5 * 60 * 1000
const RESEND_INTERVAL_MS = 60 * 1000
const SEND_WINDOW_MS = 60 * 60 * 1000
const MAX_SENDS_PER_WINDOW = 5
const MAX_ATTEMPTS = 5

type OtpEntry = {
  code: string
  expiresAt: number
  attempts: number
}

type SendWindow = {
  windowStart: number
  count: number
  lastSentAt: number
}

const otps = new Map<string, OtpEntry>()
const sendWindows = new Map<string, SendWindow>()

/** 归一化为 86 + 11 位手机号；仅支持中国大陆号码。 */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") {
    return null
  }
  const digits = input.replace(/[^\d]/g, "")
  if (/^1[3-9]\d{9}$/.test(digits)) {
    return `86${digits}`
  }
  if (/^861[3-9]\d{9}$/.test(digits)) {
    return digits
  }
  return null
}

/** 展示用号码：138****0000 */
export function maskPhone(phone: string) {
  const local = phone.startsWith("86") ? phone.slice(2) : phone
  return local.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2")
}

export function canSend(phone: string): {
  ok: boolean
  message?: string
} {
  const now = Date.now()
  const window = sendWindows.get(phone)
  if (!window) {
    return { ok: true }
  }
  if (now - window.lastSentAt < RESEND_INTERVAL_MS) {
    const seconds = Math.ceil(
      (RESEND_INTERVAL_MS - (now - window.lastSentAt)) / 1000
    )
    return { ok: false, message: `请 ${seconds} 秒后再获取验证码` }
  }
  if (
    now - window.windowStart < SEND_WINDOW_MS &&
    window.count >= MAX_SENDS_PER_WINDOW
  ) {
    return { ok: false, message: "该手机号获取验证码过于频繁，请稍后再试" }
  }
  return { ok: true }
}

export function issueOtp(phone: string): string {
  const now = Date.now()
  const code = String(randomInt(0, 1000000)).padStart(6, "0")
  otps.set(phone, { code, expiresAt: now + OTP_TTL_MS, attempts: 0 })

  const window = sendWindows.get(phone)
  if (!window || now - window.windowStart >= SEND_WINDOW_MS) {
    sendWindows.set(phone, { windowStart: now, count: 1, lastSentAt: now })
  } else {
    window.count += 1
    window.lastSentAt = now
  }

  return code
}

export function verifyOtp(phone: string, code: string) {
  const entry = otps.get(phone)
  if (!entry || Date.now() > entry.expiresAt) {
    otps.delete(phone)
    return { ok: false, message: "验证码已过期，请重新获取" }
  }
  if (entry.attempts >= MAX_ATTEMPTS) {
    otps.delete(phone)
    return { ok: false, message: "验证码错误次数过多，请重新获取" }
  }
  if (entry.code !== code.trim()) {
    entry.attempts += 1
    return { ok: false, message: "验证码不正确" }
  }
  otps.delete(phone)
  return { ok: true }
}
