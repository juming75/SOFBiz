import { NextResponse } from "next/server"
import { publishLiveEvent } from "@/lib/live/realtime-server"
import { parseLiveRtcSignal } from "@/lib/live/rtc-signal"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/**
 * WebRTC 信令投递（T29）：把 SDP/ICE 通过直播间既有 Redis pub/sub 通道广播，
 * 由 `/api/live/sessions/:id/rtc/stream` 的 SSE 连接送达对端。
 * 校验 peer id 格式、信令种类白名单与载荷大小，非法请求直接拒绝。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params
  if (!sessionId) {
    return NextResponse.json({ ok: false, message: "sessionId required" }, { status: 400 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, message: "invalid json" }, { status: 400 })
  }

  const signal = parseLiveRtcSignal(body)
  if (!signal) {
    return NextResponse.json({ ok: false, message: "invalid rtc signal" }, { status: 400 })
  }

  await publishLiveEvent(sessionId, { type: "rtc", sessionId, signal })
  return NextResponse.json({ ok: true }, { status: 202 })
}
