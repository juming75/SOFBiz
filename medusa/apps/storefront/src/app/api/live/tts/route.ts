import { NextRequest, NextResponse } from "next/server"
import "server-only"
import { LIVE_TTS_SERVICE_URL } from "@/lib/live/server-config"

/**
 * 直播 TTS 同源代理：浏览器 <audio src="/api/live/tts?text=..."> → 本地 Piper FastAPI。
 * 密钥/内网地址只在服务端；GET 便于原生 Audio 与缓存头工作。
 * 服务不可用时返回 503，由浏览器播放器静默跳过，不影响文字直播。
 */
export const dynamic = "force-dynamic"

const MAX_TEXT_LEN = 500
const UPSTREAM_TIMEOUT_MS = 15000

export async function GET(req: NextRequest) {
  const text = (req.nextUrl.searchParams.get("text") ?? "").trim()
  if (!text) {
    return NextResponse.json({ code: 40001, message: "缺少 text 参数" }, { status: 400 })
  }
  if (text.length > MAX_TEXT_LEN) {
    return NextResponse.json(
      { code: 40001, message: `text 不能超过 ${MAX_TEXT_LEN} 字` },
      { status: 400 }
    )
  }

  const upstream = `${LIVE_TTS_SERVICE_URL.replace(/\/$/, "")}/tts?${new URLSearchParams({
    text,
  }).toString()}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
  try {
    const res = await fetch(upstream, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    })
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => "")
      return NextResponse.json(
        { code: 50301, message: `TTS 上游返回 ${res.status}`, detail: detail.slice(0, 200) },
        { status: 502 }
      )
    }
    const bytes = await res.arrayBuffer()
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "private, max-age=3600",
        "X-TTS-Cache": res.headers.get("x-tts-cache") ?? "",
        "X-TTS-Synth-Ms": res.headers.get("x-tts-synth-ms") ?? "",
      },
    })
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError"
    return NextResponse.json(
      {
        code: 50301,
        message: aborted ? "TTS 上游超时" : "TTS 服务不可用（请确认本地 Piper 服务已启动）",
      },
      { status: 503 }
    )
  } finally {
    clearTimeout(timer)
  }
}
