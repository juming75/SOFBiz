import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { JsonLd } from "@/components/seo/json-ld"
import { ClipExport } from "@/components/growth/clip-export"
import { ProductCard } from "@/components/product-card"
import { TrackView } from "@/components/growth/track-view"
import { getGrowthClip } from "@/lib/data/growth"
import { listProductsByIds } from "@/lib/data/products"
import { getLiveSessionState, LiveApiError } from "@/lib/live/client"
import { LiveDirSync } from "@/lib/live/i18n/live-dir-sync"
import { absoluteUrl, breadcrumbJsonLd, videoObjectJsonLd } from "@/lib/seo"

export const revalidate = 300

type Params = Promise<{ sessionId: string; clipId: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { sessionId, clipId } = await params
  const clip = await getGrowthClip(clipId).catch(() => null)
  if (!clip || clip.live_session_id !== sessionId) {
    return { title: "切片不存在", robots: { index: false, follow: false } }
  }
  const description = clip.caption?.trim() || `${clip.title}：直播切片回看与商品询价入口。`
  const canonical = `/live/${encodeURIComponent(sessionId)}/clips/${clip.id}`
  return {
    title: clip.title,
    description,
    alternates: { canonical },
    openGraph: {
      title: clip.title,
      description,
      url: absoluteUrl(canonical),
      type: "video.other",
      ...(clip.cover_url ? { images: [{ url: absoluteUrl(clip.cover_url), alt: clip.title }] } : {}),
    },
    twitter: {
      card: clip.cover_url ? "summary_large_image" : "summary",
      title: clip.title,
      description,
    },
  }
}

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`
}

export default async function ClipPage({
  params,
  searchParams,
}: {
  params: Params
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const { sessionId, clipId } = await params
  const resolved = searchParams ? await searchParams : {}
  const langParam = resolved.lang
  const urlLang = Array.isArray(langParam) ? (langParam[0] ?? null) : (langParam ?? null)
  const clip = await getGrowthClip(clipId)
  if (!clip || clip.live_session_id !== sessionId) notFound()

  // 所属直播场次必须存在；OFBiz 不可达时保持可用（仅 400/404 判定不存在）
  try {
    await getLiveSessionState(sessionId)
  } catch (error) {
    if (error instanceof LiveApiError && [400, 404].includes(error.httpStatus)) {
      notFound()
    }
  }

  const products = await listProductsByIds(clip.product_ids ?? []).catch(() => [])
  const durationSec = Math.max(1, clip.end_sec - clip.start_sec)
  const publicUrl = absoluteUrl(`/live/${encodeURIComponent(sessionId)}/clips/${clip.id}`)
  const quoteParams = new URLSearchParams({ source: "clip", ref: clip.id, summary: clip.title })

  return (
    <div className="shell py-10">
      <LiveDirSync urlLang={urlLang} />
      <TrackView event="clip_view" objectType="clip" objectId={clip.id} />
      <JsonLd
        data={videoObjectJsonLd({
          name: clip.title,
          description: clip.caption,
          thumbnailUrl: clip.cover_url,
          contentUrl: clip.recording_url,
          uploadDate: clip.published_at,
          durationSec,
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "首页", path: "/" },
          { name: "直播广场", path: "/live" },
          { name: "直播回放", path: `/live/${encodeURIComponent(sessionId)}/replay` },
          { name: clip.title, path: `/live/${encodeURIComponent(sessionId)}/clips/${clip.id}` },
        ])}
      />

      <nav className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
        <Link href="/" className="hover:text-accent">首页</Link>
        <span>/</span>
        <Link href="/live" className="hover:text-accent">直播广场</Link>
        <span>/</span>
        <Link href={`/live/${encodeURIComponent(sessionId)}/replay`} className="hover:text-accent">
          回放
        </Link>
        <span>/</span>
        <span className="truncate text-ink">切片</span>
      </nav>

      <div className="mt-6 grid gap-10 lg:grid-cols-[1.2fr_0.8fr]">
        <div>
          <div className="border border-line bg-black">
            <video
              controls
              playsInline
              preload="metadata"
              poster={clip.cover_url ?? undefined}
              src={`${clip.recording_url}#t=${clip.start_sec},${clip.end_sec}`}
              className="aspect-video w-full"
              data-growth-clip-video="true"
            >
              当前浏览器不支持内嵌视频播放，请
              <a href={clip.recording_url} className="text-accent underline" target="_blank" rel="noreferrer">
                直接打开回放文件
              </a>
              。
            </video>
          </div>
          <p className="mt-2 text-[11px] text-slate">
            片段区间 {formatDuration(clip.start_sec)} – {formatDuration(clip.end_sec)}（约 {durationSec} 秒）
          </p>

          <h1 className="mt-6 text-3xl font-black leading-tight tracking-tight">{clip.title}</h1>
          {clip.caption ? (
            <p className="mt-4 text-sm leading-relaxed text-slate">{clip.caption}</p>
          ) : null}
          {clip.hashtags?.length ? (
            <p className="mt-3 flex flex-wrap gap-2 text-xs text-slate">
              {clip.hashtags.map((tag) => (
                <span key={tag} className="border border-line px-2 py-0.5">#{tag}</span>
              ))}
            </p>
          ) : null}

          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={`/quote?${quoteParams.toString()}`} className="btn-primary">
              咨询切片商品
            </Link>
            <Link href={`/live/${encodeURIComponent(sessionId)}/replay`} className="btn-outline">
              查看完整回放
            </Link>
            <Link href={`/live/${encodeURIComponent(sessionId)}`} className="btn-outline">
              进入直播间
            </Link>
          </div>

          <p className="mt-6 border-t border-line pt-4 text-[11px] leading-relaxed text-slate">
            合规提示：切片来源于直播回放，含 AI 虚拟主播生成内容时保留 AI 标识；切片仅用于商品讲解与服务留痕，
            不构成对商品性能的额外承诺。
          </p>
        </div>

        <aside className="space-y-6">
          <ClipExport
            title={clip.title}
            caption={clip.caption}
            hashtags={clip.hashtags}
            coverUrl={clip.cover_url}
            publicUrl={publicUrl}
            platforms={clip.platforms}
          />

          {products.length ? (
            <div className="border border-line p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">切片商品</p>
              <div className="mt-3 space-y-4">
                {products.slice(0, 3).map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            </div>
          ) : (
            <div className="border border-line p-4 text-xs leading-relaxed text-slate">
              该切片未关联商品；如需了解同款商品，请进入直播间或提交询价。
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
