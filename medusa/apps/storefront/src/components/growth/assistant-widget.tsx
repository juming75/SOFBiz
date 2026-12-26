"use client"

import { useState } from "react"
import { usePathname } from "next/navigation"
import { AssistantChat } from "./assistant-chat"

/** 全站可呼出的 AI 导购助手入口（右下角浮动），页面上下文随路径带入 */
export function AssistantWidget() {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()

  return (
    <>
      {open ? (
        <div className="fixed bottom-24 right-4 z-50 w-[min(380px,calc(100vw-2rem))] border border-line bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-xs font-semibold text-ink">SOFBiz AI 助手</span>
            <button
              type="button"
              className="text-xs text-slate hover:text-ink"
              onClick={() => setOpen(false)}
              aria-label="关闭助手"
            >
              关闭
            </button>
          </div>
          <AssistantChat compact context={{ path: pathname, source: "widget" }} />
          <div className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-slate">
            回答由 AI 生成，仅供参考；价格、库存与交期以商品详情和正式询价为准。
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="fixed bottom-6 right-4 z-40 flex h-12 items-center gap-2 bg-ink px-4 text-xs font-semibold text-white shadow-xl hover:bg-steel"
        aria-expanded={open}
      >
        <span aria-hidden>✦</span>
        AI 导购
      </button>
    </>
  )
}
