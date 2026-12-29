"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { LiveRtcHost, LiveRtcViewer, type LiveRtcViewerState } from "@/lib/live/rtc-client"
import type { AvatarAnchor } from "@/lib/live/avatars"
import { LiveAvatarStage } from "./live-avatar-stage"

interface LiveRtcStageProps {
  sessionId: string
  speaking: boolean
  live: boolean
  avatarUrl?: string | null
  anchor?: AvatarAnchor | null
  lipSync?: boolean
  talkVideoUrl?: string | null
}

/**
 * 直播舞台（T29 自研 WebRTC）：
 * - 发布方：页面带 `?rtc=host`（或设置 NEXT_PUBLIC_LIVE_RTC_AUTOHOST=1）时，
 *   把自研 Canvas 数字人的 `canvas.captureStream(30)` 通过 P2P 推给观众；
 * - 观众：优先播放远端 P2P 画面（video[data-rtc-source="remote"]），
 *   2.5s 内未发现发布方即降级为本地 Canvas 数字人 + SSE 弹幕/状态通道；
 * - 全部失败静默降级，不影响语音/弹幕/下单。
 */
export function LiveRtcStage({
  sessionId,
  speaking,
  live,
  avatarUrl,
  anchor,
  lipSync,
  talkVideoUrl,
}: LiveRtcStageProps) {
  const [hostMode, setHostMode] = useState(false)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [rtcState, setRtcState] = useState<LiveRtcViewerState>("searching")
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hostRef = useRef<LiveRtcHost | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const isHost = params.get("rtc") === "host" || process.env.NEXT_PUBLIC_LIVE_RTC_AUTOHOST === "1"
    setHostMode(isHost)
    if (isHost) {
      setRtcState("connected")
      return
    }
    const viewer = new LiveRtcViewer(sessionId, {
      onStream: (stream) => setRemoteStream(stream),
      onState: (state) => setRtcState(state),
    })
    viewer.start()
    return () => viewer.stop()
  }, [sessionId])

  // 子组件 effect 先于父组件执行：canvas 就绪时 hostMode 可能仍是 false，
  // 因此先把 canvas 存入 ref，由 hostMode 变化后的独立 effect 再启动推流。
  const handleCanvasReady = useCallback((canvas: HTMLCanvasElement) => {
    canvasRef.current = canvas
  }, [])

  useEffect(() => {
    if (!hostMode || hostRef.current) return
    const canvas = canvasRef.current
    const capture = canvas?.captureStream?.bind(canvas)
    if (!canvas || !capture) return
    const stream = capture(30)
    if (!stream || stream.getVideoTracks().length === 0) return
    const host = new LiveRtcHost(sessionId, stream)
    hostRef.current = host
    host.start()
  }, [hostMode, sessionId])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = remoteStream
    if (remoteStream) void video.play().catch(() => undefined)
  }, [remoteStream])

  useEffect(() => {
    return () => {
      hostRef.current?.stop()
      hostRef.current = null
    }
  }, [])

  return (
    <div className="flex flex-col items-center gap-2" data-rtc-state={rtcState}>
      {remoteStream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          data-rtc-source="remote"
          aria-label="远端 AI 虚拟主播 P2P 画面"
          className="h-[26vh] max-h-[200px] min-h-[150px] w-auto rounded-2xl ring-1 ring-white/10"
        />
      ) : (
        <LiveAvatarStage
          speaking={speaking}
          live={live}
          avatarUrl={avatarUrl}
          anchor={anchor}
          lipSync={lipSync}
          talkVideoUrl={talkVideoUrl}
          onAvatarCanvasReady={handleCanvasReady}
        />
      )}
    </div>
  )
}
