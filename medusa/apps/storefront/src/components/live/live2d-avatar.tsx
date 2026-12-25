"use client"

/**
 * Live2D 模型数字人舞台（T28 二期，Live2D 路线）。
 *
 * 启用方式：`robotConfig.avatarUrl` 指向 `.model3.json`（模型清单地址）。
 * - Cubism Core 运行时默认从 Live2D 官方 CDN 懒加载，可用 NEXT_PUBLIC_LIVE2D_CORE_URL 自托管；
 * - pixi.js / pixi-live2d-display 仅在进入本组件后动态 import，不进入首屏包，也不参与 SSR；
 * - 口型：在 `beforeModelUpdate` 时机用 speech-player 的视素帧写入 Cubism 口型参数
 *   （ParamMouthOpenY / ParamMouthForm，以及模型存在时的 ParamMouthA/I/U/E/O）；
 * - 任意环节失败（核心脚本不可达、模型 404、WebGL 初始化失败）都会回调 onError，
 *   由父组件降级为 SVG 视素数字人，不影响直播间文字/语音闭环。
 */

import { useEffect, useRef, useState } from "react"
import { speechPlayer } from "@/lib/live/speech-player"

const CORE_SCRIPT_ID = "live2d-cubism-core"
/** 默认自托管 Cubism Core（public/live2d/core），不可达时回退 Live2D 官方 CDN */
const LOCAL_CORE_URL = "/live2d/core/live2dcubismcore.min.js"
const DEFAULT_CORE_URL = "https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js"
const CORE_LOAD_TIMEOUT_MS = 8000
const CANVAS_SIZE = 360

const VOWEL_PARAMS: Array<[string, string]> = [
  ["ParamMouthA", "A"],
  ["ParamMouthI", "I"],
  ["ParamMouthU", "U"],
  ["ParamMouthE", "E"],
  ["ParamMouthO", "O"],
]

interface Live2DModelLike {
  internalModel: {
    on: (event: string, handler: () => void) => void
    coreModel: unknown
  }
  width: number
  height: number
  anchor: { set(x: number, y: number): void }
  scale: { set(value: number): void }
  x: number
  y: number
  destroy: () => void
}

interface CubismCoreModel {
  getParameterCount?: () => number
  getParameterIndex?: (id: string) => number
  setParameterValueById?: (id: string, value: number, weight?: number) => void
}

function loadCoreScript(src: string): Promise<void> {
  const load = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(CORE_SCRIPT_ID) as HTMLScriptElement | null
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true })
      existing.addEventListener("error", () => reject(new Error("cubism core script error")), {
        once: true,
      })
      return
    }
    const script = document.createElement("script")
    script.id = CORE_SCRIPT_ID
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error("cubism core script error"))
    document.head.appendChild(script)
  })
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("cubism core load timeout")), CORE_LOAD_TIMEOUT_MS)
  })
  return Promise.race([load, timeout])
}

async function ensureCubismCore(): Promise<void> {
  const w = window as unknown as { Live2DCubismCore?: unknown }
  if (w.Live2DCubismCore) return
  const candidates = [
    process.env.NEXT_PUBLIC_LIVE2D_CORE_URL,
    LOCAL_CORE_URL,
    DEFAULT_CORE_URL,
  ].filter((src, index, list): src is string => Boolean(src) && list.indexOf(src) === index)

  let lastError: unknown = null
  for (const src of candidates) {
    try {
      await loadCoreScript(src)
      if (w.Live2DCubismCore) return
    } catch (error) {
      lastError = error
      document.getElementById(CORE_SCRIPT_ID)?.remove()
    }
  }
  throw lastError instanceof Error ? lastError : new Error("cubism core unavailable")
}

/** 解析模型实际存在的口型参数，避免向不存在的参数写值（Cubism 会静默忽略，但提前判定更省每帧开销） */
function resolveParamIds(core: CubismCoreModel) {
  const exists = (id: string): boolean => {
    try {
      if (typeof core.getParameterIndex !== "function") return true
      const idx = core.getParameterIndex(id)
      if (typeof core.getParameterCount === "function" && idx >= core.getParameterCount()) {
        return false
      }
      return idx >= 0
    } catch {
      return false
    }
  }
  return {
    openId: exists("ParamMouthOpenY") ? "ParamMouthOpenY" : null,
    formId: exists("ParamMouthForm") ? "ParamMouthForm" : null,
    vowelIds: VOWEL_PARAMS.filter(([id]) => exists(id)),
  }
}

interface Live2DAvatarProps {
  modelUrl: string
  speaking: boolean
  live: boolean
  onError?: (reason: string) => void
}

export function Live2DAvatar({ modelUrl, speaking, live, onError }: Live2DAvatarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const speakingRef = useRef(speaking)
  const liveRef = useRef(live)
  const onErrorRef = useRef(onError)
  const [stage, setStage] = useState<"loading" | "ready" | "failed">("loading")
  speakingRef.current = speaking
  liveRef.current = live
  onErrorRef.current = onError

  useEffect(() => {
    let cancelled = false
    let destroyApp: (() => void) | null = null
    let model: Live2DModelLike | null = null

    const fail = (reason: string) => {
      if (cancelled) return
      setStage("failed")
      onErrorRef.current?.(reason)
    }

    async function boot() {
      const canvas = canvasRef.current
      if (!canvas) return
      try {
        await ensureCubismCore()
        if (cancelled) return
        const PIXI = await import("pixi.js")
        const { Live2DModel } = await import("pixi-live2d-display/cubism4")
        if (cancelled) return

        Live2DModel.registerTicker(PIXI.Ticker)
        const app = new PIXI.Application({
          view: canvas,
          width: CANVAS_SIZE,
          height: CANVAS_SIZE,
          backgroundAlpha: 0,
          antialias: true,
          autoDensity: true,
          resolution: Math.min(2, window.devicePixelRatio || 1),
        })
        destroyApp = () => app.destroy(true, { children: true })

        const live2dModel = (await Live2DModel.from(modelUrl, {
          autoInteract: false,
        })) as unknown as Live2DModelLike
        if (cancelled) {
          live2dModel.destroy()
          return
        }
        model = live2dModel
        app.stage.addChild(
          live2dModel as unknown as InstanceType<typeof PIXI.Container>
        )
        const baseW = live2dModel.width || CANVAS_SIZE
        const baseH = live2dModel.height || CANVAS_SIZE
        const scale = Math.min(CANVAS_SIZE / baseW, CANVAS_SIZE / baseH) * 0.92
        live2dModel.scale.set(scale)
        live2dModel.anchor.set(0.5, 0.5)
        live2dModel.x = CANVAS_SIZE / 2
        live2dModel.y = CANVAS_SIZE / 2

        const core = live2dModel.internalModel.coreModel as unknown as CubismCoreModel
        const { openId, formId, vowelIds } = resolveParamIds(core)

        let currentOpen = 0
        let currentForm = 0
        let lastTick = performance.now()

        const applyMouth = () => {
          const now = performance.now()
          const dt = Math.min(80, now - lastTick)
          lastTick = now

          let targetOpen = 0
          let targetForm = 0
          let viseme = "CLOSED"
          const frame = speechPlayer.getLipSyncFrame()
          if (frame) {
            targetOpen = frame.open
            targetForm = frame.form
            viseme = frame.viseme
          } else if (speakingRef.current || liveRef.current) {
            // 音频未就绪（如 TTS 加载中）时给一个轻微的程序化口型，避免主播“僵住”
            const wave = (Math.sin(now / 150) + Math.sin(now / 61) + 2) / 4
            targetOpen = speakingRef.current ? 0.15 + wave * 0.35 : 0.08 + wave * 0.25
            targetForm = Math.sin(now / 320) * 0.25
          }

          const k = 1 - Math.exp(-dt / 45)
          currentOpen += (targetOpen - currentOpen) * k
          currentForm += (targetForm - currentForm) * k

          if (typeof core.setParameterValueById === "function") {
            if (openId) core.setParameterValueById(openId, currentOpen)
            if (formId) core.setParameterValueById(formId, currentForm)
            for (const [paramId, vowel] of vowelIds) {
              core.setParameterValueById(paramId, viseme === vowel ? currentOpen : 0)
            }
          }
        }

        live2dModel.internalModel.on("beforeModelUpdate", applyMouth)
        setStage("ready")
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        console.warn("[live-avatar] Live2D 初始化失败，降级为 SVG 视素数字人:", reason)
        fail(reason)
      }
    }

    void boot()

    return () => {
      cancelled = true
      try {
        model?.destroy()
      } catch {
        // 忽略销毁异常
      }
      try {
        destroyApp?.()
      } catch {
        // 忽略销毁异常
      }
    }
  }, [modelUrl])

  return (
    <div className="relative flex h-[26vh] max-h-[200px] min-h-[150px] items-center justify-center">
      <canvas
        ref={canvasRef}
        aria-label="AI 虚拟主播 Live2D 数字人形象"
        className="h-full w-auto"
        style={{ width: "auto", height: "100%" }}
      />
      {stage === "loading" && (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-white/60">
          数字人形象加载中…
        </span>
      )}
    </div>
  )
}
