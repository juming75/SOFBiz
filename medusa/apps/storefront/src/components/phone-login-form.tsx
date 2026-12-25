"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { loginWithPhone, sendPhoneCode } from "@/lib/actions/phone"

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
    <form action={loginWithPhone} className="space-y-5">
      <input type="hidden" name="redirect" value={redirectTo} />
      <div>
        <label className="label" htmlFor="phone">手机号</label>
        <input
          id="phone"
          name="phone"
          ref={phoneRef}
          inputMode="numeric"
          autoComplete="tel"
          required
          placeholder="11 位中国大陆手机号"
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="code">短信验证码</label>
        <div className="flex gap-2">
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            maxLength={6}
            placeholder="6 位验证码"
            className="field"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={sending || cooldown > 0}
            className="btn-outline shrink-0 whitespace-nowrap"
          >
            {cooldown > 0 ? `${cooldown}s 后重发` : sending ? "发送中…" : "获取验证码"}
          </button>
        </div>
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

      <button type="submit" className="btn-primary w-full">
        手机号登录
      </button>
    </form>
  )
}
