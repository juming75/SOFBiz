"use client"

import { useEffect, useRef, useState } from "react"
import { speechPlayer } from "@/lib/live/speech-player"
import type { AvatarAnchor } from "@/lib/live/avatars"
import { LiveAvatarCanvas } from "./live-avatar-canvas"
import { LivePhotoAvatarCanvas } from "./live-photo-avatar-canvas"

const BAR_COUNT = 5
/** 历史 Live2D 模型清单（.model3.json）已下线，指向它的配置回退到自研 Canvas 数字人 */
const LEGACY_MODEL_RE = /\.model3\.json(\?.*)?$/i

interface LiveAvatarStageProps {
  /** TTS 正在朗读时用车载视素时间线驱动精准口型 */
  speaking: boolean
  /** 直播中但未开语音时用程序化口型，保持“主播在讲”的观感 */
  live: boolean
  /** 形象配置：图片 URL 走“店铺形象图 + 2D 口型叠加”；`.model3.json`（历史 Live2D）忽略并回退 Canvas 数字人 */
  avatarUrl?: string | null
  /** 图片形象的专用嘴部锚点（来自形象库 preset；URL 调参优先级更高） */
  anchor?: AvatarAnchor | null
  /** 图片形象是否叠加口型（侧脸/静态素材设 false），默认 true */
  lipSync?: boolean
  /** 可选说话循环视频（AI 图生视频），提供时优先于静态图与矢量嘴 */
  talkVideoUrl?: string | null
  /** canvas 挂载后回传（RTC/RTMP 推流用 captureStream） */
  onAvatarCanvasReady?: (canvas: HTMLCanvasElement) => void
}

/**
 * 2D 数字人舞台（T28 + P1 形象升级）：
 * - 默认：自研 Canvas 2D 数字人（`LiveAvatarCanvas`），口型/眨眼/待机/表情与全量自动化钩子，
 *   商用 Live2D 模型与 Cubism Core 已移除，无第三方资产授权义务；
 * - 配置图片 avatarUrl（或 URL 上 ?avatar= 覆盖，供 P1 调试图锚点）时使用
 *   `LivePhotoAvatarCanvas`：店铺提供的精美静态主播图 + 同源视素口型叠加，
 *   仍输出单个 canvas，captureStream→RTMP 链路不变；
 * - 平台仍保留 avatarUrl 指向 `.model3.json` 的历史配置，运行时自动回退 Canvas 数字人；
 * - 声波条与口型同源（speech-player 视素/振幅），独立轻量 rAF，不触发 React 重渲染。
 */
export function LiveAvatarStage({
  speaking,
  live,
  avatarUrl,
  anchor,
  lipSync = true,
  talkVideoUrl = null,
  onAvatarCanvasReady,
}: LiveAvatarStageProps) {
  const barsRef = useRef<Array<HTMLSpanElement | null>>([])

  // URL ?avatar= 覆盖只在客户端挂载后读取，避免 SSR/水合不一致
  const [urlAvatar, setUrlAvatar] = useState<string | null>(null)
  useEffect(() => {
    try {
      const v = new URLSearchParams(window.location.search).get("avatar")
      setUrlAvatar(v)
    } catch {
      setUrlAvatar(null)
    }
  }, [])

  const configuredUrl = urlAvatar ?? avatarUrl ?? null
  const isLegacyModel = Boolean(configuredUrl && LEGACY_MODEL_RE.test(configuredUrl))
  const imageUrl = configuredUrl && !isLegacyModel ? configuredUrl : null
  const showCanvas = !imageUrl

  useEffect(() => {
    if (!showCanvas) return
    const bars = barsRef.current.filter((b): b is HTMLSpanElement => b !== null)
    if (bars.length === 0) return
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

    let raf = 0
    const tick = (now: number) => {
      const frame = speaking ? speechPlayer.getLipSyncFrame() : null
      const open = frame ? frame.open : speaking ? speechPlayer.getLevel() : 0
      bars.forEach((bar, i) => {
        const phase = Math.sin(now / 130 + i * 0.9) * 0.5 + 0.5
        const h = 6 + open * 26 * (0.45 + phase * 0.55) * (i % 2 === 0 ? 1 : 0.82)
        bar.style.height = `${h.toFixed(1)}px`
        bar.style.opacity = reduceMotion ? "0.7" : "1"
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [speaking, live, showCanvas])

  return (
    <div className="flex flex-col items-center gap-2">
      {imageUrl ? (
        <LivePhotoAvatarCanvas
          imageUrl={imageUrl}
          speaking={speaking}
          live={live}
          anchor={anchor ?? undefined}
          lipSync={lipSync}
          videoSrc={talkVideoUrl ?? undefined}
          onCanvasReady={onAvatarCanvasReady}
        />
      ) : (
        <LiveAvatarCanvas
          speaking={speaking}
          live={live}
          onCanvasReady={onAvatarCanvasReady}
        />
      )}

      {/* 声波条：与口型同源振幅 */}
      <div className="flex h-6 items-end gap-1" aria-hidden>
        {Array.from({ length: BAR_COUNT }).map((_, i) => (
          <span
            key={i}
            ref={(el) => {
              barsRef.current[i] = el
            }}
            className="w-2 rounded-sm bg-accent/80"
            style={{ height: 6 }}
          />
        ))}
      </div>
    </div>
  )
}
