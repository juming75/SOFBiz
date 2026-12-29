"use client"

/**
 * 淘宝风格直播间舞台覆盖层（PC 双栏改造的增量展示组件）。
 *
 * 只承载展示与既有动作的接线，不持有直播业务状态：
 * - LiveStageOverlay：舞台内的主播信息胶囊、CUE 上下切换圆钮、右下“全部商品”胶囊；
 * - LiveStageControlBar：舞台下方控件条（分享 / AI 语音 / 商品 / 商品袋 / 全屏）。
 *
 * 数据纪律：不展示无数据源的粉丝数、关注按钮、种草榜或热销榜；
 * 胶囊与角标只消费场次状态、SSE 在线人数、累计/峰值观看、真实挂接商品数与商品袋数量。
 *
 * 新增短文案集中在本文件的 STAGE_TEXT（覆盖直播域 11 个语种），
 * 避免改动并行会话正在扩展的 lib/live/i18n 共享字典；其余文案继续走 useLiveLocale 的 t()。
 */

import { useEffect, useState, type RefObject } from "react"
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"
import { isRtlLiveLocale, type LiveLocale } from "@/lib/live/i18n/locale"
import { LiveStatusPill } from "./live-badges"

type StageTextKey =
  | "allProducts"
  | "prevCue"
  | "nextCue"
  | "products"
  | "bag"
  | "enterFullscreen"
  | "exitFullscreen"

// Partial + en-US 兜底：直播语种由并行切片持续扩展（如 sw），未覆盖的新语种回退英文短词
const STAGE_TEXT: Partial<Record<LiveLocale, Record<StageTextKey, string>>> = {
  "zh-CN": {
    allProducts: "全部商品",
    prevCue: "上一个讲解",
    nextCue: "下一个讲解",
    products: "商品",
    bag: "商品袋",
    enterFullscreen: "进入全屏",
    exitFullscreen: "退出全屏",
  },
  "en-US": {
    allProducts: "All products",
    prevCue: "Previous cue",
    nextCue: "Next cue",
    products: "Products",
    bag: "Bag",
    enterFullscreen: "Enter fullscreen",
    exitFullscreen: "Exit fullscreen",
  },
  "fr-FR": {
    allProducts: "Tous les produits",
    prevCue: "Cue précédent",
    nextCue: "Cue suivant",
    products: "Produits",
    bag: "Panier",
    enterFullscreen: "Plein écran",
    exitFullscreen: "Quitter le plein écran",
  },
  "ru-RU": {
    allProducts: "Все товары",
    prevCue: "Пред. реплика",
    nextCue: "След. реплика",
    products: "Товары",
    bag: "Корзина",
    enterFullscreen: "На весь экран",
    exitFullscreen: "Выйти из полноэкранного режима",
  },
  "vi-VN": {
    allProducts: "Tất cả sản phẩm",
    prevCue: "Dẫn trước",
    nextCue: "Dẫn tiếp",
    products: "Sản phẩm",
    bag: "Giỏ hàng",
    enterFullscreen: "Toàn màn hình",
    exitFullscreen: "Thoát toàn màn hình",
  },
  "th-TH": {
    allProducts: "สินค้าทั้งหมด",
    prevCue: "คิวก่อนหน้า",
    nextCue: "คิวถัดไป",
    products: "สินค้า",
    bag: "ตะกร้า",
    enterFullscreen: "เต็มจอ",
    exitFullscreen: "ออกจากเต็มจอ",
  },
  "km-KH": {
    allProducts: "ផលិតផលទាំងអស់",
    prevCue: "វគ្គមុន",
    nextCue: "វគ្គបន្ទាប់",
    products: "ផលិតផល",
    bag: "កន្ត្រកទំនិញ",
    enterFullscreen: "ពេញអេក្រង់",
    exitFullscreen: "ចាកចេញពីអេក្រង់ពេញ",
  },
  "lo-LA": {
    allProducts: "ສິນຄ້າທັງໝົດ",
    prevCue: "ຄິວກ່ອນໜ້າ",
    nextCue: "ຄິວຖັດໄປ",
    products: "ສິນຄ້າ",
    bag: "ກະເປົາ",
    enterFullscreen: "ເຕັມຈໍ",
    exitFullscreen: "ອອກຈາກເຕັມຈໍ",
  },
  "de-DE": {
    allProducts: "Alle Produkte",
    prevCue: "Vorheriger Cue",
    nextCue: "Nächster Cue",
    products: "Produkte",
    bag: "Warenkorb",
    enterFullscreen: "Vollbild",
    exitFullscreen: "Vollbild beenden",
  },
  "my-MM": {
    allProducts: "ကုန်ပစ္စည်းအားလုံး",
    prevCue: "ယခင် ဇာတ်ညွှန်း",
    nextCue: "နောက် ဇာတ်ညွှန်း",
    products: "ကုန်ပစ္စည်း",
    bag: "အိတ်",
    enterFullscreen: "မျက်နှာပြင်အပြည့်",
    exitFullscreen: "မျက်နှာပြင်အပြည့်မှ ထွက်ရန်",
  },
  ar: {
    allProducts: "كل المنتجات",
    prevCue: "المقطع السابق",
    nextCue: "المقطع التالي",
    products: "المنتجات",
    bag: "الحقيبة",
    enterFullscreen: "ملء الشاشة",
    exitFullscreen: "الخروج من ملء الشاشة",
  },
}

function useStageText(): Record<StageTextKey, string> {
  const { locale } = useLiveLocale()
  return STAGE_TEXT[locale] ?? STAGE_TEXT["en-US"]!
}

function BagIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007ZM8.625 10.5a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm7.5 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" />
    </svg>
  )
}

function ShareIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 1 0 0 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186 9.566-5.314m-9.566 7.5 9.566 5.314m0 0a2.25 2.25 0 1 0 3.935 2.186 2.25 2.25 0 0 0-3.935-2.186Zm0-12.814a2.25 2.25 0 1 0 3.933-2.185 2.25 2.25 0 0 0-3.933 2.185Z" />
    </svg>
  )
}

function GridIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z" />
    </svg>
  )
}

function ExpandIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
    </svg>
  )
}

function CompressIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9 3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5 5.25 5.25" />
    </svg>
  )
}

function SpeakerIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className={className} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z" />
    </svg>
  )
}

function ChevronIcon({ direction, className = "h-5 w-5" }: { direction: "up" | "down"; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} className={className} aria-hidden>
      {direction === "up" ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 15.75 7.5-7.5 7.5 7.5" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
      )}
    </svg>
  )
}

export interface LiveStageOverlayProps {
  roomName: string
  statusId: string
  avatarUrl?: string | null
  onlineCount: number | null
  realtimeMode: "connecting" | "sse" | "poll"
  totalViewCount?: number | null
  peakViewerCount?: number | null
  productCount: number
  cueNavAvailable: boolean
  onPrevCue: () => void
  onNextCue: () => void
  onShowProducts: () => void
}

/** 舞台内覆盖层：主播信息胶囊 + CUE 切换圆钮 + 全部商品胶囊（均为真实数据/动作）。 */
export function LiveStageOverlay({
  roomName,
  statusId,
  avatarUrl,
  onlineCount,
  realtimeMode,
  totalViewCount,
  peakViewerCount,
  productCount,
  cueNavAvailable,
  onPrevCue,
  onNextCue,
  onShowProducts,
}: LiveStageOverlayProps) {
  const { t, locale } = useLiveLocale()
  const text = useStageText()
  const rtl = isRtlLiveLocale(locale)

  return (
    <>
      {/* 左上：主播信息胶囊（头像 + 名称 + 真实在线/观看 + 状态）；不放置无数据源的关注按钮 */}
      <div className="pointer-events-auto absolute left-3 top-3 z-20 flex max-w-[calc(100%-6.5rem)] items-center gap-2 rounded-full bg-black/45 py-1 pl-1 pr-3 ring-1 ring-white/15 backdrop-blur-sm sm:left-4 sm:top-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-accent/70 to-[#7a2c10] text-sm font-black text-white">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            (roomName || "L").slice(0, 1)
          )}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-bold leading-tight text-white">{roomName}</span>
            <LiveStatusPill status={statusId} />
          </span>
          <span
            className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-white/70"
            title={t("viewsPeak", {
              views: totalViewCount ?? 0,
              peak: peakViewerCount ?? 0,
            })}
          >
            <span
              className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                realtimeMode === "sse" ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {onlineCount !== null ? t("online", { n: onlineCount }) : t("connecting")}
          </span>
        </span>
      </div>

      {/* 左缘/右缘上下切换圆钮：映射到真实 CUE 讲解序列的上/下一条 */}
      {cueNavAvailable && (
        <>
          <button
            type="button"
            onClick={onPrevCue}
            aria-label={text.prevCue}
            title={text.prevCue}
            data-live-cue-nav="prev"
            className={`absolute left-2 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white/85 ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-black/60 hover:text-white sm:left-3 ${
              rtl ? "rotate-180" : ""
            }`}
          >
            <ChevronIcon direction="up" />
          </button>
          <button
            type="button"
            onClick={onNextCue}
            aria-label={text.nextCue}
            title={text.nextCue}
            data-live-cue-nav="next"
            className={`absolute right-2 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white/85 ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-black/60 hover:text-white sm:right-3 ${
              rtl ? "rotate-180" : ""
            }`}
          >
            <ChevronIcon direction="down" />
          </button>
        </>
      )}

      {/* 右下：淘宝式“全部商品 (N)”深色胶囊；N 为 OFBiz 真实挂接商品数，点击平滑滚动到小黄车列表 */}
      <button
        type="button"
        onClick={onShowProducts}
        data-live-products-pill="true"
        title={text.products}
        className="absolute bottom-[9.25rem] right-3 z-20 flex items-center gap-1.5 rounded-full bg-black/55 py-1.5 pl-2 pr-3 text-[12px] font-bold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-black/70 sm:bottom-36 sm:right-4 lg:bottom-32"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-white">
          <BagIcon className="h-3.5 w-3.5" />
        </span>
        <span className="whitespace-nowrap">
          {text.allProducts} <span className="text-white/80">({productCount})</span>
        </span>
        <ChevronIcon direction="down" className="h-3.5 w-3.5 text-white/70" />
      </button>
    </>
  )
}

export interface LiveStageControlBarProps {
  stageRef: RefObject<HTMLDivElement | null>
  bagCount: number
  voiceEnabled: boolean
  onShare: () => void
  onToggleVoice: () => void
  onOpenBag: () => void
  onShowProducts: () => void
}

/** 舞台下方淘宝式控件条：只放有真实行为的控件，不放假画质/假弹幕开关。 */
export function LiveStageControlBar({
  stageRef,
  bagCount,
  voiceEnabled,
  onShare,
  onToggleVoice,
  onOpenBag,
  onShowProducts,
}: LiveStageControlBarProps) {
  const { t } = useLiveLocale()
  const text = useStageText()
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const toggleFullscreen = () => {
    const el = stageRef.current
    if (!el) return
    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else {
      void el.requestFullscreen?.()
    }
  }

  const iconButtonClass =
    "flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold text-white/70 transition-colors hover:bg-white/10 hover:text-white"

  return (
    <div
      className="flex shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-[#0d1017] px-2.5 py-2 sm:px-3"
      data-live-stage-control-bar="true"
    >
      <div className="flex min-w-0 items-center gap-0.5">
        <button type="button" onClick={onShare} className={iconButtonClass} title={t("shareTitle")} aria-label={t("share")}>
          <ShareIcon />
          <span className="hidden sm:inline">{t("share")}</span>
        </button>
        <button
          type="button"
          onClick={onToggleVoice}
          aria-pressed={voiceEnabled}
          className={`${iconButtonClass} ${voiceEnabled ? "bg-accent/15 text-accent hover:bg-accent/25 hover:text-accent" : ""}`}
          title={voiceEnabled ? t("voiceOnTitle") : t("voiceOffTitle")}
          aria-label={voiceEnabled ? t("voiceOnTitle") : t("voiceOffTitle")}
        >
          <SpeakerIcon />
          <span className="hidden sm:inline">{voiceEnabled ? t("voiceOnLabel") : t("voiceOffLabel")}</span>
        </button>
      </div>

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onShowProducts}
          className={iconButtonClass}
          title={text.products}
          aria-label={text.products}
          data-live-bar-products="true"
        >
          <GridIcon />
          <span className="hidden md:inline">{text.products}</span>
        </button>
        <button
          type="button"
          onClick={onOpenBag}
          className={`${iconButtonClass} relative`}
          title={t("liveBag")}
          aria-label={t("liveBag")}
          data-live-bar-bag="true"
        >
          <BagIcon />
          <span className="hidden md:inline">{text.bag}</span>
          {bagCount > 0 && (
            <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-black text-white">
              {bagCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          className={iconButtonClass}
          title={isFullscreen ? text.exitFullscreen : text.enterFullscreen}
          aria-label={isFullscreen ? text.exitFullscreen : text.enterFullscreen}
          data-live-fullscreen="true"
        >
          {isFullscreen ? <CompressIcon /> : <ExpandIcon />}
        </button>
      </div>
    </div>
  )
}
