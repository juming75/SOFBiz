"use client"

import { useState } from "react"
import { usePathname } from "next/navigation"
import { AssistantChat } from "./assistant-chat"

/** 全站可呼出的 AI 导购助手入口（右下角浮动），页面上下文随路径带入 */
export function AssistantWidget() {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  // 商品详情页移动端有 sticky 购买条、购物车页有底部结算条，AI 入口与聊天面板需要整体上移避让。
  const isProductDetail = /^\/products\/[^/]+/.test(pathname)
  const isCart = pathname === "/cart"
  const liftForBottomBar = isProductDetail || isCart
  const fabPosition = liftForBottomBar ? "bottom-[76px] lg:bottom-6" : "bottom-6"
  const panelPosition = liftForBottomBar ? "bottom-[136px] lg:bottom-24" : "bottom-24"

  return (
    <>
      {open ? (
        <div
          className={`fixed right-4 z-50 w-[min(380px,calc(100vw-2rem))] border border-line bg-white shadow-2xl ${panelPosition}`}
        >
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
        className={`fixed right-4 z-40 flex h-12 items-center gap-2 bg-ink px-4 text-xs font-semibold text-white shadow-xl hover:bg-steel ${fabPosition}`}
        aria-expanded={open}
      >
        <span aria-hidden>✦</span>
        AI 导购
      </button>
    </>
  )
}
