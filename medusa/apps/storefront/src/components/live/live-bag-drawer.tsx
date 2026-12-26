"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { LiveSession } from "@/lib/live/types"
import { bagTotal, type LiveBagItem } from "@/lib/live/bag"
import { formatPrice } from "@/lib/live/labels"
import { trackLiveEvent } from "@/lib/live/track"
import { checkoutLiveBagAction } from "@/lib/live/actions"

/**
 * 直播袋抽屉：
 * - MOCK 模式：本地模拟下单并展示归因（不产生真实订单）；
 * - 真实模式：经 Server Action 把袋内商品加入现有 Medusa 购物车并写入直播归因，跳转 /checkout。
 */
export function LiveBagDrawer({
  open,
  onClose,
  items,
  onChange,
  session,
  mockMode,
}: {
  open: boolean
  onClose: () => void
  items: LiveBagItem[]
  onChange: (items: LiveBagItem[]) => void
  session: LiveSession
  mockMode: boolean
}) {
  const [confirmedOrder, setConfirmedOrder] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const router = useRouter()

  if (!open) return null
  const total = bagTotal(items)

  function updateQty(liveProductId: string, delta: number) {
    const next = items
      .map((i) => (i.liveProductId === liveProductId ? { ...i, qty: i.qty + delta } : i))
      .filter((i) => i.qty > 0)
    onChange(next)
  }

  function remove(liveProductId: string) {
    onChange(items.filter((i) => i.liveProductId !== liveProductId))
  }

  function mockCheckout() {
    const orderNo = `MOCK-LIVE-${Date.now().toString().slice(-10)}`
    setConfirmedOrder(orderNo)
    trackLiveEvent("live_order", {
      mode: "mock",
      stage: "mock_confirmed",
      orderNo,
      liveSessionId: session.liveSessionId,
      liveRoomId: session.liveRoomId,
      itemCount: items.reduce((sum, item) => sum + item.qty, 0),
      totalAmount: total,
      productIds: items.map((item) => item.productId),
    })
    onChange([])
  }

  async function realCheckout() {
    setPending(true)
    setError(null)
    const result = await checkoutLiveBagAction({
      liveSessionId: session.liveSessionId,
      liveRoomId: session.liveRoomId,
      anchorType: "ROBOT",
      items: items.map((i) => ({ productId: i.productId, quantity: i.qty })),
    })
    setPending(false)
    if (!result.ok) {
      trackLiveEvent("live_order", {
        mode: "real",
        stage: "checkout_failed",
        liveSessionId: session.liveSessionId,
        liveRoomId: session.liveRoomId,
        itemCount: items.reduce((sum, item) => sum + item.qty, 0),
        error: result.message,
      })
      setError(result.message)
      return
    }
    trackLiveEvent("live_order", {
      mode: "real",
      stage: "checkout_submitted",
      liveSessionId: session.liveSessionId,
      liveRoomId: session.liveRoomId,
      itemCount: items.reduce((sum, item) => sum + item.qty, 0),
      totalAmount: total,
      productIds: items.map((item) => item.productId),
      redirectTo: result.redirectTo,
    })
    onChange([])
    onClose()
    router.push(result.redirectTo)
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="直播购物袋">
      <button type="button" aria-label="关闭" className="absolute inset-0 bg-black/55" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h3 className="text-base font-black text-ink">直播购物袋</h3>
          <button type="button" onClick={onClose} className="text-xl leading-none text-slate hover:text-ink" aria-label="关闭抽屉">
            ×
          </button>
        </div>

        {confirmedOrder ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl text-green-600" aria-hidden>
              ✓
            </span>
            <h4 className="text-lg font-bold text-ink">原型下单成功</h4>
            <p className="text-xs leading-relaxed text-slate">
              订单号 <span className="font-mono text-ink">{confirmedOrder}</span>
              <br />
              已携带直播归因：
              <code className="mt-2 block rounded bg-ink/5 px-2 py-1.5 text-[10px] leading-relaxed text-ink/80">
                liveSessionId={session.liveSessionId}
                <br />
                liveRoomId={session.liveRoomId}
                <br />
                anchorType=ROBOT
              </code>
            </p>
            <p className="text-[11px] text-slate/70">
              {mockMode
                ? "当前为 MOCK 原型：未产生真实订单与支付；真实模式下会复用 Medusa 购物车并在下单后回写 OFBiz OrderAttribute。"
                : "归因将随真实购物车结算写入订单。"}
            </p>
            <button
              type="button"
              onClick={() => {
                setConfirmedOrder(null)
                onClose()
              }}
              className="mt-2 bg-ink px-6 py-2.5 text-sm font-bold text-white hover:bg-steel"
            >
              继续逛直播
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
            <span className="text-5xl" aria-hidden>
              🛒
            </span>
            <p className="text-sm font-semibold text-ink">购物袋还是空的</p>
            <p className="text-xs text-slate">在下方小黄车选择直播间专享商品</p>
            <button type="button" onClick={onClose} className="mt-2 border border-ink px-5 py-2 text-xs font-bold text-ink hover:bg-ink hover:text-white">
              去选品
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {items.map((item) => (
                <div key={item.liveProductId} className="flex gap-3 border-b border-line/70 pb-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center bg-ink/5 text-2xl" aria-hidden>
                    📦
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-[13px] font-bold leading-snug text-ink">{item.name}</p>
                    <p className="mt-1 text-sm font-black text-red-600">{formatPrice(item.price)}</p>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex items-center border border-line">
                        <button
                          type="button"
                          className="h-7 w-7 text-sm text-ink/70 hover:bg-ink/5"
                          onClick={() => updateQty(item.liveProductId, -1)}
                          aria-label="减少数量"
                        >
                          −
                        </button>
                        <span className="w-8 text-center text-xs font-bold">{item.qty}</span>
                        <button
                          type="button"
                          className="h-7 w-7 text-sm text-ink/70 hover:bg-ink/5"
                          onClick={() => updateQty(item.liveProductId, 1)}
                          aria-label="增加数量"
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => remove(item.liveProductId)}
                        className="text-[11px] text-slate underline-offset-2 hover:text-red-600 hover:underline"
                      >
                        移除
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-line px-5 py-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs text-slate">合计（演示价）</span>
                <span className="text-xl font-black text-red-600">{formatPrice(total)}</span>
              </div>
              <button
                type="button"
                onClick={() => void (mockMode ? mockCheckout() : realCheckout())}
                disabled={pending}
                className="w-full bg-red-600 py-3 text-sm font-black tracking-widest text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending
                  ? "正在加入购物车…"
                  : `去结算（${items.reduce((s, i) => s + i.qty, 0)} 件）`}
              </button>
              {error ? (
                <p className="mt-2 text-center text-[11px] text-red-600" role="alert">
                  {error}
                </p>
              ) : (
                <p className="mt-2 text-center text-[10px] text-slate/70">
                  {mockMode ? "MOCK 原型不会发起真实支付" : "将加入现有购物车并跳转结算，归因随单写入"}
                </p>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  )
}
