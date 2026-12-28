"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import type { LiveMessage, LiveProduct, LiveSessionState } from "@/lib/live/types"
import { LIVE_POLL_INTERVAL_MS } from "@/lib/live/config"
import {
  recordLiveProductClickAction,
  refreshLiveStateAction,
  sendLiveMessageAction,
} from "@/lib/live/actions"
import { getGuestToken } from "@/lib/live/guest-token"
import { bagCount, loadBag, saveBag, type LiveBagItem } from "@/lib/live/bag"
import { rememberLiveAttribution } from "@/lib/live/attribution"
import { buildLiveShareUrl, readInviteSource, trackLiveEvent } from "@/lib/live/track"
import { formatPrice } from "@/lib/live/labels"
import { AiBadge, LiveStatusPill } from "./live-badges"
import { LiveRtcStage } from "./live-rtc-stage"
import { LiveChat } from "./live-chat"
import { LiveBagDrawer } from "./live-bag-drawer"
import { useLiveSpeech } from "./use-live-speech"

const CUE_TYPE_TAG: Record<string, string> = {
  TALK: "讲解",
  PRODUCT_CARD: "商品卡",
  COUPON: "发券",
}

/** 把当前朗读子句从字幕中高亮出来，形成语音-字幕-口型三方同步；子句不匹配时原样返回。 */
function renderSubtitle(text: string, clause: string | null) {
  if (!clause) return text
  const idx = text.indexOf(clause)
  if (idx < 0) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-accent/35 text-white">{clause}</mark>
      {text.slice(idx + clause.length)}
    </>
  )
}

export function LiveRoomView({
  initialState,
  mockMode,
  clipEntry,
}: {
  initialState: LiveSessionState
  mockMode: boolean
  clipEntry?: { href: string; label: string } | null
}) {
  const [state, setState] = useState<LiveSessionState>(initialState)
  const [pending, setPending] = useState<LiveMessage[]>([])
  const [activeCueSeq, setActiveCueSeq] = useState<number>(initialState.cues[0]?.cueSeq ?? 1)
  const [selectedProductId, setSelectedProductId] = useState<string | null>(
    initialState.cues.find((c) => c.cueType === "PRODUCT_CARD")?.productId ??
      initialState.products[0]?.productId ??
      null
  )
  const [bag, setBag] = useState<LiveBagItem[]>([])
  const [bagOpen, setBagOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [onlineCount, setOnlineCount] = useState<number | null>(null)
  const [realtimeMode, setRealtimeMode] = useState<"connecting" | "sse" | "poll">("connecting")
  const speech = useLiveSpeech()
  const speakingRef = useRef(false)
  speakingRef.current = Boolean(speech.speakingKey)
  const guestTokenRef = useRef<string>("")
  const viewTrackedRef = useRef(false)
  const lastMessageIdRef = useRef<string>(
    (() => {
      const ids = initialState.messages
        .map((m) => Number(m.liveMessageId))
        .filter((n) => Number.isFinite(n))
      return ids.length ? String(Math.max(...ids)) : ""
    })()
  )

  useEffect(() => {
    guestTokenRef.current = getGuestToken()
    setBag(loadBag())
    if (!viewTrackedRef.current) {
      viewTrackedRef.current = true
      trackLiveEvent("live_view", {
        liveSessionId: initialState.session.liveSessionId,
        liveRoomId: initialState.room.liveRoomId,
        storeId: initialState.room.storeId,
        mockMode,
        path: window.location.pathname,
        ...readInviteSource(),
      })
    }
    // 无头渲染模式（?automation=1）：自动启用双通道语音 + 启动预生成循环轨
    const params = new URLSearchParams(window.location.search)
    if (params.get("automation") === "1") {
      speech.setEnabled(true)
      // 用当前讲解 cue 列表作为循环轨素材（若无 cue 则跳过，只保留实时轨）
      const cues = initialState.cues?.map((c) => c.cueText ?? "").filter(Boolean) ?? []
      if (cues.length > 0) {
        speech.startLoop(cues)
      }
    }
  }, [
    initialState.session.liveSessionId,
    initialState.room.liveRoomId,
    initialState.room.storeId,
    mockMode,
  ])

  // 实时通道（T27）：SSE 推送弹幕/状态/在线人数；断线自动重连（Last-Event-ID 补拉），异常期间轮询兜底
  useEffect(() => {
    const sessionId = initialState.session.liveSessionId
    let es: EventSource | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let closed = false

    const syncLastMessageId = (messages: LiveMessage[]) => {
      const ids = messages.map((m) => Number(m.liveMessageId)).filter((n) => Number.isFinite(n))
      if (ids.length) lastMessageIdRef.current = String(Math.max(...ids))
    }

    const mergeMessage = (incoming: LiveMessage) => {
      if ((incoming.auditStatusId ?? "MSG_VISIBLE") !== "MSG_VISIBLE") return
      const numericId = Number(incoming.liveMessageId)
      if (Number.isFinite(numericId)) {
        const current = Number(lastMessageIdRef.current || 0)
        if (!Number.isFinite(current) || numericId > current) {
          lastMessageIdRef.current = String(numericId)
        }
      }
      setState((prev) => {
        if (prev.messages.some((m) => m.liveMessageId === incoming.liveMessageId)) return prev
        const messages = [...prev.messages, incoming]
        return { ...prev, messages, messageCount: Math.max(prev.messageCount ?? 0, messages.length) }
      })
    }

    const refreshOnce = async () => {
      const result = await refreshLiveStateAction(sessionId)
      if (!closed && result.ok) {
        setState(result.state)
        syncLastMessageId(result.state.messages ?? [])
      }
    }

    const startPolling = () => {
      setRealtimeMode("poll")
      if (pollTimer) return
      pollTimer = setInterval(() => {
        void refreshOnce()
      }, LIVE_POLL_INTERVAL_MS)
    }
    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
    }

    if (typeof window !== "undefined" && "EventSource" in window) {
      const query = lastMessageIdRef.current
        ? `?lastMessageId=${encodeURIComponent(lastMessageIdRef.current)}`
        : ""
      es = new EventSource(`/api/live/sessions/${encodeURIComponent(sessionId)}/stream${query}`)
      es.onopen = () => {
        stopPolling()
        setRealtimeMode("sse")
      }
      es.addEventListener("message", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { message?: LiveMessage }
          if (data.message) mergeMessage(data.message)
        } catch {
          // 忽略非法事件
        }
      })
      es.addEventListener("state", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { state?: LiveSessionState }
          if (!data.state) return
          setState(data.state)
          syncLastMessageId(data.state.messages ?? [])
        } catch {
          // 忽略非法事件
        }
      })
      es.addEventListener("online", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { onlineCount?: number }
          if (typeof data.onlineCount === "number") setOnlineCount(data.onlineCount)
        } catch {
          // 忽略非法事件
        }
      })
      es.onerror = () => {
        // EventSource 会按服务端 retry(2s) 自动重连；重连期间用轮询兜底
        startPolling()
      }
    } else {
      startPolling()
    }

    return () => {
      closed = true
      stopPolling()
      if (es) es.close()
    }
  }, [initialState.session.liveSessionId])

  // cue 自动轮播模拟主播讲解节奏
  useEffect(() => {
    if (state.session.statusId !== "LS_LIVE" || state.cues.length === 0) return
    const timer = setInterval(() => {
      // 语音播报期间不切换讲解 cue，保证字幕高亮/口型/正在讲解商品与当前语音一致
      if (speakingRef.current) return
      setActiveCueSeq((seq) => {
        const idx = state.cues.findIndex((c) => c.cueSeq === seq)
        const next = state.cues[(idx + 1) % state.cues.length]
        if (next?.cueType === "PRODUCT_CARD" && next.productId) {
          setSelectedProductId(next.productId)
        }
        return next?.cueSeq ?? seq
      })
    }, 8000)
    return () => clearInterval(timer)
  }, [state.cues, state.session.statusId])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  const activeCue = useMemo(
    () => state.cues.find((c) => c.cueSeq === activeCueSeq) ?? state.cues[0] ?? null,
    [state.cues, activeCueSeq]
  )

  const selectedProduct: LiveProduct | null = useMemo(
    () => state.products.find((p) => p.productId === selectedProductId) ?? null,
    [state.products, selectedProductId]
  )

  const messages = useMemo(
    () => [...state.messages, ...pending],
    [state.messages, pending]
  )

  const handleSelectProduct = useCallback(
    async (product: LiveProduct) => {
      setSelectedProductId(product.productId)
      const result = await recordLiveProductClickAction(product.liveProductId)
      trackLiveEvent("live_product_click", {
        liveSessionId: state.session.liveSessionId,
        liveRoomId: state.session.liveRoomId,
        liveProductId: product.liveProductId,
        productId: product.productId,
        livePrice: product.livePrice ?? null,
        clickCount: result.ok ? result.clickCount : null,
        ok: result.ok,
      })
      if (result.ok) {
        setState((prev) => ({
          ...prev,
          products: prev.products.map((p) =>
            p.liveProductId === product.liveProductId
              ? { ...p, clickCount: result.clickCount }
              : p
          ),
        }))
      }
    },
    [state.session.liveSessionId, state.session.liveRoomId]
  )

  const handleAddToBag = useCallback(
    (product: LiveProduct) => {
      const price = Number(product.livePrice ?? 0)
      setBag((prev) => {
        const existing = prev.find((i) => i.liveProductId === product.liveProductId)
        const next = existing
          ? prev.map((i) =>
              i.liveProductId === product.liveProductId ? { ...i, qty: i.qty + 1 } : i
            )
          : [
              ...prev,
              {
                liveProductId: product.liveProductId,
                productId: product.productId,
                name: product.productName ?? product.productId,
                price: Number.isFinite(price) ? price : 0,
                image: product.productImage,
                qty: 1,
              },
            ]
        saveBag(next)
        return next
      })
      // 写入归因 cookie：后续在商品页/直播袋结算进入真实购物车时，服务端据此写入 cart.metadata
      rememberLiveAttribution({
        liveSessionId: state.session.liveSessionId,
        liveRoomId: state.session.liveRoomId,
        anchorType: "ROBOT",
      })
      trackLiveEvent("live_add_to_cart", {
        liveSessionId: state.session.liveSessionId,
        liveRoomId: state.session.liveRoomId,
        liveProductId: product.liveProductId,
        productId: product.productId,
        livePrice: product.livePrice ?? null,
        qty: 1,
      })
      setToast(`已加入直播袋：${product.productName ?? product.productId}`)
      setBagOpen(true)
    },
    [state.session.liveSessionId, state.session.liveRoomId]
  )

  const handleSend = useCallback(
    async (content: string) => {
      const tempId = `temp-${Date.now()}`
      const optimistic: LiveMessage = {
        liveMessageId: tempId,
        clientTempId: tempId,
        liveSessionId: state.session.liveSessionId,
        liveRoomId: state.room.liveRoomId,
        guestToken: guestTokenRef.current,
        roleTypeId: "VIEWER",
        msgType: "TEXT",
        content,
        auditStatusId: "MSG_VISIBLE",
        createdDate: new Date().toISOString(),
        pending: true,
      }
      setPending((prev) => [...prev, optimistic])
      const result = await sendLiveMessageAction({
        liveSessionId: state.session.liveSessionId,
        content,
        guestToken: guestTokenRef.current,
        clientTempId: tempId,
      })
      setPending((prev) => prev.filter((m) => m.clientTempId !== tempId))
      if (!result.ok) {
        trackLiveEvent("live_chat_send", {
          liveSessionId: state.session.liveSessionId,
          roleTypeId: "VIEWER",
          contentLength: content.length,
          ok: false,
          error: result.message,
        })
        throw new Error(result.message)
      }
      trackLiveEvent("live_chat_send", {
        liveSessionId: state.session.liveSessionId,
        roleTypeId: "VIEWER",
        contentLength: content.length,
        ok: true,
        messageId: result.message?.liveMessageId ?? null,
      })
      const refreshed = await refreshLiveStateAction(state.session.liveSessionId)
      if (refreshed.ok) {
        setState(refreshed.state)
        const ids = (refreshed.state.messages ?? [])
          .map((m) => Number(m.liveMessageId))
          .filter((n) => Number.isFinite(n))
        if (ids.length) lastMessageIdRef.current = String(Math.max(...ids))
      }
    },
    [state.session.liveSessionId, state.room.liveRoomId]
  )

  const handleShare = useCallback(async () => {
    const url = buildLiveShareUrl({
      sessionId: state.session.liveSessionId,
      inviter: guestTokenRef.current,
      channel: "share",
    })
    let channel = "copy"
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        setToast("分享链接已复制（含直播间与邀请来源）")
      } else {
        channel = "prompt"
        window.prompt("复制分享链接", url)
      }
    } catch {
      channel = "prompt"
      window.prompt("复制分享链接", url)
    }
    trackLiveEvent("live_share", {
      liveSessionId: state.session.liveSessionId,
      liveRoomId: state.session.liveRoomId,
      channel,
      url,
    })
  }, [state.session.liveSessionId, state.session.liveRoomId])

  const live = state.session.statusId === "LS_LIVE"

  return (
    <div className="flex min-h-screen flex-col bg-[#0e1015] text-white lg:h-screen lg:overflow-hidden">
      {/* 顶部房间条 */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 bg-[#12151d] px-4">
        <Link href="/live" className="text-sm text-white/60 hover:text-white" aria-label="返回直播广场">
          ← 广场
        </Link>
        <div className="h-4 w-px bg-white/15" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-bold">{state.room.roomName}</h1>
            <LiveStatusPill status={state.session.statusId} />
          </div>
        </div>
        <span
          className="hidden items-center gap-1 text-[11px] text-white/60 sm:flex"
          data-live-online={onlineCount ?? ""}
          data-live-realtime={realtimeMode}
          title={realtimeMode === "sse" ? "SSE 实时连接" : "轮询兜底中"}
        >
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              realtimeMode === "sse" ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {onlineCount !== null ? `${onlineCount} 在线` : "实时连接中"}
        </span>
        {clipEntry ? (
          <Link
            href={clipEntry.href}
            className="flex items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
            title="查看本场已发布切片"
            data-live-clip-entry="true"
          >
            本场切片
          </Link>
        ) : null}
        <button
          type="button"
          onClick={() => void handleShare()}
          data-live-track="live_share"
          title="复制带直播间与邀请来源的分享链接"
          className="flex items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
        >
          🔗 分享
        </button>
        <AiBadge text={state.robotConfig?.aiLabelText ?? "AI 虚拟主播讲解中"} />
        {state.session.recordingUrl && (
          <Link
            href={`/live/${encodeURIComponent(state.session.liveSessionId)}/replay`}
            className="flex items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
          >
            观看回放
          </Link>
        )}
        <button
          type="button"
          onClick={() => setBagOpen(true)}
          className="relative flex items-center gap-1.5 border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-bold text-accent transition-colors hover:bg-accent/25"
        >
          🛒 直播袋
          <span className="flex h-4 min-w-4 items-center justify-center bg-accent px-1 text-[10px] text-white">
            {bagCount(bag)}
          </span>
        </button>
      </header>

      {/* R-07 未成年人保护与个人信息提示 */}
      <div
        role="note"
        className="shrink-0 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-center text-[11px] leading-relaxed text-amber-200/90"
      >
        未成年人请在监护人陪同下观看，本直播间禁止未成年人打赏或大额消费；请勿在弹幕中透露手机号、身份证号等个人敏感信息。
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* 左：舞台 + 字幕 + 商品 + 脚本 */}
        <div className="min-h-0 overflow-y-auto">
          {/* 舞台：固定视口比例高度，保证字幕条与数字人同屏；lg 下略高 */}
          <div className="relative h-[42vh] min-h-[340px] w-full overflow-hidden bg-gradient-to-br from-[#1b2230] via-[#141821] to-[#2c2118] lg:h-[46vh]">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "radial-gradient(circle at 50% 42%, rgba(255,90,31,0.14), transparent 58%)",
              }}
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 pb-14 pt-6">
              <LiveRtcStage
                sessionId={initialState.session.liveSessionId}
                speaking={Boolean(speech.speakingKey)}
                live={live}
                avatarUrl={state.robotConfig?.avatarUrl}
              />
              <div className="text-center">
                <p className="text-lg font-black tracking-wide">{state.robotConfig?.configName ?? "AI 虚拟主播小C"}</p>
                <p className="mt-1 text-[11px] text-white/45">CarpAI MCP 驱动 · 口型随讲解语音实时驱动</p>
              </div>
            </div>

            <div className="absolute left-4 top-4 flex items-center gap-2">
              <LiveStatusPill status={state.session.statusId} />
              <span className="bg-black/45 px-2 py-0.5 text-[11px] text-white/80">
                {state.session.totalViewCount ?? 0} 观看 · 峰值 {state.session.peakViewerCount ?? 0}
              </span>
            </div>
            <div className="absolute right-4 top-4">
              <AiBadge />
            </div>

            {/* 字幕条 */}
            {activeCue?.cueText && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-5 pb-4 pt-12">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="bg-accent px-1.5 py-0.5 text-[10px] font-black">
                    {CUE_TYPE_TAG[activeCue.cueType] ?? "讲解"} {activeCue.cueSeq}
                  </span>
                  {activeCue.cueType === "PRODUCT_CARD" && activeCue.productId && (
                    <span className="text-[10px] text-accent">正在讲解 {activeCue.productId}</span>
                  )}
                  {activeCue.cueText && (
                    <button
                      type="button"
                      onClick={() =>
                        speech.speak(activeCue.cueText ?? "", `cue:${activeCue.scriptCueId}`, {
                          force: true,
                        })
                      }
                      title="用本地 TTS 朗读当前讲解词"
                      aria-label="朗读当前讲解词"
                      className={`ml-auto flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition-colors ${
                        speech.speakingKey?.startsWith(`cue:${activeCue.scriptCueId}#`)
                          ? "border-accent/60 bg-accent/25 text-accent"
                          : "border-white/20 bg-black/30 text-white/75 hover:border-accent/50 hover:text-accent"
                      }`}
                    >
                      {speech.speakingKey?.startsWith(`cue:${activeCue.scriptCueId}#`)
                        ? "🔊 播放中"
                        : "🔈 听讲解"}
                    </button>
                  )}
                </div>
                <p key={activeCue.scriptCueId} className="live-subtitle-line text-[13px] leading-relaxed text-white/90 md:text-sm">
                  {renderSubtitle(activeCue.cueText, speech.speakingText)}
                </p>
              </div>
            )}
          </div>

          {/* 正在讲解商品卡 */}
          {selectedProduct && (
            <section className="border-b border-white/10 bg-[#12151d] p-4">
              <div className="flex gap-4">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center bg-white/5 text-4xl" aria-hidden>
                  📦
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="line-clamp-2 text-sm font-bold text-white">{selectedProduct.productName}</h2>
                    <span className="shrink-0 bg-red-600/90 px-1.5 py-0.5 text-[10px] font-black">
                      {selectedProduct.lpStatusId === "LP_SHOWING" ? "讲解中" : "小黄车"}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-black text-red-400">{formatPrice(selectedProduct.livePrice, selectedProduct.currencyUomId ?? "CNY")}</span>
                    {selectedProduct.originalPrice && (
                      <span className="text-xs text-white/35 line-through">
                        {formatPrice(selectedProduct.originalPrice, selectedProduct.currencyUomId ?? "CNY")}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-white/45">
                    <span>点击 {selectedProduct.clickCount ?? 0}</span>
                    <span>成交 {selectedProduct.orderCount ?? 0}</span>
                    {selectedProduct.stockQuota != null && (
                      <span>
                        配额剩余 {Math.max(0, Number(selectedProduct.stockQuota) - Number(selectedProduct.stockSold ?? 0))}
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleAddToBag(selectedProduct)}
                      data-live-track="live_add_to_cart"
                      data-product-id={selectedProduct.productId}
                      className="flex-1 bg-red-600 py-2.5 text-[13px] font-black tracking-wider text-white transition-colors hover:bg-red-700"
                    >
                      加入购物车
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectProduct(selectedProduct)}
                      data-live-track="live_product_click"
                      data-product-id={selectedProduct.productId}
                      className="border border-white/20 px-4 py-2.5 text-[13px] text-white/80 hover:border-accent hover:text-accent"
                    >
                      刷新讲解
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 小黄车列表 */}
          <section className="p-4">
            <h3 className="mb-3 flex items-center gap-2 text-[13px] font-black tracking-wide text-white">
              <span className="flex h-5 w-5 items-center justify-center bg-accent text-[11px]">车</span>
              小黄车 · {state.products.length} 件直播专享品
            </h3>
            <div className="space-y-2">
              {state.products.map((p, idx) => {
                const active = p.productId === selectedProductId
                return (
                  <button
                    key={p.liveProductId}
                    type="button"
                    onClick={() => handleSelectProduct(p)}
                    data-live-track="live_product_click"
                    data-product-id={p.productId}
                    className={`flex w-full items-center gap-3 border p-2.5 text-left transition-colors ${
                      active ? "border-accent/70 bg-accent/10" : "border-white/10 bg-white/[0.03] hover:border-white/25"
                    }`}
                  >
                    <span className={`w-5 text-center font-mono text-sm font-black ${active ? "text-accent" : "text-white/40"}`}>
                      {idx + 1}
                    </span>
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center bg-white/5 text-2xl" aria-hidden>
                      📦
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-white/90">{p.productName ?? p.productId}</span>
                      <span className="mt-0.5 block text-[11px] text-white/40">
                        {p.productId} · 点击 {p.clickCount ?? 0}
                      </span>
                    </span>
                    <span className="shrink-0 text-[15px] font-black text-red-400">
                      {formatPrice(p.livePrice, p.currencyUomId ?? "CNY")}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* 讲解脚本序列 */}
          <section className="border-t border-white/10 p-4">
            <h3 className="mb-3 text-[13px] font-black tracking-wide text-white">讲解脚本（CUE 编排）</h3>
            <ol className="space-y-2">
              {state.cues.map((cue) => {
                const active = cue.cueSeq === activeCueSeq
                return (
                  <li key={cue.scriptCueId}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCueSeq(cue.cueSeq)
                        if (cue.cueType === "PRODUCT_CARD" && cue.productId) setSelectedProductId(cue.productId)
                      }}
                      className={`w-full border p-3 text-left transition-colors ${
                        active ? "border-accent/60 bg-accent/10" : "border-white/10 bg-white/[0.03] hover:border-white/25"
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-2 text-[10px]">
                        <span className="font-mono font-bold text-white/50">#{cue.cueSeq}</span>
                        <span className="bg-white/10 px-1.5 py-0.5 text-white/70">{CUE_TYPE_TAG[cue.cueType] ?? cue.cueType}</span>
                        <span className="text-white/35">{cue.cueStatusId}</span>
                      </div>
                      <p className={`line-clamp-2 text-xs leading-relaxed ${active ? "text-white/90" : "text-white/60"}`}>
                        {cue.cueText}
                      </p>
                    </button>
                  </li>
                )
              })}
            </ol>
            {mockMode && (
              <p className="mt-4 border border-amber-300/25 bg-amber-400/10 p-3 text-[11px] leading-relaxed text-amber-200/90">
                原型模式：弹幕由本地 MOCK 机器人即时应答，下单为模拟闭环；接入 OFBiz 真实服务后，
                问答由 CarpAI MCP 编排并实时查询价格库存（计划 T10），交易归因见 T8/T17。
              </p>
            )}
          </section>
        </div>

        {/* 右：弹幕（移动端固定高度） */}
        <div className="h-[480px] min-h-0 border-t border-white/10 lg:h-auto lg:border-l lg:border-t-0">
          <LiveChat messages={messages} onSend={handleSend} disabled={!live} />
        </div>
      </div>

      <LiveBagDrawer
        open={bagOpen}
        onClose={() => setBagOpen(false)}
        items={bag}
        onChange={(next) => {
          setBag(next)
          saveBag(next)
        }}
        session={state.session}
        mockMode={mockMode}
      />

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 bg-ink px-5 py-2.5 text-[13px] font-semibold text-white shadow-xl ring-1 ring-white/15">
          {toast}
        </div>
      )}
    </div>
  )
}
