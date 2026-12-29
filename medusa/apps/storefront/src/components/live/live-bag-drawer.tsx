"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { LiveSession } from "@/lib/live/types"
import { bagTotal, type LiveBagItem } from "@/lib/live/bag"
import { formatPrice } from "@/lib/live/labels"
import { trackLiveEvent } from "@/lib/live/track"
import { checkoutLiveBagAction } from "@/lib/live/actions"
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"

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
  const { t } = useLiveLocale()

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
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={t("bagDialogLabel")}>
      <button type="button" aria-label={t("close")} className="absolute inset-0 bg-black/55" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h3 className="text-base font-black text-ink">{t("bagTitle")}</h3>
          <button type="button" onClick={onClose} className="text-xl leading-none text-slate hover:text-ink" aria-label={t("closeDrawer")}>
            ×
          </button>
        </div>

        {confirmedOrder ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl text-green-600" aria-hidden>
              ✓
            </span>
            <h4 className="text-lg font-bold text-ink">{t("orderSuccessTitle")}</h4>
            <p className="text-xs leading-relaxed text-slate">
              {t("orderNoLabel")} <span className="font-mono text-ink">{confirmedOrder}</span>
              <br />
              {t("attributionCarried")}
              <code className="mt-2 block rounded bg-ink/5 px-2 py-1.5 text-[10px] leading-relaxed text-ink/80">
                liveSessionId={session.liveSessionId}
                <br />
                liveRoomId={session.liveRoomId}
                <br />
                anchorType=ROBOT
              </code>
            </p>
            <p className="text-[11px] text-slate/70">
              {mockMode ? t("mockOrderNote") : t("realOrderNote")}
            </p>
            <button
              type="button"
              onClick={() => {
                setConfirmedOrder(null)
                onClose()
              }}
              className="mt-2 bg-ink px-6 py-2.5 text-sm font-bold text-white hover:bg-steel"
            >
              {t("continueShopping")}
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
            <span className="text-5xl" aria-hidden>
              🛒
            </span>
            <p className="text-sm font-semibold text-ink">{t("bagEmptyTitle")}</p>
            <p className="text-xs text-slate">{t("bagEmptyHint")}</p>
            <button type="button" onClick={onClose} className="mt-2 border border-ink px-5 py-2 text-xs font-bold text-ink hover:bg-ink hover:text-white">
              {t("goPick")}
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
                    <p className="mt-1 text-sm font-black text-red-600">{formatPrice(item.price, "CNY", t("priceQuote"))}</p>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex items-center border border-line">
                        <button
                          type="button"
                          className="h-7 w-7 text-sm text-ink/70 hover:bg-ink/5"
                          onClick={() => updateQty(item.liveProductId, -1)}
                          aria-label={t("decreaseQty")}
                        >
                          −
                        </button>
                        <span className="w-8 text-center text-xs font-bold">{item.qty}</span>
                        <button
                          type="button"
                          className="h-7 w-7 text-sm text-ink/70 hover:bg-ink/5"
                          onClick={() => updateQty(item.liveProductId, 1)}
                          aria-label={t("increaseQty")}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => remove(item.liveProductId)}
                        className="text-[11px] text-slate underline-offset-2 hover:text-red-600 hover:underline"
                      >
                        {t("remove")}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-line px-5 py-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs text-slate">{t("totalDemo")}</span>
                <span className="text-xl font-black text-red-600">{formatPrice(total, "CNY", t("priceQuote"))}</span>
              </div>
              <button
                type="button"
                onClick={() => void (mockMode ? mockCheckout() : realCheckout())}
                disabled={pending}
                className="w-full bg-red-600 py-3 text-sm font-black tracking-widest text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending
                  ? t("addingToCart")
                  : t("checkoutCount", { n: items.reduce((s, i) => s + i.qty, 0) })}
              </button>
              {error ? (
                <p className="mt-2 text-center text-[11px] text-red-600" role="alert">
                  {error}
                </p>
              ) : (
                <p className="mt-2 text-center text-[10px] text-slate/70">
                  {mockMode ? t("mockNoPayment") : t("realCheckoutNote")}
                </p>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  )
}
