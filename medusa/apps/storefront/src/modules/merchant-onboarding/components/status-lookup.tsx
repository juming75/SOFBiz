"use client"

/**
 * 招商首页 Hero 内的申请进度查询框：
 * 输入 MA 开头的申请单号后跳转 /sell/status/{applicationNo}。
 */

import { useRouter } from "next/navigation"
import { useState } from "react"

export function StatusLookup() {
  const router = useRouter()
  const [applicationNo, setApplicationNo] = useState("")
  const [error, setError] = useState<string | null>(null)

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalized = applicationNo.trim().toUpperCase()
    if (!normalized) {
      setError("请输入申请单号（MA 开头）")
      return
    }
    if (!/^[A-Z0-9_-]{6,32}$/.test(normalized)) {
      setError("申请单号格式不正确，示例：MA20261230000001")
      return
    }
    setError(null)
    router.push(`/sell/status/${encodeURIComponent(normalized)}`)
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-xl" noValidate>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40">
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" aria-hidden>
              <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.6" />
              <path d="M14 14l3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
          <input
            value={applicationNo}
            onChange={(event) => setApplicationNo(event.target.value)}
            placeholder="输入申请单号查询进度，如 MA20261230000001"
            aria-label="申请单号"
            className="h-12 w-full border border-white/20 bg-white/[0.07] pl-11 pr-4 text-sm text-white placeholder:text-white/35 focus:border-accent focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="h-12 shrink-0 border border-white/25 px-6 text-sm font-bold text-white transition-colors hover:border-accent hover:bg-accent"
        >
          查询申请进度
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-[#ffb4a1]">{error}</p> : null}
    </form>
  )
}
