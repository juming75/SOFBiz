"use client"

/**
 * ONB-1 通用展示原子：错误聚合列表、状态徽标、复制按钮、登录引导。
 * 仅使用 Tailwind 与内联 SVG，不引入额外依赖。
 */

import Link from "next/link"
import { useState } from "react"
import { splitServerErrors, statusMeta } from "../domain"

/** 顶部错误聚合：42259 的 message 已按「；」拆成逐条传入，也可直接传字符串。 */
export function ErrorList({
  errors,
  title = "提交未通过，请处理以下问题",
}: {
  errors: string[] | string | null | undefined
  title?: string
}) {
  const items = Array.isArray(errors)
    ? errors
    : errors
      ? splitServerErrors(errors)
      : []
  if (items.length === 0) return null
  return (
    <div
      role="alert"
      className="border border-[#f3c6c6] bg-[#fdeeee] px-5 py-4 text-sm text-[#b42318]"
    >
      <p className="font-bold">{title}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
        {items.map((item, index) => (
          <li key={`${index}-${item.slice(0, 12)}`}>{item}</li>
        ))}
      </ul>
    </div>
  )
}

/** 申请状态徽标（中文映射 + 语义配色）。 */
export function StatusBadge({ statusId, dense = false }: { statusId: string; dense?: boolean }) {
  const meta = statusMeta(statusId)
  return (
    <span
      className={`inline-flex items-center gap-2 border font-semibold ${meta.badge} ${
        dense ? "px-2.5 py-1 text-[11px]" : "px-3.5 py-1.5 text-xs"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden />
      {meta.label}
    </span>
  )
}

/** 申请单号复制按钮，优先 Clipboard API，失败时回退到临时输入框方案。 */
export function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)

  const onCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const input = document.createElement("input")
        input.value = text
        document.body.appendChild(input)
        input.select()
        document.execCommand("copy")
        document.body.removeChild(input)
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      onClick={onCopy}
      className="inline-flex items-center gap-1.5 border border-line px-2.5 py-1 text-[11px] font-semibold text-slate transition-colors hover:border-ink hover:text-ink"
      aria-label={`${label}申请单号 ${text}`}
    >
      {copied ? (
        <>
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden>
            <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          已复制
        </>
      ) : (
        <>
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden>
            <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
            <path
              d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5"
              stroke="currentColor"
              strokeWidth="1.4"
            />
          </svg>
          {label}
        </>
      )}
    </button>
  )
}

/** 40311 未登录/无权限引导。 */
export function LoginRequired({
  message = "登录后才能访问或提交入驻申请。",
  backHref = "/sell/apply",
}: {
  message?: string
  backHref?: string
}) {
  const loginHref = `/login?redirect=${encodeURIComponent(backHref)}`
  return (
    <div className="border border-line bg-mist px-6 py-10 text-center">
      <p className="text-base font-bold text-ink">需要登录平台账号</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate">{message}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link href={loginHref} className="btn-primary">
          前往登录
        </Link>
        <Link href="/sell" className="btn-outline">
          返回招商首页
        </Link>
      </div>
    </div>
  )
}

/** 字段级即时提示（前端校验，非服务端错误）。 */
export function FieldHint({
  tone = "warn",
  children,
}: {
  tone?: "warn" | "info" | "success"
  children: React.ReactNode
}) {
  if (!children) return null
  const styles =
    tone === "warn"
      ? "border-[#f0d9a8] bg-[#fdf6e7] text-[#8a5a00]"
      : tone === "success"
        ? "border-[#bfe3cd] bg-[#edf9f1] text-[#1d7a43]"
        : "border-line bg-mist text-slate"
  return <p className={`mt-1.5 px-2.5 py-1.5 text-[11px] leading-relaxed ${styles}`}>{children}</p>
}
