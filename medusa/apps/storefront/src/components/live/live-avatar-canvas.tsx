"use client"

/**
 * 自研 Canvas 2D 数字人（T28）。
 *
 * 背景：商用 Live2D 模型（Hiyori）与 Cubism Core 已全部移除，改为仓内自研的
 * Canvas 2D 渲染器，不依赖任何第三方数字人 SDK/模型资产，无商用授权义务。
 *
 * 能力：
 * - 精准口型：由 speech-player 的视素时间线（pinyin-pro 音素 → viseme）按音频
 *   currentTime 采样，绘制 8 种唇形（A/E/I/O/U/M/F/CLOSED），含牙齿/舌位/圆展唇；
 * - 次要动作：呼吸起伏、轻微点头/侧摆、随机眨眼、讲解时抬眉与腮红加深；
 * - 待机：未开语音但直播中时程序化口型（TALK_VISEMES 轮播），保持“在讲”的观感；
 * - 声波条：与口型同源的胸腔电平条，单一 rAF 驱动，不走 React 状态（避免 60fps 重渲染）；
 * - 自动化钩子：canvas 暴露 data-avatar-engine="canvas-2d"、data-viseme、data-mouth-open、
 *   data-state，供冒烟脚本采样口型序列与状态；
 * - RTC 就绪：`onCanvasReady` 回传 canvas，可直接 canvas.captureStream() 推流；
 * - 尊重 prefers-reduced-motion：保留口型，去掉眨眼/点头/呼吸/光晕脉动。
 */

import { useEffect, useRef } from "react"
import { speechPlayer } from "@/lib/live/speech-player"
import type { Viseme } from "@/lib/live/viseme"

const VIEW_W = 320
const VIEW_H = 360

/** 无音素帧（音频未就绪/静音讲解）时程序化轮播的视素 */
const TALK_VISEMES: Viseme[] = ["A", "E", "O", "I", "U"]

/** 嘴部几何：rx 半宽，maxRy 满开口半高，cy 嘴中心高度 */
const MOUTH: Record<Viseme, { rx: number; maxRy: number; cy: number }> = {
  CLOSED: { rx: 10.5, maxRy: 1.2, cy: 221 },
  M: { rx: 11, maxRy: 1.4, cy: 221.4 },
  F: { rx: 10.5, maxRy: 5, cy: 221 },
  A: { rx: 12.5, maxRy: 14, cy: 221 },
  E: { rx: 14.5, maxRy: 10, cy: 221 },
  I: { rx: 15.5, maxRy: 5.6, cy: 221 },
  O: { rx: 9.5, maxRy: 11, cy: 221.5 },
  U: { rx: 7.2, maxRy: 8.6, cy: 222.4 },
}

interface LiveAvatarCanvasProps {
  /** TTS 正在朗读：用车载视素时间线驱动精准口型 */
  speaking: boolean
  /** 直播中但未开语音：程序化口型保持“主播在讲”的观感 */
  live: boolean
  /** canvas 挂载后回传（RTC 推流用 captureStream） */
  onCanvasReady?: (canvas: HTMLCanvasElement) => void
}

/** 圆角矩形（避免依赖 ctx.roundRect 的浏览器版本差异） */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function ellipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number
) {
  ctx.beginPath()
  ctx.ellipse(cx, cy, Math.max(0.01, rx), Math.max(0.01, ry), 0, 0, Math.PI * 2)
}

export function LiveAvatarCanvas({ speaking, live, onCanvasReady }: LiveAvatarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const speakingRef = useRef(speaking)
  const liveRef = useRef(live)
  const onReadyRef = useRef(onCanvasReady)
  speakingRef.current = speaking
  liveRef.current = live
  onReadyRef.current = onCanvasReady

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(VIEW_W * dpr)
    canvas.height = Math.round(VIEW_H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    onReadyRef.current?.(canvas)

    // 渐变只创建一次（几何与颜色恒定），避免每帧分配
    const halo = ctx.createRadialGradient(160, 150, 0, 160, 150, 132)
    halo.addColorStop(0, "rgba(255,90,31,0.55)")
    halo.addColorStop(0.7, "rgba(255,90,31,0.12)")
    halo.addColorStop(1, "rgba(255,90,31,0)")
    const jacket = ctx.createLinearGradient(0, 262, 0, 360)
    jacket.addColorStop(0, "#2f3b4a")
    jacket.addColorStop(1, "#1a222c")
    const skin = ctx.createLinearGradient(0, 118, 0, 242)
    skin.addColorStop(0, "#fad7ba")
    skin.addColorStop(1, "#eab894")
    const hair = ctx.createLinearGradient(0, 96, 0, 180)
    hair.addColorStop(0, "#39424f")
    hair.addColorStop(1, "#1d232c")

    const reduceMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

    let raf = 0
    let last = performance.now()
    let level = 0
    let nextBlink = last + 1800
    let blinkUntil = 0
    let curOpen = 0
    let curRx = MOUTH.CLOSED.rx
    let curRy = 1.2
    let curCy = MOUTH.CLOSED.cy
    let curTeeth = 0
    let curTongue = 0

    // 当前视素（drawHead 读取，保证头/口型/同帧状态一致）
    const visemeRef = { current: "CLOSED" as Viseme }

    const drawHead = (headX: number, headY: number, blinkScale: number, browLift: number) => {
      ctx.save()
      ctx.translate(headX, headY)

      // 脖子
      ctx.fillStyle = "#d9a982"
      ctx.beginPath()
      ctx.moveTo(144, 232)
      ctx.lineTo(176, 232)
      ctx.lineTo(176, 268)
      ctx.lineTo(144, 268)
      ctx.closePath()
      ctx.fill()

      // 耳机头梁
      ctx.strokeStyle = "rgba(255,90,31,0.9)"
      ctx.lineWidth = 9
      ctx.lineCap = "round"
      ctx.beginPath()
      ctx.moveTo(96, 168)
      ctx.bezierCurveTo(96, 112, 120, 86, 160, 86)
      ctx.bezierCurveTo(200, 86, 224, 112, 224, 168)
      ctx.stroke()

      // 耳朵 + 耳罩
      ctx.fillStyle = "#eab894"
      ellipse(ctx, 100, 180, 10, 14)
      ctx.fill()
      ellipse(ctx, 220, 180, 10, 14)
      ctx.fill()
      ctx.fillStyle = "#222b36"
      roundRect(ctx, 82, 158, 22, 42, 11)
      ctx.fill()
      roundRect(ctx, 216, 158, 22, 42, 11)
      ctx.fill()
      ctx.fillStyle = "rgba(255,90,31,0.85)"
      roundRect(ctx, 86, 166, 6, 26, 3)
      ctx.fill()

      // 麦克风臂
      ctx.strokeStyle = "rgba(255,90,31,0.85)"
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(96, 196)
      ctx.bezierCurveTo(88, 214, 100, 228, 122, 232)
      ctx.stroke()
      ctx.fillStyle = "#ff5a1f"
      ellipse(ctx, 124, 232, 6, 6)
      ctx.fill()

      // 脸
      ctx.fillStyle = skin
      ellipse(ctx, 160, 180, 56, 62)
      ctx.fill()

      // 头发（主发 + 高光 + 鬓发 + 刘海）
      ctx.fillStyle = hair
      ctx.beginPath()
      ctx.moveTo(104, 168)
      ctx.bezierCurveTo(104, 116, 128, 96, 160, 96)
      ctx.bezierCurveTo(192, 96, 216, 116, 216, 168)
      ctx.bezierCurveTo(208, 140, 190, 128, 160, 128)
      ctx.bezierCurveTo(130, 128, 112, 140, 104, 168)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = "rgba(74,85,99,0.6)"
      ctx.beginPath()
      ctx.moveTo(160, 96)
      ctx.bezierCurveTo(186, 96, 206, 106, 214, 124)
      ctx.bezierCurveTo(200, 112, 182, 108, 160, 108)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = hair
      ctx.beginPath()
      ctx.moveTo(106, 158)
      ctx.bezierCurveTo(99, 188, 103, 214, 118, 228)
      ctx.bezierCurveTo(110, 208, 108, 184, 111, 162)
      ctx.closePath()
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(214, 158)
      ctx.bezierCurveTo(221, 188, 217, 214, 202, 228)
      ctx.bezierCurveTo(210, 208, 212, 184, 209, 162)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = "rgba(43,51,61,0.85)"
      ctx.beginPath()
      ctx.moveTo(126, 138)
      ctx.bezierCurveTo(142, 124, 178, 124, 194, 138)
      ctx.bezierCurveTo(180, 132, 168, 130, 160, 130)
      ctx.bezierCurveTo(150, 130, 138, 132, 126, 138)
      ctx.closePath()
      ctx.fill()

      // 眼睛（整组眨眼：围绕 y=176 纵向压缩）
      ctx.save()
      ctx.translate(0, 176)
      ctx.scale(1, blinkScale)
      ctx.translate(0, -176)
      ctx.fillStyle = "#ffffff"
      ellipse(ctx, 140, 176, 11, 8)
      ctx.fill()
      ellipse(ctx, 180, 176, 11, 8)
      ctx.fill()
      ctx.fillStyle = "#1f2732"
      ellipse(ctx, 141, 176, 5.4, 5.4)
      ctx.fill()
      ellipse(ctx, 181, 176, 5.4, 5.4)
      ctx.fill()
      ctx.fillStyle = "#ffffff"
      ellipse(ctx, 142.8, 174, 1.8, 1.8)
      ctx.fill()
      ellipse(ctx, 182.8, 174, 1.8, 1.8)
      ctx.fill()
      ctx.restore()

      // 眉毛（讲解时抬眉 = 表情变化）
      ctx.strokeStyle = "#2b333d"
      ctx.lineWidth = 3.4
      ctx.lineCap = "round"
      ctx.beginPath()
      ctx.moveTo(130, 160 - browLift)
      ctx.bezierCurveTo(136, 155 - browLift, 146, 155 - browLift, 152, 159 - browLift)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(168, 159 - browLift)
      ctx.bezierCurveTo(174, 155 - browLift, 184, 155 - browLift, 190, 160 - browLift)
      ctx.stroke()

      // 腮红（讲解时略深）
      ctx.fillStyle = `rgba(255,138,106,${(0.28 + curOpen * 0.12).toFixed(2)})`
      ellipse(ctx, 124, 194, 10, 5)
      ctx.fill()
      ellipse(ctx, 196, 194, 10, 5)
      ctx.fill()

      // 鼻子
      ctx.strokeStyle = "#cf9a76"
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.moveTo(160, 186)
      ctx.lineTo(160, 198)
      ctx.lineTo(166, 198)
      ctx.stroke()

      // 嘴
      const shape = MOUTH[visemeRef.current]
      const cx = 160
      const openVisible = curRy > 2.2
      if (openVisible) {
        // 口腔（裁剪出牙齿/舌位）
        ctx.save()
        ellipse(ctx, cx, curCy, curRx, curRy)
        ctx.clip()
        ctx.fillStyle = "#7c332b"
        ctx.fillRect(cx - curRx, curCy - curRy, curRx * 2, curRy * 2)
        ctx.fillStyle = `rgba(253,246,239,${Math.min(0.95, curTeeth).toFixed(2)})`
        roundRect(ctx, cx - curRx * 0.86, curCy - curRy + 0.4, curRx * 1.72, Math.min(3.2, curRy * 0.5), 1.4)
        ctx.fill()
        ctx.fillStyle = `rgba(196,103,94,${Math.min(0.9, curTongue).toFixed(2)})`
        ellipse(ctx, cx, curCy + curRy * 0.62, curRx * 0.62, Math.max(0, curRy * 0.42))
        ctx.fill()
        ctx.restore()
        ctx.strokeStyle = "#c0604a"
        ctx.lineWidth = 2.2
        ellipse(ctx, cx, curCy, curRx, curRy)
        ctx.stroke()
      } else {
        // 闭口线：未开口时轻微上翘的微笑
        ctx.strokeStyle = "#c0604a"
        ctx.lineWidth = 3.6
        ctx.lineCap = "round"
        ctx.beginPath()
        ctx.moveTo(147, 220)
        ctx.quadraticCurveTo(160, 227 + (speakingRef.current ? 0 : 1.6), 173, 220)
        ctx.stroke()
      }
      ctx.restore()
    }

    const drawFrame = (now: number) => {
      ctx.clearRect(0, 0, VIEW_W, VIEW_H)

      const talkWave = (Math.sin(now / 150) + Math.sin(now / 61) + 2) / 4
      let viseme: Viseme = "CLOSED"
      let targetOpen = 0
      let targetTeeth = 0
      let targetTongue = 0

      if (speakingRef.current) {
        const frame = speechPlayer.getLipSyncFrame()
        if (frame) {
          viseme = frame.viseme
          targetOpen = frame.open
          level = frame.level
          targetTeeth =
            viseme === "I" || viseme === "E" || viseme === "F" ? Math.min(1, targetOpen * 3) : 0
          targetTongue = viseme === "A" || viseme === "O" ? Math.min(1, targetOpen * 1.6) : 0
        } else {
          // 纯音频兜底：程序化视素 + 实测振幅
          const measured = speechPlayer.getLevel()
          level = measured
          viseme = TALK_VISEMES[Math.floor(now / 230) % TALK_VISEMES.length]
          targetOpen = measured > 0.04 ? Math.max(0.25, measured) : 0.24 + talkWave * 0.42
        }
      } else if (liveRef.current) {
        viseme = TALK_VISEMES[Math.floor(now / 260) % TALK_VISEMES.length]
        targetOpen = 0.12 + talkWave * 0.4
      }

      if (reduceMotion) targetOpen *= 0.7

      const shape = MOUTH[viseme]
      const k = 1 - Math.exp(-16 / 38) // 固定 ~16ms 步长的平滑系数
      curOpen += (targetOpen - curOpen) * k
      curRx += (shape.rx * (0.96 + curOpen * 0.1) - curRx) * k
      curRy += (1.2 + curOpen * (shape.maxRy - 1.2) - curRy) * k
      curCy += (shape.cy - curCy) * k
      curTeeth += (targetTeeth - curTeeth) * k
      curTongue += (targetTongue - curTongue) * k
      visemeRef.current = viseme

      // 光晕
      ctx.globalAlpha = reduceMotion ? 0.18 : 0.14 + curOpen * 0.32
      ctx.fillStyle = halo
      ellipse(ctx, 160, 150, 132, 132)
      ctx.fill()
      ctx.globalAlpha = 1

      // 地面
      ctx.fillStyle = "rgba(255,255,255,0.06)"
      ellipse(ctx, 160, 340, 96, 14)
      ctx.fill()

      // 身体 / 工装外套
      ctx.fillStyle = jacket
      ctx.beginPath()
      ctx.moveTo(52, 360)
      ctx.bezierCurveTo(52, 292, 96, 262, 160, 262)
      ctx.bezierCurveTo(224, 262, 268, 292, 268, 360)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = "rgba(244,246,247,0.9)"
      ctx.beginPath()
      ctx.moveTo(160, 262)
      ctx.lineTo(138, 300)
      ctx.lineTo(160, 322)
      ctx.lineTo(182, 300)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = "#dfe4e8"
      ctx.beginPath()
      ctx.moveTo(160, 262)
      ctx.lineTo(138, 300)
      ctx.lineTo(160, 322)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = "rgba(255,90,31,0.16)"
      ctx.beginPath()
      ctx.moveTo(112, 286)
      ctx.lineTo(160, 322)
      ctx.lineTo(208, 286)
      ctx.lineTo(226, 300)
      ctx.lineTo(198, 360)
      ctx.lineTo(122, 360)
      ctx.lineTo(94, 300)
      ctx.closePath()
      ctx.fill()
      // 工牌
      ctx.fillStyle = "rgba(15,22,30,0.75)"
      roundRect(ctx, 196, 300, 34, 22, 3)
      ctx.fill()
      ctx.fillStyle = "#ff5a1f"
      roundRect(ctx, 200, 305, 26, 3, 1.5)
      ctx.fill()
      ctx.fillStyle = "rgba(255,255,255,0.45)"
      roundRect(ctx, 200, 311, 18, 3, 1.5)
      ctx.fill()

      // 胸腔声波条（与口型同源）
      for (let i = 0; i < 5; i += 1) {
        const phase = Math.sin(now / 130 + i * 0.9) * 0.5 + 0.5
        const h = 6 + curOpen * 26 * (0.45 + phase * 0.55) * (i % 2 === 0 ? 1 : 0.82)
        ctx.fillStyle = "rgba(255,90,31,0.8)"
        roundRect(ctx, 130 + i * 13, 348 - h, 8, h, 2)
        ctx.fill()
      }

      // 头部：呼吸 + 点头 + 轻微侧摆
      const breathe = reduceMotion ? 0 : Math.sin(now / 1500) * 1.8
      const nod = reduceMotion ? 0 : curOpen * 2.4 * Math.sin(now / 240)
      const sway = reduceMotion ? 0 : Math.sin(now / 2600) * 1.6

      // 眨眼
      let blinkScale = 1
      if (!reduceMotion) {
        if (now > nextBlink) {
          blinkUntil = now + 110
          nextBlink = now + 2400 + Math.random() * 2800
        }
        if (now < blinkUntil) blinkScale = 0.08
      }

      const browLift = reduceMotion ? 0 : (speakingRef.current ? 1.5 : 0) + curOpen * 3
      drawHead(sway, breathe + nod, blinkScale, browLift)

      canvas.dataset.viseme = viseme
      canvas.dataset.mouthOpen = curOpen.toFixed(2)
      canvas.dataset.state = speakingRef.current ? "speaking" : liveRef.current ? "live" : "idle"
    }

    const tick = (now: number) => {
      last = now
      drawFrame(now)
      raf = requestAnimationFrame(tick)
    }

    drawFrame(last)
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="AI 虚拟主播小C 自研 Canvas 2D 数字人形象"
      data-avatar-engine="canvas-2d"
      className="h-[26vh] max-h-[200px] min-h-[150px] w-auto drop-shadow-[0_18px_36px_rgba(0,0,0,0.45)]"
    />
  )
}
