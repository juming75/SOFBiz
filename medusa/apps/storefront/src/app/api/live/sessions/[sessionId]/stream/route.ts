import { listLiveMessages } from "@/lib/live/client"
import {
  pickMissedVisibleMessages,
  registerOnlineConnection,
  subscribeLiveSession,
  touchOnlineConnection,
  unregisterOnlineConnection,
  unsubscribeLiveSession,
  type LiveRealtimeEvent,
} from "@/lib/live/realtime-server"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const HEARTBEAT_INTERVAL_MS = 15_000

function serializeEvent(event: LiveRealtimeEvent): string {
  const idLine =
    event.type === "message" && event.message?.liveMessageId
      ? `id: ${event.message.liveMessageId}\n`
      : ""
  return `${idLine}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}

/**
 * 直播间 SSE 通道（T27）：
 * - 连接即加入在线计数并返回 `online` 事件；
 * - 弹幕/机器人回复经 Redis pub/sub 跨实例广播为 `message` 事件（带 id，浏览器断线自动带 Last-Event-ID 重连）；
 * - cue 切换/商品置顶/发券/审核处置等经服务端状态指纹轮询推送为 `state` 事件；
 * - 断线重连按 `lastMessageId` 查询参数或 `Last-Event-ID` 请求头补拉期间遗漏的可见消息（`catchUp: true`）。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params
  const url = new URL(request.url)
  const lastMessageId =
    url.searchParams.get("lastMessageId")?.trim() ||
    request.headers.get("last-event-id")?.trim() ||
    null

  const encoder = new TextEncoder()
  let cleanup: (() => void) | null = null

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const send = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          closed = true
        }
      }
      const sendEvent = (event: LiveRealtimeEvent) => send(serializeEvent(event))

      // 浏览器 EventSource 自动重连间隔
      send("retry: 2000\n\n")
      send(
        `event: hello\ndata: ${JSON.stringify({ sessionId, lastMessageId, ts: new Date().toISOString() })}\n\n`
      )

      const connectionId = `conn-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      const listener = (event: LiveRealtimeEvent) => sendEvent(event)

      // 先订阅再补拉：补拉窗口内到达的实时事件不会漏，客户端按 messageId 去重
      subscribeLiveSession(sessionId, listener)

      const heartbeat = setInterval(() => {
        send(`: ping ${Date.now()}\n\n`)
        void touchOnlineConnection(sessionId, connectionId)
      }, HEARTBEAT_INTERVAL_MS)
      if (typeof heartbeat.unref === "function") heartbeat.unref()

      try {
        const onlineCount = await registerOnlineConnection(sessionId, connectionId)
        sendEvent({ type: "online", sessionId, onlineCount })
      } catch {
        // 在线计数失败不影响消息流
      }

      try {
        // 独立按 limit=500 拉取可见消息补拉，避免受 /state 消息窗口（100 条）限制
        const { items } = await listLiveMessages(sessionId, { limit: 500, auditStatusId: "MSG_VISIBLE" })
        const missed = pickMissedVisibleMessages(items ?? [], lastMessageId)
        for (const message of missed) {
          sendEvent({ type: "message", sessionId, message, catchUp: true })
        }
      } catch {
        // OFBiz 暂不可达时保持连接，由后续轮询/重连补齐
      }

      cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        unsubscribeLiveSession(sessionId, listener)
        void unregisterOnlineConnection(sessionId, connectionId)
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
