/**
 * LIVE 自研 WebRTC P2P 客户端（T29）。
 *
 * - 发布方 `LiveRtcHost`：把自研 Canvas 数字人的视频轨通过 PeerConnection 推给每个观众，
 *   周期广播 `host-announce` 让新观众发现发布方；
 * - 观众 `LiveRtcViewer`：收到 announce 后回 `viewer-hello`，完成 offer/answer/ice 协商，
 *   通过 `onStream` 回传远端 MediaStream；超时无发布方时上报 offline，由页面降级为本地 Canvas；
 * - ICE 默认仅主机候选（同源/局域网演示无需 STUN），生产跨网部署用
 *   `NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS`（JSON 数组）注入 STUN/TURN；
 * - 所有失败静默降级，不影响弹幕/语音/下单主链路。
 */

import {
  createPeerId,
  type LiveRtcSignal,
  type LiveRtcSignalKind,
} from "./rtc-signal"

/** 无发布方判定窗口：超过该时长未收到 host-announce 即降级本地数字人 */
const VIEWER_DISCOVERY_TIMEOUT_MS = 2500
const HOST_ANNOUNCE_INTERVAL_MS = 3000
const VIEWER_HELLO_MIN_INTERVAL_MS = 2000

export type LiveRtcViewerState = "searching" | "connected" | "offline"
export type LiveRtcHostState = "idle" | "publishing"

interface SignalEventPayload {
  type?: string
  sessionId?: string
  signal?: LiveRtcSignal
}

function signalUrl(sessionId: string): string {
  return `/api/live/sessions/${encodeURIComponent(sessionId)}/rtc`
}

function streamUrl(sessionId: string): string {
  return `${signalUrl(sessionId)}/stream`
}

/** 生产跨网部署时注入 STUN/TURN；默认空数组（仅主机候选，适合同机/局域网演示） */
export function resolveIceServers(): RTCIceServer[] {
  const raw = process.env.NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is RTCIceServer => {
      if (!item || typeof item !== "object") return false
      const urls = (item as RTCIceServer).urls
      return typeof urls === "string" || Array.isArray(urls)
    })
  } catch {
    return []
  }
}

async function postSignal(
  sessionId: string,
  from: string,
  kind: LiveRtcSignalKind,
  target: string | null,
  data?: unknown
): Promise<void> {
  try {
    await fetch(signalUrl(sessionId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, kind, target, data }),
      keepalive: true,
    })
  } catch {
    // 信令失败静默：降级远端画面，不影响直播主链路
  }
}

function parseSignalEvent(event: MessageEvent): LiveRtcSignal | null {
  try {
    const payload = JSON.parse(event.data) as SignalEventPayload
    if (payload.type !== "rtc" || !payload.signal) return null
    return payload.signal
  } catch {
    return null
  }
}

/** 发布方：持有 canvas 视频流，为每个 view-hello 建立一条 PeerConnection */
export class LiveRtcHost {
  readonly peerId = createPeerId("host")
  private pcs = new Map<string, RTCPeerConnection>()
  /** ICE 可能先于 answer 到达：先缓存，setRemoteDescription 后统一补齐 */
  private pendingIce = new Map<string, RTCIceCandidateInit[]>()
  private es: EventSource | null = null
  private announceTimer: ReturnType<typeof setInterval> | null = null
  private closed = false

  constructor(
    private readonly sessionId: string,
    private readonly stream: MediaStream,
    private readonly onState?: (state: LiveRtcHostState, viewers: number) => void
  ) {}

  start(): void {
    if (typeof window === "undefined" || !("EventSource" in window)) return
    if (this.es) return
    this.es = new EventSource(streamUrl(this.sessionId))
    this.es.addEventListener("rtc", (event) => {
      const signal = parseSignalEvent(event as MessageEvent)
      if (signal) void this.handle(signal)
    })
    this.announce()
    this.announceTimer = setInterval(() => this.announce(), HOST_ANNOUNCE_INTERVAL_MS)
    this.onState?.("publishing", 0)
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    void postSignal(this.sessionId, this.peerId, "bye", null)
    if (this.announceTimer) {
      clearInterval(this.announceTimer)
      this.announceTimer = null
    }
    this.es?.close()
    this.es = null
    for (const [peerId, pc] of this.pcs) {
      try {
        pc.close()
      } catch {
        // ignore
      }
      this.pcs.delete(peerId)
    }
    this.onState?.("idle", 0)
  }

  viewerCount(): number {
    return this.pcs.size
  }

  private announce(): void {
    if (this.closed) return
    void postSignal(this.sessionId, this.peerId, "host-announce", null)
  }

  private async handle(signal: LiveRtcSignal): Promise<void> {
    if (this.closed || signal.from === this.peerId) return
    if (signal.target && signal.target !== this.peerId) return
    try {
      switch (signal.kind) {
        case "viewer-hello":
          await this.connect(signal.from)
          break
        case "answer": {
          const pc = this.pcs.get(signal.from)
          if (pc) {
            await pc.setRemoteDescription(signal.data as RTCSessionDescriptionInit)
            await this.flushIce(signal.from, pc)
          }
          break
        }
        case "ice": {
          const pc = this.pcs.get(signal.from)
          if (pc && signal.data) {
            if (!pc.remoteDescription) {
              const queue = this.pendingIce.get(signal.from) ?? []
              queue.push(signal.data as RTCIceCandidateInit)
              this.pendingIce.set(signal.from, queue)
            } else {
              await pc.addIceCandidate(signal.data as RTCIceCandidateInit).catch(() => undefined)
            }
          }
          break
        }
        case "bye":
          this.dropPeer(signal.from)
          break
        default:
          break
      }
    } catch {
      this.dropPeer(signal.from)
    }
  }

  private async connect(viewerId: string): Promise<void> {
    if (this.pcs.has(viewerId)) return
    const pc = new RTCPeerConnection({ iceServers: resolveIceServers() })
    this.pcs.set(viewerId, pc)
    for (const track of this.stream.getTracks()) {
      pc.addTrack(track, this.stream)
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void postSignal(this.sessionId, this.peerId, "ice", viewerId, event.candidate.toJSON())
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.dropPeer(viewerId)
      }
    }
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await postSignal(this.sessionId, this.peerId, "offer", viewerId, pc.localDescription)
    this.onState?.("publishing", this.pcs.size)
  }

  private dropPeer(peerId: string): void {
    const pc = this.pcs.get(peerId)
    this.pendingIce.delete(peerId)
    if (!pc) return
    this.pcs.delete(peerId)
    try {
      pc.close()
    } catch {
      // ignore
    }
    this.onState?.("publishing", this.pcs.size)
  }

  private async flushIce(peerId: string, pc: RTCPeerConnection): Promise<void> {
    const queue = this.pendingIce.get(peerId)
    if (!queue?.length) return
    this.pendingIce.delete(peerId)
    for (const candidate of queue) {
      await pc.addIceCandidate(candidate).catch(() => undefined)
    }
  }
}

interface ViewerHandlers {
  onStream: (stream: MediaStream | null) => void
  onState?: (state: LiveRtcViewerState) => void
}

/** 观众：发现发布方并接收 P2P 画面；无发布方时上报 offline 由页面降级本地 Canvas */
export class LiveRtcViewer {
  readonly peerId = createPeerId("view")
  private pc: RTCPeerConnection | null = null
  private es: EventSource | null = null
  private hostId: string | null = null
  private connected = false
  private pendingIce: RTCIceCandidateInit[] = []
  private lastHelloAt = 0
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false

  constructor(
    private readonly sessionId: string,
    private readonly handlers: ViewerHandlers
  ) {}

  start(): void {
    if (typeof window === "undefined" || !("EventSource" in window)) {
      this.handlers.onState?.("offline")
      return
    }
    this.es = new EventSource(streamUrl(this.sessionId))
    this.es.addEventListener("rtc", (event) => {
      const signal = parseSignalEvent(event as MessageEvent)
      if (signal) void this.handle(signal)
    })
    this.handlers.onState?.("searching")
    this.discoveryTimer = setTimeout(() => {
      if (!this.connected) this.handlers.onState?.("offline")
    }, VIEWER_DISCOVERY_TIMEOUT_MS)
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    if (this.discoveryTimer) {
      clearTimeout(this.discoveryTimer)
      this.discoveryTimer = null
    }
    if (this.hostId) {
      void postSignal(this.sessionId, this.peerId, "bye", this.hostId)
    }
    this.es?.close()
    this.es = null
    this.teardownPeer()
  }

  private async handle(signal: LiveRtcSignal): Promise<void> {
    if (this.closed || signal.from === this.peerId) return
    if (signal.target && signal.target !== this.peerId) return
    try {
      switch (signal.kind) {
        case "host-announce":
          this.hostId = signal.from
          if (!this.connected) this.sayHello(signal.from)
          break
        case "offer":
          await this.acceptOffer(signal)
          break
        case "ice": {
          const pc = this.pc
          if (pc && signal.data) {
            if (!pc.remoteDescription) {
              this.pendingIce.push(signal.data as RTCIceCandidateInit)
            } else {
              await pc.addIceCandidate(signal.data as RTCIceCandidateInit).catch(() => undefined)
            }
          }
          break
        }
        case "bye":
          if (signal.from === this.hostId) {
            this.hostId = null
            this.teardownPeer()
            this.handlers.onState?.("offline")
          }
          break
        default:
          break
      }
    } catch {
      this.teardownPeer()
    }
  }

  private sayHello(hostId: string): void {
    const now = Date.now()
    if (now - this.lastHelloAt < VIEWER_HELLO_MIN_INTERVAL_MS) return
    this.lastHelloAt = now
    void postSignal(this.sessionId, this.peerId, "viewer-hello", hostId)
  }

  private ensurePeer(): RTCPeerConnection {
    if (this.pc) return this.pc
    const pc = new RTCPeerConnection({ iceServers: resolveIceServers() })
    this.pc = pc
    pc.ontrack = (event) => {
      const [stream] = event.streams
      if (!stream) return
      this.connected = true
      if (this.discoveryTimer) {
        clearTimeout(this.discoveryTimer)
        this.discoveryTimer = null
      }
      this.handlers.onState?.("connected")
      this.handlers.onStream(stream)
    }
    pc.onicecandidate = (event) => {
      if (event.candidate && this.hostId) {
        void postSignal(this.sessionId, this.peerId, "ice", this.hostId, event.candidate.toJSON())
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.teardownPeer()
        this.handlers.onState?.("offline")
      } else if (pc.connectionState === "disconnected") {
        // 短暂断链：先撤下远端画面，等待 ICE 自动恢复
        this.connected = false
        this.handlers.onStream(null)
        this.handlers.onState?.("searching")
      }
    }
    return pc
  }

  private async acceptOffer(signal: LiveRtcSignal): Promise<void> {
    const pc = this.ensurePeer()
    await pc.setRemoteDescription(signal.data as RTCSessionDescriptionInit)
    const buffered = this.pendingIce
    this.pendingIce = []
    for (const candidate of buffered) {
      await pc.addIceCandidate(candidate).catch(() => undefined)
    }
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    await postSignal(this.sessionId, this.peerId, "answer", signal.from, pc.localDescription)
  }

  private teardownPeer(): void {
    this.connected = false
    this.pendingIce = []
    this.handlers.onStream(null)
    const pc = this.pc
    this.pc = null
    if (pc) {
      try {
        pc.close()
      } catch {
        // ignore
      }
    }
  }
}
