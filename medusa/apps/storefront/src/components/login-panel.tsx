"use client"

import Link from "next/link"
import { useState } from "react"
import { login } from "@/lib/actions/auth"
import { PhoneLoginForm } from "./phone-login-form"

const INPUT_CLASS =
  "h-12 w-full rounded-lg border border-transparent bg-mist px-4 text-sm text-ink outline-none transition placeholder:text-slate/55 focus:border-accent focus:bg-white"

type LoginMode = "password" | "phone"

export function LoginPanel({
  redirectTo,
  hasPhone,
  initialMode,
}: {
  redirectTo: string
  hasPhone: boolean
  initialMode?: string
}) {
  const [mode, setMode] = useState<LoginMode>(
    hasPhone && initialMode === "phone" ? "phone" : "password"
  )
  const [showPassword, setShowPassword] = useState(false)

  return (
    <div>
      <div className="flex items-center gap-5 text-[17px] font-bold">
        <button
          type="button"
          onClick={() => setMode("password")}
          aria-pressed={mode === "password"}
          className={
            mode === "password"
              ? "text-accent"
              : "text-ink/65 transition-colors hover:text-ink"
          }
        >
          密码登录
        </button>
        {hasPhone ? <span className="h-4 w-px bg-line" /> : null}
        {hasPhone ? (
          <button
            type="button"
            onClick={() => setMode("phone")}
            aria-pressed={mode === "phone"}
            className={
              mode === "phone"
                ? "text-accent"
                : "text-ink/65 transition-colors hover:text-ink"
            }
          >
            短信登录
          </button>
        ) : null}
      </div>

      <div className="mt-6">
        {mode === "password" ? (
          <form action={login} className="space-y-4">
            <input type="hidden" name="redirect" value={redirectTo} />
            <div>
              <label className="sr-only" htmlFor="email">
                邮箱或账号
              </label>
              <input
                id="email"
                name="email"
                type="text"
                inputMode="email"
                required
                autoComplete="username"
                placeholder="邮箱或账号"
                className={INPUT_CLASS}
              />
            </div>
            <div className="relative">
              <label className="sr-only" htmlFor="password">
                密码
              </label>
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                required
                autoComplete="current-password"
                placeholder="密码"
                className={`${INPUT_CLASS} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate transition-colors hover:bg-white hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-[18px] w-[18px]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {showPassword ? (
                    <>
                      <path d="M3 3l18 18" />
                      <path d="M10.6 10.6a2 2 0 002.8 2.8" />
                      <path d="M9.9 5.2A10.4 10.4 0 0112 5c5 0 8.5 4 9.5 7a11 11 0 01-2.4 3.7M6.1 6.6A11 11 0 002.5 12c1 3 4.5 7 9.5 7a10.3 10.3 0 004.2-.9" />
                    </>
                  ) : (
                    <>
                      <path d="M2.5 12C3.5 9 7 5 12 5s8.5 4 9.5 7c-1 3-4.5 7-9.5 7s-8.5-4-9.5-7z" />
                      <circle cx="12" cy="12" r="2.5" />
                    </>
                  )}
                </svg>
              </button>
            </div>
            <button
              type="submit"
              className="mt-2 h-12 w-full rounded-lg bg-accent text-[15px] font-bold text-white transition-colors hover:bg-accent-dark"
            >
              登录
            </button>
          </form>
        ) : (
          <PhoneLoginForm redirectTo={redirectTo} />
        )}
      </div>

      <div className="mt-5 text-sm text-slate">
        还没有账号？
        <Link
          href={`/register?redirect=${encodeURIComponent(redirectTo)}`}
          className="ml-1 font-medium text-accent hover:text-accent-dark"
        >
          免费注册
        </Link>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-slate/80">
        登录即表示同意 SOFBiz 平台服务规则与隐私保护说明。
      </p>
    </div>
  )
}
