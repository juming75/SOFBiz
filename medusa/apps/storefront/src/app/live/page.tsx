import type { Metadata } from "next"
import Link from "next/link"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { LiveSquareCard } from "@/components/live/live-square-card"
import { AiBadge } from "@/components/live/live-badges"
import { LIVE_MOCK_PUBLIC } from "@/lib/live/config"
import { listLiveRooms, listLiveSessions } from "@/lib/live/client"
import { LiveDirSync } from "@/lib/live/i18n/live-dir-sync"
import type { LiveRoomListResponse } from "@/lib/live/types"

export const metadata: Metadata = {
  title: "直播广场 · SOFBiz 工业品供应链",
  description: "AI 虚拟主播带你看工厂、讲参数、实时报价，直播间专享价与满减券限时领取。",
  keywords: ["工业品直播", "AI 虚拟主播", "工厂直播", "直播专享价", "SOFBiz"],
  alternates: { canonical: "/live" },
  openGraph: {
    title: "SOFBiz 直播广场 · AI 虚拟主播带你看工厂",
    description: "工厂源头直播、工业品参数讲解、实时价格库存问答，直播间专享价与满减券限时领取。",
    url: "/live",
    siteName: "SOFBiz 工业品供应链",
    locale: "zh_CN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "SOFBiz 直播广场",
    description: "AI 虚拟主播带你看工厂、讲参数、实时报价，直播间专享价与满减券限时领取。",
  },
}

export const dynamic = "force-dynamic"

export default async function LiveSquarePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const resolved = searchParams ? await searchParams : {}
  const langParam = resolved.lang
  const urlLang = Array.isArray(langParam) ? (langParam[0] ?? null) : (langParam ?? null)
  let roomsResp: LiveRoomListResponse = { items: [], count: 0 }
  let serviceError: string | null = null
  try {
    roomsResp = await listLiveRooms()
  } catch (error) {
    // 真实模式且 OFBiz 不可用：保留页面骨架并展示可理解的错误态（mock 模式不会走到这里）
    serviceError = error instanceof Error ? error.message : "直播服务暂时不可用"
  }

  // 取每个房间最近场次（在播优先）以生成直播间直达链接
  const cards = await Promise.all(
    roomsResp.items.map(async (room) => {
      const sessions = await listLiveSessions(room.liveRoomId).catch(() => ({ items: [] }))
      const session =
        sessions.items.find((s) => s.statusId === "LS_LIVE") ??
        sessions.items[0] ??
        null
      return { room, session }
    })
  )

  const liveCount = cards.filter(
    (c) => c.room.statusId === "LR_LIVE" || c.session?.statusId === "LS_LIVE"
  ).length

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f7f9]">
      <LiveDirSync urlLang={urlLang} />
      <SiteHeader />

      <main className="flex-1">
        {/* 顶部 Banner */}
        <section className="border-b border-white/10 bg-ink text-white">
          <div className="shell flex flex-col gap-4 py-10 md:py-14">
            <div className="flex flex-wrap items-center gap-3">
              <span className="border border-red-500/60 bg-red-600 px-2 py-0.5 text-[11px] font-bold tracking-widest">
                LIVE
              </span>
              <AiBadge text="AI 虚拟主播 · 7×24 小时讲解" />
              {LIVE_MOCK_PUBLIC && (
                <span className="border border-amber-300/50 bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-200">
                  原型演示数据（MOCK）
                </span>
              )}
            </div>
            <h1 className="text-3xl font-black tracking-tight md:text-4xl">
              SOFBiz 直播广场
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-white/65">
              与货架商城并列的第二购物形态：工厂源头直播、工业品参数讲解、实时价格库存问答、
              直播间专享价与满减券。直播间归属各店铺，交易、售后与发票均由对应企业主体承担。
            </p>
            <div className="flex flex-wrap gap-6 pt-2 text-center">
              <div>
                <div className="text-2xl font-black text-accent">{liveCount}</div>
                <div className="text-[11px] text-white/50">正在直播</div>
              </div>
              <div>
                <div className="text-2xl font-black text-accent">{roomsResp.count}</div>
                <div className="text-[11px] text-white/50">直播间</div>
              </div>
              <div>
                <div className="text-2xl font-black text-accent">1 店 1 间</div>
                <div className="text-[11px] text-white/50">店铺专属直播间</div>
              </div>
            </div>
          </div>
        </section>

        {/* 房间网格 */}
        <section className="shell py-10">
          <div className="mb-6 flex items-end justify-between">
            <div>
              <h2 className="text-lg font-bold text-ink">全部直播间</h2>
              <p className="mt-1 text-xs text-slate">在播房间优先展示，预告房间可查看开播时间</p>
            </div>
            <Link href="/products" className="text-xs text-ink/60 underline-offset-4 hover:text-accent hover:underline">
              切换到货架商城 →
            </Link>
          </div>

          {serviceError && (
            <div
              role="alert"
              className="mb-6 flex flex-col gap-2 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 md:flex-row md:items-center md:justify-between"
            >
              <div>
                <p className="font-semibold">直播服务暂时不可用</p>
                <p className="mt-0.5 text-xs text-red-700/80">
                  无法连接 OFBiz 直播数据服务（{serviceError}）。请稍后重试；开启 MOCK 模式时不受影响。
                </p>
              </div>
              <a
                href="/live"
                className="shrink-0 border border-red-700 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-700 hover:text-white"
              >
                重新加载
              </a>
            </div>
          )}

          {cards.length === 0 ? (
            <div className="flex flex-col items-center gap-3 border border-dashed border-line bg-white py-20 text-center">
              <span className="text-4xl" aria-hidden>
                📡
              </span>
              <p className="text-sm font-semibold text-ink">
                {serviceError ? "直播服务暂时不可用，稍后再来看看" : "暂时没有可展示的直播间"}
              </p>
              <p className="max-w-sm text-xs text-slate">
                {serviceError
                  ? "页面其它功能不受影响；服务恢复后点击上方“重新加载”即可。"
                  : "若为本地联调，请确认 OFBiz 已启动并装载 seed/ext 数据，或保持 MOCK 模式开启。"}
              </p>
              <Link
                href="/"
                className="mt-2 border border-ink px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
              >
                返回首页
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {cards.map(({ room, session }) => (
                <LiveSquareCard key={room.liveRoomId} room={room} session={session} />
              ))}
            </div>
          )}
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
