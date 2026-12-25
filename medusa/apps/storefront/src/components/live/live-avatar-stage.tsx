"use client"

import { useEffect, useRef, useState } from "react"
import { speechPlayer } from "@/lib/live/speech-player"
import type { Viseme } from "@/lib/live/viseme"
import { Live2DAvatar } from "./live2d-avatar"

const BAR_COUNT = 5
const MODEL_URL_RE = /\.model3\.json(\?.*)?$/i

/** 无音素帧（音频未就绪/静音讲解）时程序化轮播的视素，保持“在讲话”的观感 */
const TALK_VISEMES: Viseme[] = ["A", "E", "O", "I", "U"]

/** SVG 嘴部几何：rx 为半宽，maxRy 为满开口半高，cy 为嘴中心高度 */
const SVG_MOUTH: Record<Viseme, { rx: number; maxRy: number; cy: number }> = {
  CLOSED: { rx: 10.5, maxRy: 1.2, cy: 221 },
  M: { rx: 11, maxRy: 1.4, cy: 221.4 },
  F: { rx: 10.5, maxRy: 5, cy: 221 },
  A: { rx: 12.5, maxRy: 14, cy: 221 },
  E: { rx: 14.5, maxRy: 10, cy: 221 },
  I: { rx: 15.5, maxRy: 5.6, cy: 221 },
  O: { rx: 9.5, maxRy: 11, cy: 221.5 },
  U: { rx: 7.2, maxRy: 8.6, cy: 222.4 },
}

interface LiveAvatarStageProps {
  /** TTS 正在朗读时用车载视素时间线驱动精准口型 */
  speaking: boolean
  /** 直播中但未开语音时用程序化口型，保持“主播在讲”的观感 */
  live: boolean
  /** 真实形象：图片 URL 走静态头像；`.model3.json` 走 Live2D 模型（失败自动降级 SVG） */
  avatarUrl?: string | null
}

/**
 * 2D 数字人舞台（二期 T28）：
 * - Live2D 路线：`avatarUrl` 指向 `.model3.json` 时挂载 Live2D 模型，视素帧映射到 Cubism 口型参数；
 * - 内置 SVG「小C」：按视素（A/E/I/O/U/M/F/CLOSED）绘制不同嘴型几何（张开/展唇/圆唇/闭唇/露齿/舌位），
 *   而非单一振幅椭圆；口型由 speech-player 的视素时间线按音频 currentTime 采样，实现音画同步；
 * - 眨眼、呼吸、点头等次要动作由 rAF 直接改 SVG 属性，不走 React 状态，避免 60fps 重渲染；
 * - 尊重 prefers-reduced-motion：保留口型，去掉眨眼/点头/光晕脉动；
 * - 配置图片 avatarUrl 时使用真实头像并保留声波反馈，作为无口型能力时的降级形态。
 */
export function LiveAvatarStage({ speaking, live, avatarUrl }: LiveAvatarStageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const mouthOpenRef = useRef<SVGEllipseElement | null>(null)
  const mouthClipRef = useRef<SVGEllipseElement | null>(null)
  const mouthLineRef = useRef<SVGPathElement | null>(null)
  const teethRef = useRef<SVGRectElement | null>(null)
  const tongueRef = useRef<SVGEllipseElement | null>(null)
  const headRef = useRef<SVGGElement | null>(null)
  const eyesRef = useRef<SVGGElement | null>(null)
  const haloRef = useRef<SVGEllipseElement | null>(null)
  const barsRef = useRef<Array<HTMLSpanElement | null>>([])
  const [live2dFailed, setLive2dFailed] = useState(false)

  // 默认 Live2D 模型：robotConfig.avatarUrl > NEXT_PUBLIC_LIVE2D_MODEL_URL > 内置 Hiyori 示例模型
  // （加载/渲染失败会由 live2dFailed 自动降级为下方 SVG 视素主播）
  const defaultModelUrl = "/live2d/hiyori/Hiyori.model3.json"
  const effectiveAvatarUrl =
    avatarUrl || process.env.NEXT_PUBLIC_LIVE2D_MODEL_URL || defaultModelUrl
  const isModel = Boolean(effectiveAvatarUrl && MODEL_URL_RE.test(effectiveAvatarUrl))
  const showSvg = !effectiveAvatarUrl || live2dFailed

  useEffect(() => {
    setLive2dFailed(false)
  }, [effectiveAvatarUrl])

  useEffect(() => {
    if (!showSvg) return
    const mouthOpen = mouthOpenRef.current
    const mouthClip = mouthClipRef.current
    const mouthLine = mouthLineRef.current
    const teeth = teethRef.current
    const tongue = tongueRef.current
    const head = headRef.current
    const eyes = eyesRef.current
    const halo = haloRef.current
    const bars = barsRef.current.filter((b): b is HTMLSpanElement => b !== null)
    if (!mouthOpen || !mouthLine || !head || !halo) return
    // 减弱动效偏好下保留口型（传达“正在讲话”的功能性信息），但去掉眨眼/点头/光晕脉动
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

    let raf = 0
    let last = performance.now()
    let level = 0
    let nextBlink = last + 1800
    let blinkUntil = 0
    // 平滑后的嘴部几何，避免视素切换硬跳
    let curOpen = 0
    let curRx = SVG_MOUTH.CLOSED.rx
    let curRy = 1.2
    let curCy = SVG_MOUTH.CLOSED.cy
    let curTeeth = 0
    let curTongue = 0

    const tick = (now: number) => {
      const dt = Math.min(80, now - last)
      last = now

      const talkWave = (Math.sin(now / 150) + Math.sin(now / 61) + 2) / 4
      let viseme: Viseme = "CLOSED"
      let targetOpen = 0
      let targetTeeth = 0
      let targetTongue = 0

      if (speaking) {
        const frame = speechPlayer.getLipSyncFrame()
        if (frame) {
          // 精准唇形：视素时间线按音频时钟采样
          viseme = frame.viseme
          targetOpen = frame.open
          level = frame.level
          targetTeeth = viseme === "I" || viseme === "E" || viseme === "F" ? Math.min(1, targetOpen * 3) : 0
          targetTongue = viseme === "A" || viseme === "O" ? Math.min(1, targetOpen * 1.6) : 0
        } else {
          // 纯音频兜底（分析链不可用/元数据未就绪）：程序化视素 + 实测振幅
          const measured = speechPlayer.getLevel()
          level = measured
          viseme = TALK_VISEMES[Math.floor(now / 230) % TALK_VISEMES.length]
          targetOpen = measured > 0.04 ? Math.max(0.25, measured) : 0.24 + talkWave * 0.42
        }
      } else if (live) {
        viseme = TALK_VISEMES[Math.floor(now / 260) % TALK_VISEMES.length]
        targetOpen = 0.12 + talkWave * 0.4
      }

      if (reduceMotion) targetOpen *= 0.7
      level += (targetOpen - level) * Math.min(1, dt / 80)

      const shape = SVG_MOUTH[viseme]
      const k = 1 - Math.exp(-dt / 38)
      curOpen += (targetOpen - curOpen) * k
      curRx += (shape.rx * (0.96 + curOpen * 0.1) - curRx) * k
      curRy += (1.2 + curOpen * (shape.maxRy - 1.2) - curRy) * k
      curCy += (shape.cy - curCy) * k
      curTeeth += (targetTeeth - curTeeth) * k
      curTongue += (targetTongue - curTongue) * k

      // 调试/验收钩子：把当前视素与张口度写到根节点，便于自动化采样口型序列
      const root = svgRef.current
      if (root) {
        root.dataset.viseme = viseme
        root.dataset.mouthOpen = curOpen.toFixed(2)
      }

      const cx = 160
      const openVisible = curRy > 2.2
      mouthOpen.setAttribute("cx", String(cx))
      mouthOpen.setAttribute("cy", curCy.toFixed(2))
      mouthOpen.setAttribute("rx", curRx.toFixed(2))
      mouthOpen.setAttribute("ry", curRy.toFixed(2))
      mouthOpen.setAttribute("opacity", openVisible ? "1" : "0")
      mouthLine.setAttribute("opacity", openVisible ? "0" : "1")
      if (mouthClip) {
        mouthClip.setAttribute("cy", curCy.toFixed(2))
        mouthClip.setAttribute("rx", curRx.toFixed(2))
        mouthClip.setAttribute("ry", curRy.toFixed(2))
      }
      if (teeth) {
        // 上齿：贴在口腔顶部，随开口度与展唇/唇齿视素出现
        teeth.setAttribute("x", (cx - curRx * 0.86).toFixed(2))
        teeth.setAttribute("y", (curCy - curRy + 0.4).toFixed(2))
        teeth.setAttribute("width", (curRx * 1.72).toFixed(2))
        teeth.setAttribute("height", Math.min(3.2, curRy * 0.5).toFixed(2))
        teeth.setAttribute("rx", Math.min(1.6, curRy * 0.25).toFixed(2))
        teeth.setAttribute("opacity", Math.min(0.95, curTeeth).toFixed(2))
      }
      if (tongue) {
        // 舌位：大开口 A/O 时出现在口腔下半部
        tongue.setAttribute("cx", String(cx))
        tongue.setAttribute("cy", (curCy + curRy * 0.62).toFixed(2))
        tongue.setAttribute("rx", (curRx * 0.62).toFixed(2))
        tongue.setAttribute("ry", Math.max(0, curRy * 0.42).toFixed(2))
        tongue.setAttribute("opacity", Math.min(0.9, curTongue).toFixed(2))
      }

      const breathe = reduceMotion ? 0 : Math.sin(now / 1500) * 1.8
      const nod = reduceMotion ? 0 : curOpen * 2.4 * Math.sin(now / 240)
      head.setAttribute("transform", `translate(0 ${(breathe + nod).toFixed(2)})`)

      if (eyes && !reduceMotion) {
        if (now > nextBlink) {
          blinkUntil = now + 110
          nextBlink = now + 2400 + Math.random() * 2800
        }
        const blink = now < blinkUntil
        eyes.style.transformBox = "fill-box"
        eyes.style.transformOrigin = "center"
        eyes.style.transform = blink ? "scaleY(0.08)" : "scaleY(1)"
      }

      halo.setAttribute("opacity", reduceMotion ? "0.18" : (0.14 + curOpen * 0.32).toFixed(2))

      bars.forEach((bar, i) => {
        const phase = Math.sin(now / 130 + i * 0.9) * 0.5 + 0.5
        const h = 6 + curOpen * 26 * (0.45 + phase * 0.55) * (i % 2 === 0 ? 1 : 0.82)
        bar.style.height = `${h.toFixed(1)}px`
      })

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [speaking, live, showSvg])

  return (
    <div className="flex flex-col items-center gap-2">
      {isModel && effectiveAvatarUrl && !live2dFailed ? (
        <Live2DAvatar
          modelUrl={effectiveAvatarUrl}
          speaking={speaking}
          live={live}
          onError={() => setLive2dFailed(true)}
        />
      ) : effectiveAvatarUrl && !isModel ? (
        <div className="relative">
          <span
            aria-hidden
            className="absolute inset-0 -z-10 animate-pulse rounded-full bg-accent/25 blur-xl"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={effectiveAvatarUrl}
            alt="AI 虚拟主播形象"
            className="h-40 w-40 rounded-full object-cover ring-4 ring-accent/40"
          />
        </div>
      ) : (
        <svg
          ref={svgRef}
          role="img"
          aria-label="AI 虚拟主播小C 2D 数字人形象"
          viewBox="0 0 320 360"
          className="h-[26vh] max-h-[200px] min-h-[150px] w-auto drop-shadow-[0_18px_36px_rgba(0,0,0,0.45)]"
        >
          <defs>
            <radialGradient id="liveAvatarHalo" cx="50%" cy="45%" r="50%">
              <stop offset="0%" stopColor="#ff5a1f" stopOpacity="0.55" />
              <stop offset="70%" stopColor="#ff5a1f" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#ff5a1f" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="liveAvatarJacket" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2f3b4a" />
              <stop offset="100%" stopColor="#1a222c" />
            </linearGradient>
            <linearGradient id="liveAvatarSkin" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fad7ba" />
              <stop offset="100%" stopColor="#eab894" />
            </linearGradient>
            <linearGradient id="liveAvatarHair" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#39424f" />
              <stop offset="100%" stopColor="#1d232c" />
            </linearGradient>
            <clipPath id="liveAvatarMouthClip">
              <ellipse ref={mouthClipRef} cx="160" cy="221" rx="10.5" ry="1.2" />
            </clipPath>
          </defs>

          {/* 光晕与地面 */}
          <ellipse ref={haloRef} cx="160" cy="150" rx="132" ry="132" fill="url(#liveAvatarHalo)" opacity="0.14" />
          <ellipse cx="160" cy="340" rx="96" ry="14" fill="#ffffff" opacity="0.06" />

          {/* 身体 / 工装外套 */}
          <path
            d="M52 360 C52 292 96 262 160 262 C224 262 268 292 268 360 Z"
            fill="url(#liveAvatarJacket)"
          />
          <path d="M160 262 L138 300 L160 322 L182 300 Z" fill="#f4f6f7" opacity="0.9" />
          <path d="M160 262 L138 300 L160 322 Z" fill="#dfe4e8" />
          <path d="M112 286 L160 322 L208 286 L226 300 L198 360 L122 360 L94 300 Z" fill="#ff5a1f" opacity="0.16" />
          {/* 工牌 */}
          <rect x="196" y="300" width="34" height="22" rx="3" fill="#0f161e" opacity="0.75" />
          <rect x="200" y="305" width="26" height="3" rx="1.5" fill="#ff5a1f" />
          <rect x="200" y="311" width="18" height="3" rx="1.5" fill="#ffffff" opacity="0.45" />

          {/* 头部（呼吸/点头整体位移） */}
          <g ref={headRef}>
            {/* 脖子 */}
            <path d="M144 232 L176 232 L176 268 L144 268 Z" fill="#d9a982" />
            {/* 耳机头梁 */}
            <path
              d="M96 168 C96 112 120 86 160 86 C200 86 224 112 224 168"
              fill="none"
              stroke="#ff5a1f"
              strokeWidth="9"
              strokeLinecap="round"
              opacity="0.9"
            />
            {/* 耳朵 */}
            <ellipse cx="100" cy="180" rx="10" ry="14" fill="#eab894" />
            <ellipse cx="220" cy="180" rx="10" ry="14" fill="#eab894" />
            {/* 耳罩 */}
            <rect x="82" y="158" width="22" height="42" rx="11" fill="#222b36" />
            <rect x="216" y="158" width="22" height="42" rx="11" fill="#222b36" />
            <rect x="86" y="166" width="6" height="26" rx="3" fill="#ff5a1f" opacity="0.85" />
            {/* 麦克风臂 */}
            <path
              d="M96 196 C88 214 100 228 122 232"
              fill="none"
              stroke="#ff5a1f"
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.85"
            />
            <circle cx="124" cy="232" r="6" fill="#ff5a1f" />

            {/* 脸 */}
            <ellipse cx="160" cy="180" rx="56" ry="62" fill="url(#liveAvatarSkin)" />
            {/* 头发 */}
            <path
              d="M104 168 C104 116 128 96 160 96 C192 96 216 116 216 168 C208 140 190 128 160 128 C130 128 112 140 104 168 Z"
              fill="url(#liveAvatarHair)"
            />
            <path d="M160 96 C186 96 206 106 214 124 C200 112 182 108 160 108 Z" fill="#4a5563" opacity="0.6" />
            {/* 两侧鬓发，避免只像一顶帽子 */}
            <path d="M106 158 C99 188 103 214 118 228 C110 208 108 184 111 162 Z" fill="url(#liveAvatarHair)" />
            <path d="M214 158 C221 188 217 214 202 228 C210 208 212 184 209 162 Z" fill="url(#liveAvatarHair)" />
            {/* 刘海 */}
            <path d="M126 138 C142 124 178 124 194 138 C180 132 168 130 160 130 C150 130 138 132 126 138 Z" fill="#2b333d" opacity="0.85" />

            {/* 眼睛（整组眨眼） */}
            <g ref={eyesRef}>
              <ellipse cx="140" cy="176" rx="11" ry="8" fill="#ffffff" />
              <ellipse cx="180" cy="176" rx="11" ry="8" fill="#ffffff" />
              <circle cx="141" cy="176" r="5.4" fill="#1f2732" />
              <circle cx="181" cy="176" r="5.4" fill="#1f2732" />
              <circle cx="142.8" cy="174" r="1.8" fill="#ffffff" />
              <circle cx="182.8" cy="174" r="1.8" fill="#ffffff" />
            </g>
            {/* 眉毛 */}
            <path d="M130 160 C136 155 146 155 152 159" fill="none" stroke="#2b333d" strokeWidth="3.4" strokeLinecap="round" />
            <path d="M168 159 C174 155 184 155 190 160" fill="none" stroke="#2b333d" strokeWidth="3.4" strokeLinecap="round" />
            {/* 腮红 */}
            <ellipse cx="124" cy="194" rx="10" ry="5" fill="#ff8a6a" opacity="0.28" />
            <ellipse cx="196" cy="194" rx="10" ry="5" fill="#ff8a6a" opacity="0.28" />
            {/* 鼻子 */}
            <path d="M160 186 L160 198 L166 198" fill="none" stroke="#cf9a76" strokeWidth="2.6" strokeLinecap="round" />

            {/* 嘴：闭合线 + 视素口腔（椭圆/上下齿/舌位，rAF 驱动几何） */}
            <path
              ref={mouthLineRef}
              d="M147 220 Q160 227 173 220"
              fill="none"
              stroke="#c0604a"
              strokeWidth="3.6"
              strokeLinecap="round"
            />
            <g clipPath="url(#liveAvatarMouthClip)">
              <ellipse
                ref={mouthOpenRef}
                cx="160"
                cy="221"
                rx="10.5"
                ry="1.2"
                fill="#7c332b"
                stroke="#c0604a"
                strokeWidth="2.2"
                opacity="0"
              />
              <ellipse ref={tongueRef} cx="160" cy="226" rx="6" ry="1.5" fill="#c4675e" opacity="0" />
              <rect ref={teethRef} x="150" y="216" width="20" height="1" rx="1" fill="#fdf6ef" opacity="0" />
            </g>
          </g>
        </svg>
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
