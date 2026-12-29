"use client"

/**
 * 图片型 2D 数字人（P1 形象升级，路线 A）。
 *
 * 设计：素材层（店铺提供的精美主播静态图，cover 适配）+ 可控叠加层（与
 * `LiveAvatarCanvas` 同源的视素口型）。静态照片本身不含说话动画，因此在标定的
 * 嘴部锚点上叠加 8 视素唇形，驱动逻辑（speech-player 视素时间线 / 电平兜底 /
 * live 程序化口型）与手绘 Canvas 版保持一致。
 *
 * 关键约束：
 * - 仍然渲染到一个 <canvas> 并通过 `onCanvasReady` 回传，云端
 *   canvas.captureStream() → x264 → RTMP 链路无需区分手绘/图片形象；
 * - 嘴部锚点因素材构图而异，支持 URL 调参（仅客户端读取）：
 *     mx=50   嘴中心横坐标，画布宽度的百分比（默认 50）
 *     my=62   嘴中心纵坐标，画布高度的百分比（默认 62）
 *     ms=100  嘴部整体缩放百分比（默认 100）
 *   例：/live/LIVE-SES-9001?automation=1&avatar=/live/avatars/host.png&mx=50&my=63&ms=105
 * - 图片需同源（如 /live/avatars/...）或允许 CORS，否则 canvas 会被污染，
 *   captureStream 推出的视频可能黑屏；本地 blob:/data: URL 可安全使用。
 */

import { useEffect, useRef } from "react"
import { speechPlayer } from "@/lib/live/speech-player"
import type { Viseme } from "@/lib/live/viseme"

const VIEW_W = 320
const VIEW_H = 360

/** 无音素帧时程序化轮播的视素（与手绘版一致） */
const TALK_VISEMES: Viseme[] = ["A", "E", "O", "I", "U"]

/** 各视素相对基础嘴型的宽/开口系数（叠加层用，单位为局部像素） */
const SHAPE: Record<Viseme, { rx: number; ry: number; teeth: number; tongue: number }> = {
  CLOSED: { rx: 11.5, ry: 2.4, teeth: 0, tongue: 0 },
  M: { rx: 11, ry: 2.0, teeth: 0, tongue: 0 },
  F: { rx: 11, ry: 5.0, teeth: 0.55, tongue: 0 },
  A: { rx: 12.5, ry: 14.0, teeth: 0.35, tongue: 0.5 },
  E: { rx: 14.5, ry: 10.0, teeth: 0.85, tongue: 0.2 },
  I: { rx: 15.5, ry: 5.6, teeth: 1.0, tongue: 0 },
  O: { rx: 9.5, ry: 11.0, teeth: 0.1, tongue: 0.7 },
  U: { rx: 7.2, ry: 8.6, teeth: 0, tongue: 0.5 },
}

export interface PhotoMouthAnchor {
  /** 0..1，嘴部锚点（唇缝）在画布上的横向比例 */
  x: number
  /** 0..1，嘴部锚点（唇缝）在画布上的纵向比例 */
  y: number
  /** 嘴部整体缩放（同时作用于宽/高，默认 1） */
  scale?: number
  /** 嘴裂宽度独立缩放（适配不同主播图的嘴宽，默认 1） */
  scaleX?: number
  /** 口腔开合高度独立缩放（避免开口过大，默认 1） */
  scaleY?: number
}

interface LivePhotoAvatarCanvasProps {
  imageUrl: string
  speaking: boolean
  live: boolean
  anchor?: Partial<PhotoMouthAnchor>
  /**
   * 是否在照片上叠加实时口型，默认 true。大角度侧脸/原图嘴已张开的素材
   * 正面椭圆叠加会穿帮，设为 false 时保留素材原唇，只输出照片 + 呼吸动效。
   */
  lipSync?: boolean
  /**
   * 可选说话循环视频（AI 图生视频）。提供且可播放时，每帧把视频 cover 绘制到同一
   * canvas（替代静态图与矢量嘴），captureStream→RTMP 推流契约不变。
   */
  videoSrc?: string
  onCanvasReady?: (canvas: HTMLCanvasElement) => void
}

function readUrlAnchor(): Partial<PhotoMouthAnchor> {
  if (typeof window === "undefined") return {}
  const p = new URLSearchParams(window.location.search)
  const num = (k: string) => {
    const v = p.get(k)
    if (v === null) return undefined
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  const mx = num("mx")
  const my = num("my")
  const ms = num("ms")
  const msx = num("msx")
  const msy = num("msy")
  return {
    x: mx === undefined ? undefined : mx / 100,
    y: my === undefined ? undefined : my / 100,
    scale: ms === undefined ? undefined : ms / 100,
    scaleX: msx === undefined ? undefined : msx / 100,
    scaleY: msy === undefined ? undefined : msy / 100,
  }
}

export function LivePhotoAvatarCanvas({
  imageUrl,
  speaking,
  live,
  anchor,
  lipSync = true,
  videoSrc,
  onCanvasReady,
}: LivePhotoAvatarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const speakingRef = useRef(speaking)
  const liveRef = useRef(live)
  const onReadyRef = useRef(onCanvasReady)
  speakingRef.current = speaking
  liveRef.current = live
  onReadyRef.current = onCanvasReady

  // 锚点：URL 调参（?mx=&my=&msx=&msy=，实施标定用）> 形象库 preset（props）> host-001 默认值。
  // 默认值按 public/live/avatars/host-001.png（621×541，cover 放大到约 413×360、
  // 横向居中裁切）实测标定（CDP 逐帧校准，2026-12-28）：
  // 唇缝中心约 canvas (160,212)，嘴裂半宽约 20–22px → x=0.50 / y≈0.59 / scaleX≈1.85。
  // 其余形象的锚点登记在 src/lib/live/avatars.ts；新素材用 calibrate-avatar.mjs 标定。
  const urlAnchor = useRef<Partial<PhotoMouthAnchor>>(readUrlAnchor())
  const ax = urlAnchor.current.x ?? anchor?.x ?? 0.5
  const ay = urlAnchor.current.y ?? anchor?.y ?? 0.59
  const aScale = urlAnchor.current.scale ?? anchor?.scale ?? 1
  const aScaleX = (urlAnchor.current.scaleX ?? anchor?.scaleX ?? 1.85) * aScale
  const aScaleY = (urlAnchor.current.scaleY ?? anchor?.scaleY ?? 1.05) * aScale

  // 定标钩子（仅 URL 参数，供实施时逐店标定嘴部锚点）：?mouthcal=A:0.85
  const calRef = useRef<{ viseme: Viseme; open: number } | null>(null)
  if (typeof window !== "undefined" && calRef.current === null) {
    const raw = new URLSearchParams(window.location.search).get("mouthcal")
    if (raw) {
      const [v, o] = raw.split(":")
      calRef.current = {
        viseme: (v as Viseme) in SHAPE ? (v as Viseme) : "A",
        open: Number.isFinite(Number(o)) ? Number(o) : 0.85,
      }
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    // 至少 2x 超采样：captureStream 推流与全屏放大时，嘴部矢量边缘/渐变/阴影仍细腻；
    // 高 DPI 屏取实际 dpr（封顶 2.5 控制 GPU/内存开销）。绘制坐标始终使用 VIEW_W/H 逻辑单位。
    const renderScale = Math.min(2.5, Math.max(2, window.devicePixelRatio || 1))
    canvas.width = Math.round(VIEW_W * renderScale)
    canvas.height = Math.round(VIEW_H * renderScale)
    ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0)
    onReadyRef.current?.(canvas)

    const reduceMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

    const img = new Image()
    img.crossOrigin = "anonymous"
    let imgReady = false
    let imgError = false
    img.onload = () => {
      imgReady = true
      imgError = false
    }
    img.onerror = () => {
      // CORS 失败时退回普通加载（显示优先；若污染 canvas，推流侧会暴露）
      if (img.crossOrigin) {
        img.crossOrigin = null
        img.src = imageUrl
      } else {
        imgError = true
      }
    }
    img.src = imageUrl

    // 可选说话循环视频：静音循环、内联播放；同源 public 资源不会污染 canvas
    const video = document.createElement("video")
    video.muted = true
    video.playsInline = true
    video.loop = true
    video.preload = "auto"
    video.crossOrigin = "anonymous"
    let videoReady = false
    const markVideoReady = () => {
      if (video.videoWidth > 0) videoReady = true
    }
    video.addEventListener("loadeddata", markVideoReady)
    video.addEventListener("canplay", markVideoReady)
    if (videoSrc) {
      video.src = videoSrc
      void video.play().catch(() => {
        // 自动播放被拦截时保留静态海报帧；P1 演示视频为静音，通常可直接播放
      })
    }

    let raf = 0
    let level = 0
    let curOpen = 0
    let curRx = SHAPE.CLOSED.rx
    let curRy = SHAPE.CLOSED.ry
    let curTeeth = 0
    let curTongue = 0
    const visemeRef = { current: "CLOSED" as Viseme }

    /** cover 方式把素材铺满 320×360，并叠加轻微呼吸缩放 */
    const drawPhoto = (now: number) => {
      const breathe = reduceMotion ? 0 : Math.sin(now / 1500) * 0.004
      const scale = 1 + breathe
      const iw = img.naturalWidth || VIEW_W
      const ih = img.naturalHeight || VIEW_H
      const targetRatio = VIEW_W / VIEW_H
      const imgRatio = iw / ih
      let dw = VIEW_W
      let dh = VIEW_H
      if (imgRatio > targetRatio) {
        dh = VIEW_H
        dw = dh * imgRatio
      } else {
        dw = VIEW_W
        dh = dw / imgRatio
      }
      const w = dw * scale
      const h = dh * scale
      ctx.drawImage(img, (VIEW_W - w) / 2, (VIEW_H - h) / 2, w, h)

      // 底部轻微压暗，让舞台字幕/声波区过渡自然（不遮挡嘴部锚点以上）
      const scrim = ctx.createLinearGradient(0, VIEW_H * 0.78, 0, VIEW_H)
      scrim.addColorStop(0, "rgba(8,10,14,0)")
      scrim.addColorStop(1, "rgba(8,10,14,0.42)")
      ctx.fillStyle = scrim
      ctx.fillRect(0, VIEW_H * 0.78, VIEW_W, VIEW_H * 0.22)
    }

    /** cover 绘制说话循环视频（视频自带自然嘴型与头部微动，不再叠加矢量嘴） */
    const drawVideo = (now: number) => {
      const breathe = reduceMotion ? 0 : Math.sin(now / 2200) * 0.002
      const scale = 1 + breathe
      const vw = video.videoWidth || VIEW_W
      const vh = video.videoHeight || VIEW_H
      const targetRatio = VIEW_W / VIEW_H
      const vRatio = vw / vh
      let sw = vw
      let sh = vh
      // 源裁剪窗口（cover）：裁掉超出目标比例的部分，再整体轻微呼吸缩放
      if (vRatio > targetRatio) {
        sw = vh * targetRatio
      } else {
        sh = vw / targetRatio
      }
      const sx = (vw - sw) / 2
      const sy = (vh - sh) / 2
      const dw = VIEW_W * scale
      const dh = VIEW_H * scale
      ctx.drawImage(video, sx, sy, sw, sh, (VIEW_W - dw) / 2, (VIEW_H - dh) / 2, dw, dh)

      const scrim = ctx.createLinearGradient(0, VIEW_H * 0.78, 0, VIEW_H)
      scrim.addColorStop(0, "rgba(8,10,14,0)")
      scrim.addColorStop(1, "rgba(8,10,14,0.38)")
      ctx.fillStyle = scrim
      ctx.fillRect(0, VIEW_H * 0.78, VIEW_W, VIEW_H * 0.22)
    }

    /**
     * 照片型嘴部叠加 v2（2026-12-28 质感重做）：
     * v1 用高饱和深椭圆 + 粗白牙条 + 实色粉舌，放大/推流后像“黑洞贴纸”。
     * v2：扁圆微笑形内腔 + 径向暖色渐变 + 羽化暗边融入原唇；开口高度收敛并封顶；
     * 牙齿仅在宽唇视素且开口足够时画窄矮半透明一排；舌头仅在大开口时隐约出现；
     * 近闭口只补一条极柔唇缝，保留素材原唇。所有尺寸为 320×360 逻辑坐标。
     */
    const drawMouth = () => {
      const cx = ax * VIEW_W
      const openAmt = Math.max(0, Math.min(1, curOpen))
      // 开口半高：由开合度驱动，系数收敛并封顶，避免极端帧嘴腔过大
      const cavityRy = Math.min(openAmt * 6.2 * aScaleY, 11.5)
      // 嘴裂半宽（略小于 v1，使内腔落在原唇内侧）
      const w = Math.max(3, curRx * aScaleX * 0.9)
      const cy = ay * VIEW_H + 0.6 + cavityRy * 0.1

      // 近闭口：保留原唇，仅沿唇缝补一条柔和暗线
      if (cavityRy < 1.05) {
        const alpha = (1 - cavityRy / 1.05) * 0.3
        ctx.save()
        ctx.translate(cx, ay * VIEW_H)
        ctx.strokeStyle = `rgba(96,34,42,${alpha.toFixed(3)})`
        ctx.lineWidth = 1.1
        ctx.lineCap = "round"
        ctx.shadowColor = "rgba(80,24,32,0.45)"
        ctx.shadowBlur = 1.6
        ctx.beginPath()
        ctx.moveTo(-w * 0.8, 0)
        ctx.quadraticCurveTo(0, 1.3, w * 0.8, 0)
        ctx.stroke()
        ctx.restore()
        return
      }

      // 扁圆“开口微笑”轮廓：上缘平缓、下缘饱满、两端收在嘴角
      const traceMouth = () => {
        ctx.beginPath()
        ctx.moveTo(-w, -cavityRy * 0.1)
        ctx.quadraticCurveTo(0, -cavityRy * 0.92, w, -cavityRy * 0.1)
        ctx.quadraticCurveTo(w * 0.84, cavityRy * 1.02, 0, cavityRy * 0.98)
        ctx.quadraticCurveTo(-w * 0.84, cavityRy * 1.02, -w, -cavityRy * 0.1)
        ctx.closePath()
      }

      ctx.save()
      ctx.translate(cx, cy)
      // 开口幅度越小整体越淡，避免小开口时出现生硬色块
      ctx.globalAlpha = Math.min(1, 0.4 + openAmt * 0.7)

      // 内腔（裁剪到微笑形，径向暖色纵深）
      ctx.save()
      traceMouth()
      ctx.clip()
      const cavity = ctx.createRadialGradient(
        0, cavityRy * 0.12, cavityRy * 0.2,
        0, cavityRy * 0.16, Math.max(w, cavityRy) * 1.12
      )
      cavity.addColorStop(0, "#5a2127")
      cavity.addColorStop(0.55, "#3f151a")
      cavity.addColorStop(1, "rgba(28,8,11,0.92)")
      ctx.fillStyle = cavity
      ctx.fillRect(-w - 2, -cavityRy - 2, w * 2 + 4, cavityRy * 2 + 4)

      // 上唇内侧投影，压暗口腔顶部
      const topShade = ctx.createLinearGradient(0, -cavityRy, 0, -cavityRy * 0.15)
      topShade.addColorStop(0, "rgba(18,5,8,0.82)")
      topShade.addColorStop(1, "rgba(18,5,8,0)")
      ctx.fillStyle = topShade
      ctx.fillRect(-w, -cavityRy, w * 2, cavityRy * 0.85)

      // 上排牙齿：窄、矮、圆角、低对比，仅宽唇/齿视素且开口足够时微露
      if (curTeeth > 0.18 && cavityRy > 2.6) {
        const tw = w * 1.22
        const th = Math.min(2.9, Math.max(1.2, cavityRy * 0.32)) * (0.78 + curTeeth * 0.22)
        const ty = -cavityRy * 0.8
        const tg = ctx.createLinearGradient(0, ty, 0, ty + th)
        tg.addColorStop(0, "rgba(247,240,235,0.95)")
        tg.addColorStop(1, "rgba(213,191,183,0.9)")
        ctx.fillStyle = tg
        ctx.beginPath()
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(-tw / 2, ty, tw, th, 1.1)
        } else {
          ctx.rect(-tw / 2, ty, tw, th)
        }
        ctx.fill()
        // 极细齿缝（3 条）
        ctx.strokeStyle = "rgba(120,88,82,0.2)"
        ctx.lineWidth = 0.5
        for (let i = -1; i <= 1; i++) {
          const tx = (i * tw) / 4
          ctx.beginPath()
          ctx.moveTo(tx, ty + 0.4)
          ctx.lineTo(tx, ty + th - 0.3)
          ctx.stroke()
        }
      }

      // 舌头：低饱和、小而靠下，仅大开口（开元音）时隐约出现
      if (curTongue > 0.18 && cavityRy > 5.0) {
        const tAlpha = Math.min(0.8, 0.34 + curTongue * 0.4)
        const tongue = ctx.createRadialGradient(
          0, cavityRy * 0.62, cavityRy * 0.08,
          0, cavityRy * 0.66, w * 0.66
        )
        tongue.addColorStop(0, `rgba(196,108,108,${tAlpha.toFixed(2)})`)
        tongue.addColorStop(1, "rgba(150,70,76,0)")
        ctx.fillStyle = tongue
        ctx.beginPath()
        ctx.ellipse(0, cavityRy * 0.64, w * 0.58, cavityRy * 0.4, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // 腔体与原唇衔接的柔和暗边（外羽化），消除硬椭圆贴纸边
      ctx.save()
      traceMouth()
      ctx.strokeStyle = "rgba(84,26,34,0.4)"
      ctx.lineWidth = 1.3
      ctx.lineJoin = "round"
      ctx.shadowColor = "rgba(70,18,26,0.5)"
      ctx.shadowBlur = 3
      ctx.stroke()
      ctx.restore()

      ctx.restore()
    }

    const drawFrame = (now: number) => {
      ctx.clearRect(0, 0, VIEW_W, VIEW_H)

      const useVideo = Boolean(videoSrc) && videoReady && video.videoWidth > 0
      if (useVideo) {
        drawVideo(now)
      } else if (imgReady) {
        drawPhoto(now)
      } else {
        // 加载/错误占位：深色舞台 + 提示
        const bg = ctx.createLinearGradient(0, 0, 0, VIEW_H)
        bg.addColorStop(0, "#202634")
        bg.addColorStop(1, "#12161e")
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, VIEW_W, VIEW_H)
        ctx.fillStyle = "rgba(255,255,255,0.55)"
        ctx.font = "600 15px system-ui, sans-serif"
        ctx.textAlign = "center"
        ctx.fillText(imgError ? "形象图片加载失败" : "形象加载中…", VIEW_W / 2, VIEW_H / 2)
      }

      // 口型状态推进：照片型形象只在真实 TTS 朗读时开口（精准视素/电平），
      // 非朗读时保持素材自带的自然闭口微笑——写实照片上跑程序化“假说话”会很违和。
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
          targetTeeth = SHAPE[viseme].teeth
          targetTongue = SHAPE[viseme].tongue
        } else {
          const measured = speechPlayer.getLevel()
          level = measured
          if (measured > 0.04) {
            viseme = TALK_VISEMES[Math.floor(now / 230) % TALK_VISEMES.length]
            targetOpen = Math.max(0.25, measured)
            targetTeeth = SHAPE[viseme].teeth
            targetTongue = SHAPE[viseme].tongue
          }
        }
      }

      // 定标钩子覆盖（?mouthcal=A:0.85），仅用于实施标定
      const cal = calRef.current
      if (cal) {
        viseme = cal.viseme
        targetOpen = cal.open
        targetTeeth = SHAPE[viseme].teeth
        targetTongue = SHAPE[viseme].tongue
      }
      if (reduceMotion) targetOpen *= 0.7

      const shape = SHAPE[viseme]
      const k = 1 - Math.exp(-16 / 38)
      curOpen += (targetOpen - curOpen) * k
      curRx += (shape.rx * (0.96 + curOpen * 0.1) - curRx) * k
      curRy += (shape.ry + curOpen * Math.max(0, shape.ry - 2.4) - curRy) * k
      curTeeth += (targetTeeth - curTeeth) * k
      curTongue += (targetTongue - curTongue) * k
      visemeRef.current = viseme

      if (imgReady && lipSync && !useVideo) drawMouth()

      canvas.dataset.viseme = viseme
      canvas.dataset.mouthOpen = curOpen.toFixed(2)
      canvas.dataset.lipSync = useVideo ? "video" : lipSync ? "on" : "off"
      canvas.dataset.state = speakingRef.current
        ? "speaking"
        : liveRef.current
          ? "live"
          : "idle"
      canvas.dataset.avatarEngine = useVideo ? "video-2d" : "photo-2d"
    }

    const tick = (now: number) => {
      drawFrame(now)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      video.removeEventListener("loadeddata", markVideoReady)
      video.removeEventListener("canplay", markVideoReady)
      if (videoSrc) {
        video.pause()
        video.removeAttribute("src")
        video.load()
      }
      img.onload = null
      img.onerror = null
    }
    // imageUrl/videoSrc/锚点/lipSync 变化时整体重建（P1 配置级变更，不做热切换动画）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, videoSrc, ax, ay, aScale, aScaleX, aScaleY, lipSync])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="AI 虚拟主播（店铺形象图 + 2D 口型驱动）"
      data-avatar-engine="photo-2d"
      className="h-[26vh] max-h-[260px] min-h-[180px] w-auto max-w-full rounded-2xl shadow-[0_18px_36px_rgba(0,0,0,0.45)]"
    />
  )
}
