"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { loginWithPhone, sendPhoneCode } from "@/lib/actions/phone"

const INPUT_CLASS =
  "h-12 w-full rounded-lg border border-transparent bg-mist px-4 text-sm text-ink outline-none transition placeholder:text-slate/55 focus:border-accent focus:bg-white"

export function PhoneLoginForm({ redirectTo }: { redirectTo: string }) {
  const phoneRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState("")
  const [tone, setTone] = useState<"info" | "error">("info")
  const [cooldown, setCooldown] = useState(0)
  const [sending, startTransition] = useTransition()

  useEffect(() => {
    if (cooldown <= 0) {
      return
    }
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  function handleSend() {
    startTransition(async () => {
      const result = await sendPhoneCode(phoneRef.current?.value ?? "")
      setMessage(result.message)
      setTone(result.ok ? "info" : "error")
      if (result.ok) {
        setCooldown(result.cooldown ?? 60)
      }
    })
  }

  return (
    <form action={loginWithPhone} className="space-y-4">
      <input type="hidden" name="redirect" value={redirectTo} />
      <div>
        <label className="sr-only" htmlFor="phone">
          手机号
        </label>
        <input
          id="phone"
          name="phone"
          ref={phoneRef}
          inputMode="numeric"
          autoComplete="tel"
          required
          placeholder="11 位中国大陆手机号"
          className={INPUT_CLASS}
        />
      </div>
      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="code">
            短信验证码
          </label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            maxLength={6}
            placeholder="6 位验证码"
            className={INPUT_CLASS}
          />
        </div>
        <button
          type="button"
          onClick={handleSend}
          disabled={sending || cooldown > 0}
          className="h-12 min-w-[112px] shrink-0 rounded-lg bg-mist px-4 text-sm font-semibold text-ink transition-colors hover:bg-line/70 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {cooldown > 0
            ? `${cooldown}s 后重发`
            : sending
              ? "发送中…"
              : "获取验证码"}
        </button>
      </div>

      {message ? (
        <p
          className={`text-xs leading-relaxed ${
            tone === "error" ? "text-accent-dark" : "text-slate"
          }`}
        >
          {message}
        </p>
      ) : null}

      <button
        type="submit"
        className="mt-2 h-12 w-full rounded-lg bg-accent text-[15px] font-bold text-white transition-colors hover:bg-accent-dark"
      >
        登录
      </button>
    </form>
  )
}
