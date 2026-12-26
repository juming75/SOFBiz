import {
  subscribeLiveSession,
  unsubscribeLiveSession,
  type LiveRealtimeEvent,
} from "@/lib/live/realtime-server"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const HEARTBEAT_INTERVAL_MS = 15_000

/**
 * WebRTC 信令 SSE 通道（T29）：
 * - 与弹幕通道共用 Redis pub/sub Hub，但只转发 `rtc` 事件；
 * - 不参与在线人数统计、不做消息补拉，避免信令连接造成在线人数翻倍；
 * - 浏览器侧用 EventSource 长连接接收 host-announce / offer / answer / ice。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params
  const encoder = new TextEncoder()
  let cleanup: (() => void) | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      const send = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          closed = true
        }
      }

      send("retry: 2000\n\n")
      send(`event: hello\ndata: ${JSON.stringify({ sessionId, channel: "rtc" })}\n\n`)

      const listener = (event: LiveRealtimeEvent) => {
        if (event.type !== "rtc") return
        send(`event: rtc\ndata: ${JSON.stringify(event)}\n\n`)
      }

      subscribeLiveSession(sessionId, listener)

      const heartbeat = setInterval(() => send(`: ping ${Date.now()}\n\n`), HEARTBEAT_INTERVAL_MS)
      if (typeof heartbeat.unref === "function") heartbeat.unref()

      cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        unsubscribeLiveSession(sessionId, listener)
        try {
          controller.close()
        } catch {
          // 已关闭
        }
      }
      request.signal.addEventListener("abort", () => cleanup?.())
    },
    cancel() {
      cleanup?.()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
