"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { getConsent, setConsent } from "@/lib/growth/visitor"

/** 隐私同意提示：未选择前不发送任何非必要追踪事件 */
export function GrowthConsentBanner() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    setVisible(getConsent() === "unknown")
  }, [])

  if (!visible) return null

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-white/95 px-5 py-4 backdrop-blur">
      <div className="shell flex flex-col gap-3 text-sm text-slate md:flex-row md:items-center md:justify-between">
        <p className="leading-relaxed">
          我们使用第一方匿名统计了解页面与内容效果（不收集手机号、邮箱等个人信息）。
          详见 <Link href="/privacy" className="text-ink underline underline-offset-4">隐私说明</Link>。
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="border border-line px-4 py-2 text-xs font-semibold text-ink hover:border-ink"
            onClick={() => {
              setConsent("denied")
              setVisible(false)
            }}
          >
            仅必要
          </button>
          <button
            type="button"
            className="bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-steel"
            onClick={() => {
              setConsent("granted")
              setVisible(false)
            }}
          >
            同意统计
          </button>
        </div>
      </div>
    </div>
  )
}
