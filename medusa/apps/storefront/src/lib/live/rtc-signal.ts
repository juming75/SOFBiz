/**
 * LIVE 自研 WebRTC P2P 信令（T29）：
 *
 * - 不依赖任何第三方 RTC/云直播服务，信令复用直播间既有的 Redis pub/sub + SSE 通道；
 * - 发布方（host）把自研 Canvas 数字人的 `canvas.captureStream(30)` 作为视频轨，
 *   观众（viewer）通过 P2P 接收远端画面；无发布方时自动降级为本地 Canvas 数字人；
 * - 信令种类：
 *   - `host-announce`：host → 全员广播，周期 3s，用于让新观众发现发布方；
 *   - `viewer-hello`：viewer → host，请求建立连接；
 *   - `offer` / `answer` / `ice`：标准 WebRTC 协商；
 *   - `bye`：任一端离开，对端关闭 PeerConnection。
 *
 * 本文件为纯类型与校验（服务端 Route Handler 与浏览器共用），不含 Node/DOM 依赖。
 */

export const RTC_SIGNAL_KINDS = [
  "host-announce",
  "viewer-hello",
  "offer",
  "answer",
  "ice",
  "bye",
] as const

export type LiveRtcSignalKind = (typeof RTC_SIGNAL_KINDS)[number]

export interface LiveRtcSignal {
  /** 发送方 peer id（host-xxx / view-xxx），由客户端生成，服务端只做格式校验 */
  from: string
  /** 目标 peer id；null 表示广播（host-announce / viewer-hello 可用） */
  target: string | null
  kind: LiveRtcSignalKind
  /** SDP（offer/answer）或 ICE candidate（ice），其余种类可省略 */
  data?: unknown
  ts?: number
}

const PEER_ID_RE = /^[a-z]{3,8}-[a-zA-Z0-9-]{6,48}$/
const MAX_SIGNAL_BYTES = 96 * 1024

export function isLiveRtcSignalKind(value: unknown): value is LiveRtcSignalKind {
  return typeof value === "string" && (RTC_SIGNAL_KINDS as readonly string[]).includes(value)
}

/** 服务端校验：拒绝非法 peer id、未知 kind、超大 SDP/ICE 载荷 */
export function parseLiveRtcSignal(body: unknown): LiveRtcSignal | null {
  if (!body || typeof body !== "object") return null
  const raw = body as Record<string, unknown>
  const from = typeof raw.from === "string" ? raw.from : ""
  if (!PEER_ID_RE.test(from)) return null
  if (!isLiveRtcSignalKind(raw.kind)) return null
  const target = raw.target === null || raw.target === undefined ? null : raw.target
  if (target !== null && (typeof target !== "string" || !PEER_ID_RE.test(target))) return null
  const signal: LiveRtcSignal = {
    from,
    target: target as string | null,
    kind: raw.kind,
    data: raw.data,
    ts: Date.now(),
  }
  if (JSON.stringify(signal).length > MAX_SIGNAL_BYTES) return null
  return signal
}

export function createPeerId(prefix: "host" | "view"): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${prefix}-${random}`
}
