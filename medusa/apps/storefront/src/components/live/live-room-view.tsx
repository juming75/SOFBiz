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
import { LIVE_AVATAR_PRESETS, resolveAvatarPreset } from "@/lib/live/avatars"
import { AiBadge, LiveStatusPill } from "./live-badges"
import { LiveRtcStage } from "./live-rtc-stage"
import { LiveChat } from "./live-chat"
import { LiveBagDrawer } from "./live-bag-drawer"
import { LiveStageControlBar, LiveStageOverlay } from "./live-stage-overlay"
import { LiveLanguageSwitcher } from "./live-language-switcher"
import { useLiveSpeech } from "./use-live-speech"
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"
import { isRtlLiveLocale } from "@/lib/live/i18n/locale"
import { localizedCueText, localizedProductName } from "@/lib/live/i18n/content"
import type { LiveI18nKey } from "@/lib/live/i18n/dictionaries"

/** CUE 类型标签按当前 locale 取字典文案，未知类型回退原始类型码 */
function cueTypeLabel(t: (key: LiveI18nKey | string) => string, type?: string | null): string {
  if (type === "TALK" || type === "PRODUCT_CARD" || type === "COUPON") {
    return t(`cueTag${type}`)
  }
  return type ?? t("cueTagTALK")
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
  // 主播形象库切换（P1）：默认选中 robotConfig.avatarUrl 对应的预置形象
  const [avatarPresetId, setAvatarPresetId] = useState<string>(
    () => resolveAvatarPreset(initialState.robotConfig?.avatarUrl).id
  )
  const avatarPreset =
    LIVE_AVATAR_PRESETS.find((p) => p.id === avatarPresetId) ?? LIVE_AVATAR_PRESETS[0]
  const speech = useLiveSpeech()
  const { locale, t } = useLiveLocale()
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
  // 淘宝式舞台卡全屏目标（LiveStageControlBar 的全屏按钮消费）
  const stageRef = useRef<HTMLDivElement>(null)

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
      // 用当前语种的讲解 cue 文本作为循环轨素材（若无 cue 则跳过，只保留实时轨）
      const cues =
        initialState.cues
          ?.map((c) => localizedCueText(c, locale))
          .filter(Boolean) ?? []
      if (cues.length > 0) {
        speech.startLoop(cues, locale)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    initialState.session.liveSessionId,
    initialState.room.liveRoomId,
    initialState.room.storeId,
    mockMode,
    locale,
  ])

  // 切换语言后同步给语音单例，后续入队朗读按新语种选择 TTS 通道
  useEffect(() => {
    speech.setLocale(locale)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])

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

  // 当前讲解词按 locale 选择（英语命中前端演示译文，其余回退 cue 原文）
  const activeCueText = useMemo(
    () => localizedCueText(activeCue, locale),
    [activeCue, locale]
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
                // 入袋时按当前语言快照商品名；切换语言后袋内保留加入时文案（购物车快照语义）
                name: localizedProductName(product, locale),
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
      setToast(t("addedToBag", { name: localizedProductName(product, locale) }))
      setBagOpen(true)
    },
    [state.session.liveSessionId, state.session.liveRoomId, locale, t]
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
        locale,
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
    [state.session.liveSessionId, state.room.liveRoomId, locale]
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
        setToast(t("shareCopied"))
      } else {
        channel = "prompt"
        window.prompt(t("copySharePrompt"), url)
      }
    } catch {
      channel = "prompt"
      window.prompt(t("copySharePrompt"), url)
    }
    trackLiveEvent("live_share", {
      liveSessionId: state.session.liveSessionId,
      liveRoomId: state.session.liveRoomId,
      channel,
      url,
    })
  }, [state.session.liveSessionId, state.session.liveRoomId, t])

  const live = state.session.statusId === "LS_LIVE"

  // 淘宝式舞台圆钮：在真实 CUE 讲解序列中上/下切换；切到商品卡 CUE 时同步选中商品
  const goCue = useCallback(
    (delta: number) => {
      if (state.cues.length === 0) return
      setActiveCueSeq((seq) => {
        const idx = state.cues.findIndex((c) => c.cueSeq === seq)
        const base = idx < 0 ? 0 : idx
        const next = state.cues[(base + delta + state.cues.length) % state.cues.length]
        if (next?.cueType === "PRODUCT_CARD" && next.productId) {
          setSelectedProductId(next.productId)
        }
        return next?.cueSeq ?? seq
      })
    },
    [state.cues]
  )

  // “全部商品”胶囊：平滑滚动到本页真实挂接商品列表（小黄车区块）
  const scrollToProducts = useCallback(() => {
    document
      .getElementById("live-product-list")
      ?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [])

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0e1015] text-white lg:h-[calc(100dvh_-_65px)] lg:min-h-0 lg:overflow-hidden"
      data-live-locale={locale}
      lang={locale}
      dir={isRtlLiveLocale(locale) ? "rtl" : "ltr"}
    >
      {/* 顶部房间条 */}
      <header className="flex h-14 shrink-0 items-center gap-2 overflow-x-auto border-b border-white/10 bg-[#12151d] px-3 sm:gap-3 sm:px-4">
        <Link href="/live" className="shrink-0 text-sm text-white/60 hover:text-white" aria-label={t("plaza")}>
          ← {t("plaza")}
        </Link>
        <div className="h-4 w-px shrink-0 bg-white/15" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-bold">{state.room.roomName}</h1>
            <LiveStatusPill status={state.session.statusId} />
          </div>
        </div>
        <span
          className="hidden shrink-0 items-center gap-1 text-[11px] text-white/60 md:flex"
          data-live-online={onlineCount ?? ""}
          data-live-realtime={realtimeMode}
          title={realtimeMode === "sse" ? t("sseConnectedTitle") : t("pollingTitle")}
        >
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              realtimeMode === "sse" ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {onlineCount !== null ? t("online", { n: onlineCount }) : t("connecting")}
        </span>
        <LiveLanguageSwitcher />
        {clipEntry ? (
          <Link
            href={clipEntry.href}
            className="flex shrink-0 items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
            title={t("clipTitle")}
            data-live-clip-entry="true"
          >
            {t("clipThisSession")}
          </Link>
        ) : null}
        <button
          type="button"
          onClick={() => void handleShare()}
          data-live-track="live_share"
          title={t("shareTitle")}
          className="flex shrink-0 items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
        >
          🔗 {t("share")}
        </button>
        <AiBadge
          text={
            // robotConfig.aiLabelText 当前是中文权威种子，仅中文 locale 直接使用；
            // 外语统一用字典文案，阶段 2 配置多语字段后在此按 locale 选取
            locale === "zh-CN"
              ? (state.robotConfig?.aiLabelText ?? t("aiBadgeFallback"))
              : t("aiBadgeFallback")
          }
        />
        {state.session.recordingUrl && (
          <Link
            href={`/live/${encodeURIComponent(state.session.liveSessionId)}/replay`}
            className="flex shrink-0 items-center gap-1 border border-white/20 px-2.5 py-1.5 text-xs text-white/80 transition-colors hover:border-accent/60 hover:text-accent"
          >
            {t("replay")}
          </Link>
        )}
        <button
          type="button"
          onClick={() => setBagOpen(true)}
          className="relative flex shrink-0 items-center gap-1.5 border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-bold text-accent transition-colors hover:bg-accent/25"
        >
          🛒 {t("liveBag")}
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
        {t("minorNotice")}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-3 lg:p-3 lg:pt-2">
        {/* 左：淘宝式深色舞台卡（舞台覆盖层 + 控件条 + 字幕 + 商品 + 脚本），卡内滚动 */}
        <div className="min-h-0 overflow-y-auto">
         <div className="flex min-h-full flex-col lg:overflow-hidden lg:rounded-2xl lg:bg-[#12151d] lg:shadow-[0_20px_48px_-28px_rgba(0,0,0,0.85)] lg:ring-1 lg:ring-white/10">
          {/* 舞台：固定视口比例高度，保证字幕条与数字人同屏；lg 下略高 */}
          <div
            ref={stageRef}
            className="relative h-[42vh] min-h-[340px] w-full overflow-hidden bg-gradient-to-br from-[#1b2230] via-[#141821] to-[#2c2118] lg:h-[46vh]"
          >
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
                avatarUrl={avatarPreset.url}
                anchor={avatarPreset.anchor}
                lipSync={avatarPreset.lipSync}
                talkVideoUrl={avatarPreset.talkVideoUrl}
              />
              <div className="text-center">
                <p className="text-lg font-black tracking-wide">{avatarPreset.displayName}</p>
                <p className="mt-1 text-[11px] text-white/45">
                  {avatarPreset.lipSync
                    ? t("engineLip")
                    : avatarPreset.talkVideoUrl
                      ? t("engineVideo")
                      : t("engineStatic")}
                </p>
              </div>
            </div>

            <LiveStageOverlay
              roomName={state.room.roomName}
              statusId={state.session.statusId}
              avatarUrl={avatarPreset.url}
              onlineCount={onlineCount}
              realtimeMode={realtimeMode}
              totalViewCount={state.session.totalViewCount}
              peakViewerCount={state.session.peakViewerCount}
              productCount={state.products.length}
              cueNavAvailable={state.cues.length > 1}
              onPrevCue={() => goCue(-1)}
              onNextCue={() => goCue(1)}
              onShowProducts={scrollToProducts}
            />
            <div className="absolute right-4 top-4 z-10">
              <AiBadge />
            </div>

            {/* 字幕条（文案随 locale；朗读语种由 speech player 当前 locale 决定） */}
            {activeCue && activeCueText && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-5 pb-4 pt-12">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="bg-accent px-1.5 py-0.5 text-[10px] font-black">
                    {cueTypeLabel(t, activeCue.cueType)} {activeCue.cueSeq}
                  </span>
                  {activeCue.cueType === "PRODUCT_CARD" && activeCue.productId && (
                    <span className="text-[10px] text-accent">
                      {t("explainingProduct", { id: activeCue.productId })}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      speech.speak(activeCueText, `cue:${activeCue.scriptCueId}`, {
                        force: true,
                        lang: locale,
                      })
                    }
                    title={t("ttsListenTitle")}
                    aria-label={t("ttsListenTitle")}
                    className={`ml-auto flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition-colors ${
                      speech.speakingKey?.startsWith(`cue:${activeCue.scriptCueId}#`)
                        ? "border-accent/60 bg-accent/25 text-accent"
                        : "border-white/20 bg-black/30 text-white/75 hover:border-accent/50 hover:text-accent"
                    }`}
                  >
                    {speech.speakingKey?.startsWith(`cue:${activeCue.scriptCueId}#`)
                      ? `🔊 ${t("ttsPlaying")}`
                      : `🔈 ${t("ttsListen")}`}
                  </button>
                </div>
                <p key={activeCue.scriptCueId} className="live-subtitle-line text-[13px] leading-relaxed text-white/90 md:text-sm">
                  {renderSubtitle(activeCueText, speech.speakingText)}
                </p>
              </div>
            )}
          </div>

          {/* 淘宝式舞台控件条：分享 / AI 语音 / 商品 / 商品袋 / 全屏，全部接既有真实动作 */}
          <LiveStageControlBar
            stageRef={stageRef}
            bagCount={bagCount(bag)}
            voiceEnabled={speech.enabled}
            onShare={() => void handleShare()}
            onToggleVoice={() => speech.toggle()}
            onOpenBag={() => setBagOpen(true)}
            onShowProducts={scrollToProducts}
          />

          {/* 主播形象库切换（P1：真人照片 + AI 虚拟机器人两组，锚点逐张实机标定；店铺自助上传列为 P2） */}
          <section
            aria-label={t("avatarSection")}
            className="space-y-1.5 border-b border-white/10 bg-[#12151d] px-4 py-2.5"
          >
            {(["photo", "robot"] as const).map((group) => (
              <div key={group} className="flex items-center gap-2">
                <span className="flex w-14 shrink-0 flex-col text-[10px] font-black leading-tight text-white/55">
                  {group === "robot" ? t("avatarGroupRobot") : t("avatarGroupPhoto")}
                  <span className="mt-0.5 font-normal text-white/30">
                    {group === "robot" ? t("avatarAiGenerated") : t("avatarStoreAsset")}
                  </span>
                </span>
                <div className="flex flex-1 items-center gap-2 overflow-x-auto pb-0.5">
                  {LIVE_AVATAR_PRESETS.filter((p) => p.group === group).map((p) => {
                    const active = p.id === avatarPresetId
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setAvatarPresetId(p.id)}
                        aria-pressed={active}
                        title={
                          p.lipSync
                            ? p.displayName
                            : t("avatarSideProfileTitle", { name: p.displayName })
                        }
                        data-avatar-preset={p.id}
                        className={`flex shrink-0 items-center gap-2 rounded-full border py-1 pl-1 pr-3 transition-colors ${
                          active
                            ? "border-accent bg-accent/15 text-white"
                            : "border-white/15 bg-white/5 text-white/65 hover:border-accent/50 hover:text-white"
                        }`}
                      >
                        <img
                          src={p.url}
                          alt=""
                          loading="lazy"
                          className="h-8 w-8 rounded-full object-cover"
                        />
                        <span className="text-[11px] font-bold">{p.displayName.split(" · ")[0]}</span>
                        {group === "robot" && (
                          <span className="rounded bg-cyan-400/15 px-1 py-px text-[9px] leading-tight text-cyan-200/90">
                            3D
                          </span>
                        )}
                        {!p.lipSync && p.group === "photo" && (
                          <span className="rounded bg-white/10 px-1 py-px text-[9px] leading-tight text-white/55">
                            {t("avatarStaticBadge")}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </section>

          {/* 正在讲解商品卡 */}
          {selectedProduct && (
            <section className="border-b border-white/10 bg-[#12151d] p-4">
              <div className="flex gap-4">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center bg-white/5 text-4xl" aria-hidden>
                  📦
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="line-clamp-2 text-sm font-bold text-white">
                      {localizedProductName(selectedProduct, locale)}
                    </h2>
                    <span className="shrink-0 bg-red-600/90 px-1.5 py-0.5 text-[10px] font-black">
                      {selectedProduct.lpStatusId === "LP_SHOWING"
                        ? t("badgeExplaining")
                        : t("badgeInCart")}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-black text-red-400">{formatPrice(selectedProduct.livePrice, selectedProduct.currencyUomId ?? "CNY", t("priceQuote"))}</span>
                    {selectedProduct.originalPrice && (
                      <span className="text-xs text-white/35 line-through">
                        {formatPrice(selectedProduct.originalPrice, selectedProduct.currencyUomId ?? "CNY", t("priceQuote"))}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-white/45">
                    <span>{t("statClicks", { n: selectedProduct.clickCount ?? 0 })}</span>
                    <span>{t("statOrders", { n: selectedProduct.orderCount ?? 0 })}</span>
                    {selectedProduct.stockQuota != null && (
                      <span>
                        {t("statQuotaLeft", {
                          n: Math.max(
                            0,
                            Number(selectedProduct.stockQuota) -
                              Number(selectedProduct.stockSold ?? 0)
                          ),
                        })}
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
                      {t("addToCart")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectProduct(selectedProduct)}
                      data-live-track="live_product_click"
                      data-product-id={selectedProduct.productId}
                      className="border border-white/20 px-4 py-2.5 text-[13px] text-white/80 hover:border-accent hover:text-accent"
                    >
                      {t("refreshCue")}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 小黄车列表（“全部商品”胶囊平滑滚动定位到此区块） */}
          <section id="live-product-list" className="scroll-mt-3 p-4">
            <h3 className="mb-3 flex items-center gap-2 text-[13px] font-black tracking-wide text-white">
              <span className="flex h-5 min-w-5 items-center justify-center bg-accent px-1 text-[10px]">
                {t("cartMark")}
              </span>
              {t("cartTitle", { n: state.products.length })}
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
                      <span className="block truncate text-[13px] font-bold text-white/90">
                        {localizedProductName(p, locale)}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-white/40">
                        {t("cartItemMeta", { id: p.productId, n: p.clickCount ?? 0 })}
                      </span>
                    </span>
                    <span className="shrink-0 text-[15px] font-black text-red-400">
                      {formatPrice(p.livePrice, p.currencyUomId ?? "CNY", t("priceQuote"))}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* 讲解脚本序列 */}
          <section className="border-t border-white/10 p-4">
            <h3 className="mb-3 text-[13px] font-black tracking-wide text-white">{t("scriptTitle")}</h3>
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
                        <span className="bg-white/10 px-1.5 py-0.5 text-white/70">
                          {cueTypeLabel(t, cue.cueType)}
                        </span>
                        <span className="text-white/35">{cue.cueStatusId}</span>
                      </div>
                      <p className={`line-clamp-2 text-xs leading-relaxed ${active ? "text-white/90" : "text-white/60"}`}>
                        {localizedCueText(cue, locale)}
                      </p>
                    </button>
                  </li>
                )
              })}
            </ol>
            {mockMode && (
              <p className="mt-4 border border-amber-300/25 bg-amber-400/10 p-3 text-[11px] leading-relaxed text-amber-200/90">
                {t("mockNotice")}
              </p>
            )}
          </section>
         </div>
        </div>

        {/* 右：淘宝风格白色“聊天互动”卡片（移动端固定高度，保持原有堆叠可达性）；
            底部预留空间避让全局 AI 导购悬浮钮，避免遮挡发送键 */}
        <div className="h-[480px] min-h-0 px-3 pb-20 pt-0 lg:h-auto lg:min-h-0 lg:pb-[4.75rem] lg:pl-0 lg:pr-0 lg:pt-0">
          <LiveChat messages={messages} onSend={handleSend} disabled={!live} variant="light" />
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
