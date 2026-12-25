import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { LiveRoomView } from "@/components/live/live-room-view"
import { LIVE_MOCK_PUBLIC } from "@/lib/live/config"
import { getLiveSessionState, LiveApiError } from "@/lib/live/client"

export const dynamic = "force-dynamic"

type Params = Promise<{ sessionId: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { sessionId } = await params
  try {
    const state = await getLiveSessionState(sessionId)
    return {
      title: `${state.room.roomName} · LIVE 直播`,
      description: state.room.intro ?? `直播间 ${sessionId}`,
    }
  } catch {
    return { title: "直播间 · SOFBiz LIVE" }
  }
}

function LiveServiceUnavailable({ sessionId, reason }: { sessionId: string; reason: string }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#f6f7f9]">
      <SiteHeader />
      <main className="flex-1">
        <section className="shell flex max-w-2xl flex-col items-start gap-4 py-16">
          <span className="border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold tracking-widest text-red-700">
            LIVE SERVICE UNAVAILABLE
          </span>
          <h1 className="text-2xl font-black tracking-tight text-ink">直播服务暂时不可用</h1>
          <p className="text-sm leading-relaxed text-slate">
            无法连接直播数据服务（OFBiz）。这通常是服务尚未启动或网络暂时异常，页面其它功能不受影响，请稍后重试。
          </p>
          <p className="break-all text-xs text-slate/80">
            场次：{sessionId}
            {reason ? ` · 原因：${reason}` : ""}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <a
              href={`/live/${sessionId}`}
              className="border border-ink bg-ink px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-ink/90"
            >
              重新加载
            </a>
            <Link
              href="/live"
              className="border border-ink px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
            >
              返回直播广场
            </Link>
            <Link
              href="/products"
              className="border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-ink"
            >
              去货架商城
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}

export default async function LiveRoomPage({ params }: { params: Params }) {
  const { sessionId } = await params
  let state
  try {
    state = await getLiveSessionState(sessionId)
  } catch (error) {
    // 场次不存在/参数非法按 404 处理；其余（OFBiz 停服、超时、5xx）展示可理解的错误态而不是白屏/误导性 404
    if (error instanceof LiveApiError && [400, 404].includes(error.httpStatus)) {
      notFound()
    }
    const reason = error instanceof Error ? error.message : "直播服务暂时不可用"
    return <LiveServiceUnavailable sessionId={sessionId} reason={reason} />
  }
  if (!state?.session || !state?.room) notFound()

  return <LiveRoomView initialState={state} mockMode={LIVE_MOCK_PUBLIC} />
}
