import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { JsonLd } from "@/components/seo/json-ld"
import { getLiveSessionState, LiveApiError } from "@/lib/live/client"
import { listGrowthClips } from "@/lib/data/growth"
import { LiveDirSync } from "@/lib/live/i18n/live-dir-sync"
import { breadcrumbJsonLd, videoObjectJsonLd } from "@/lib/seo"

export const dynamic = "force-dynamic"

type Params = Promise<{ sessionId: string }>

function formatDateTime(value?: string | null): string {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString("zh-CN", { hour12: false })
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { sessionId } = await params
  const canonical = `/live/${encodeURIComponent(sessionId)}/replay`
  try {
    const state = await getLiveSessionState(sessionId)
    const title = `${state.room.roomName} · 直播回放`
    const description =
      state.room.intro?.trim() ||
      `${state.room.roomName} 直播回放：查看本场商品讲解与直播间专享信息。`
    return {
      title,
      description,
      alternates: { canonical },
      openGraph: {
        title,
        description,
        url: canonical,
        siteName: "SOFBiz 工业品供应链",
        locale: "zh_CN",
        type: "video.other",
        ...(state.room.coverUrl ? { images: [{ url: state.room.coverUrl, alt: title }] } : {}),
      },
    }
  } catch {
    return {
      title: "直播回放 · SOFBiz LIVE",
      description: "SOFBiz 直播回放：按合规要求留存直播录制内容。",
      alternates: { canonical },
    }
  }
}

export default async function LiveReplayPage({
  params,
  searchParams,
}: {
  params: Params
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const { sessionId } = await params
  const resolved = searchParams ? await searchParams : {}
  const langParam = resolved.lang
  const urlLang = Array.isArray(langParam) ? (langParam[0] ?? null) : (langParam ?? null)
  let state
  try {
    state = await getLiveSessionState(sessionId)
  } catch (error) {
    if (error instanceof LiveApiError && [400, 404].includes(error.httpStatus)) {
      notFound()
    }
    return (
      <div className="flex min-h-screen flex-col bg-[#f6f7f9]">
        <LiveDirSync urlLang={urlLang} />
        <SiteHeader />
        <main className="shell flex max-w-2xl flex-col items-start gap-4 py-16">
          <span className="border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold tracking-widest text-red-700">
            LIVE REPLAY UNAVAILABLE
          </span>
          <h1 className="text-2xl font-black tracking-tight text-ink">直播回放暂时不可用</h1>
          <p className="text-sm leading-relaxed text-slate">
            无法连接直播数据服务（OFBiz），请稍后重试。
          </p>
          <Link
            href={`/live/${encodeURIComponent(sessionId)}`}
            className="border border-ink bg-ink px-4 py-2 text-xs font-semibold text-white"
          >
            返回直播间
          </Link>
        </main>
        <SiteFooter />
      </div>
    )
  }
  if (!state?.session || !state?.room) notFound()

  const { session, room } = state
  const recordingUrl = session.recordingUrl?.trim() || ""
  const isEnded = session.statusId === "LS_ENDED"
  const clips = await listGrowthClips({ liveSessionId: session.liveSessionId, limit: 12 })
    .then((result) => result.items)
    .catch(() => [])
  const path = `/live/${encodeURIComponent(session.liveSessionId)}/replay`

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f7f9]">
      <LiveDirSync urlLang={urlLang} />
      <SiteHeader />
      {recordingUrl ? (
        <JsonLd
          data={videoObjectJsonLd({
            name: `${room.roomName} 直播回放`,
            description: room.intro,
            thumbnailUrl: room.coverUrl,
            contentUrl: recordingUrl,
            uploadDate: session.actualEndDate ?? session.actualStartDate,
          })}
        />
      ) : null}
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "首页", path: "/" },
          { name: "直播广场", path: "/live" },
          { name: `${room.roomName} 回放`, path },
        ])}
      />
      <main className="shell flex-1 py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.2em] text-slate">SOFBIZ LIVE · 回放</p>
            <h1 className="mt-1 text-2xl font-black tracking-tight text-ink">{room.roomName}</h1>
            <p className="mt-1 text-xs text-slate">
              场次 {session.liveSessionId} · 开播 {formatDateTime(session.actualStartDate)} · 关播{" "}
              {formatDateTime(session.actualEndDate)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/live/${encodeURIComponent(session.liveSessionId)}`}
              className="border border-ink px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
            >
              进入直播间
            </Link>
            <Link
              href="/live"
              className="border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-ink"
            >
              直播广场
            </Link>
          </div>
        </div>

        <section className="border border-line bg-white p-4">
          {recordingUrl ? (
            <video
              controls
              playsInline
              preload="metadata"
              poster={room.coverUrl ?? undefined}
              src={recordingUrl}
              className="aspect-video w-full bg-black"
              data-live-replay-video="true"
            >
              当前浏览器不支持内嵌视频播放，请
              <a href={recordingUrl} className="text-accent underline" target="_blank" rel="noreferrer">
                直接打开回放文件
              </a>
              。
            </video>
          ) : (
            <div
              className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-[#0e1015] text-center text-white/80"
              data-live-replay-empty="true"
            >
              <p className="text-sm font-bold">本场回放暂未生成</p>
              <p className="text-xs text-white/55">
                {isEnded
                  ? "录制文件正在转码/回写，请稍后刷新；如长时间未生成请联系店铺运营。"
                  : "直播尚未结束，回放将在关播并完成录制后开放。"}
              </p>
            </div>
          )}

          <div className="mt-4 grid gap-2 text-xs leading-relaxed text-slate md:grid-cols-2">
            <p>
              回放状态：<span className="font-semibold text-ink">{session.recordingStatusId ?? (recordingUrl ? "REC_READY" : "REC_NONE")}</span>
              {session.replayContentId ? ` · 回放内容 ID：${session.replayContentId}` : ""}
            </p>
            <p>
              元数据回写时间：<span className="font-semibold text-ink">{formatDateTime(session.recordingUpdatedDate)}</span>
              {session.recordingHash ? ` · 完整性校验：SHA-256 ${session.recordingHash.slice(0, 12)}…` : ""}
            </p>
          </div>
          <p className="mt-3 border-t border-line pt-3 text-[11px] leading-relaxed text-slate">
            合规提示：本场直播含 AI 虚拟主播生成内容，回放保留 AI 显式标识与生成主体/模型等隐式记录；直播录制与互动审计按《电子商务法》《网络直播营销管理办法》要求留存不少于 3 年。回放仅用于交易与服务留痕，不构成对商品性能的额外承诺。
          </p>
        </section>

        {clips.length ? (
          <section className="mt-6 border border-line bg-white p-4">
            <div className="flex items-end justify-between">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
                  直播切片 / Clips
                </p>
                <h2 className="mt-1 text-lg font-bold text-ink">本场精彩片段</h2>
              </div>
              <span className="text-[11px] text-slate">{clips.length} 个片段</span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {clips.map((clip) => (
                <Link
                  key={clip.id}
                  href={`/live/${encodeURIComponent(session.liveSessionId)}/clips/${clip.id}`}
                  className="border border-line px-3 py-2 text-sm text-ink hover:border-ink"
                >
                  <span className="block truncate font-semibold">{clip.title}</span>
                  <span className="mt-1 block text-[11px] text-slate">
                    {Math.floor(clip.start_sec / 60)}:{String(clip.start_sec % 60).padStart(2, "0")} -{" "}
                    {Math.floor(clip.end_sec / 60)}:{String(clip.end_sec % 60).padStart(2, "0")}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </main>
      <SiteFooter />
    </div>
  )
}
