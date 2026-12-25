/**
 * 直播语音播报单例（浏览器侧）：
 * - 长回复按中文意群标点分句，第一意群（通常 8–24 字）优先请求出声（实测首音 P50≈0.6s）；
 * - 同组子句在入队时并行预取 blob，第一句播放期间其余子句已在下载，句间接近无间隙；
 * - 队列顺序播放机器人弹幕 / 讲解 cue 的 TTS 音频（经同源 /api/live/tts 代理到本地 Piper）；
 * - 开关持久化 localStorage，默认关闭（规避自动播放限制与打扰）；
 * - useSyncExternalStore 的 snapshot 保持稳定引用（仅状态变化时换对象，避免 React #185）；
 * - 所有播放失败只告警不抛错，不影响直播间文字闭环；
 * - 额外暴露当前音频振幅（getLevel）、当前朗读子句文本与视素口型帧（getLipSyncFrame），
 *   供 2D 数字人精准唇形与字幕同步；全部通过 rAF 主动拉取而非 React 状态推送，避免 60fps 重渲染。
 */

import {
  buildVisemeTimeline,
  sampleViseme,
  type VisemeFrame,
  type VisemeSegment,
} from "./viseme"

const STORAGE_KEY = "sofbiz_live_speech_enabled"
const AI_SUFFIX_RE = /[（(]\s*本回复由\s*AI\s*虚拟主播生成\s*[)）]\s*$/
const MAX_FIRST_CLAUSE_CHARS = 28

type Listener = () => void

export interface LiveSpeechSnapshot {
  enabled: boolean
  speakingKey: string | null
  /** 当前正在朗读的子句文本（无播放时为 null），用于字幕高亮 */
  speakingText: string | null
}

/** 服务端渲染/hydration 用的中性快照（与首屏 HTML 一致，稳定引用） */
const SERVER_SNAPSHOT: LiveSpeechSnapshot = { enabled: false, speakingKey: null, speakingText: null }

interface QueueItem {
  /** 组 key（同一机器人消息/cue 的所有子句共享），如 robot:LIVE-MSG-9002 */
  groupKey: string
  /** 子句唯一 key，如 robot:LIVE-MSG-9002#0 */
  key: string
  text: string
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof Audio !== "undefined"
}

function readEnabled(): boolean {
  if (!isBrowser()) return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

/**
 * 与 docs/research/poc/tts-local/bench_stream.py split_clauses 同口径的轻量 TS 版：
 * 按中文意群标点切分，合并过短开头，首片段过长时在前 28 字内最后一个停顿处再切。
 */
export function splitSpeechClauses(raw: string): string[] {
  const text = raw.trim()
  if (!text) return []
  const matches = text.match(/[^，、；：,;:。！？!?]+[，、；：,;:。！？!?]?/g) ?? [text]
  const parts = matches.map((s) => s.trim()).filter(Boolean)

  const merged: string[] = []
  let buf = ""
  for (const p of parts) {
    buf = buf ? buf + p : p
    if (buf.length >= 8 || /[。！？!?]$/.test(buf)) {
      merged.push(buf)
      buf = ""
    }
  }
  if (buf) {
    if (merged.length > 0 && merged[merged.length - 1].length + buf.length <= MAX_FIRST_CLAUSE_CHARS) {
      merged[merged.length - 1] += buf
    } else {
      merged.push(buf)
    }
  }

  if (merged.length > 0 && merged[0].length > MAX_FIRST_CLAUSE_CHARS) {
    const head = merged[0]
    const window = head.slice(0, MAX_FIRST_CLAUSE_CHARS)
    const cut = Math.max(window.lastIndexOf("，"), window.lastIndexOf("、"), window.lastIndexOf("；"))
    if (cut >= 8) {
      merged.splice(0, 1, head.slice(0, cut + 1).trim(), head.slice(cut + 1).trim())
    }
  }
  return merged.filter(Boolean)
}

class LiveSpeechPlayer {
  private enabled = false
  private queue: QueueItem[] = []
  private current: HTMLAudioElement | null = null
  private currentKey: string | null = null
  private currentText: string | null = null
  private listeners = new Set<Listener>()
  private snapshot: LiveSpeechSnapshot = {
    enabled: false,
    speakingKey: null,
    speakingText: null,
  }
  /** 已自动播报过的组 key，避免轮询重渲染重复朗读 */
  private spokenGroups = new Set<string>()
  /** 子句文本 -> blob URL 的进行中/已完成解析缓存（重播零请求） */
  private urlCache = new Map<string, Promise<string>>()
  /** 口型驱动用的音频分析链（浏览器不支持时保持 null，数字人退化为程序化口型） */
  private audioCtx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private timeData: Uint8Array<ArrayBuffer> | null = null
  /** 当前子句的视素时间线缓存（按文本 + 音频时长失效） */
  private visemeText: string | null = null
  private visemeDuration = 0
  private visemeTimeline: VisemeSegment[] = []

  constructor() {
    this.enabled = readEnabled()
    this.snapshot = { enabled: this.enabled, speakingKey: null, speakingText: null }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): LiveSpeechSnapshot => this.snapshot

  /**
   * hydration 期间必须返回与 SSR 一致的中性快照：
   * 直接用 getSnapshot 会把 localStorage 里的开关状态带进服务端渲染结果的比对，
   * 已开启过语音的浏览器访问即触发 React #418。
   */
  getServerSnapshot = (): LiveSpeechSnapshot => SERVER_SNAPSHOT

  private emit() {
    this.snapshot = {
      enabled: this.enabled,
      speakingKey: this.currentKey,
      speakingText: this.currentText,
    }
    this.listeners.forEach((l) => l())
  }

  /** 当前音频归一化振幅（0–1）：仅在真正出声时非 0，供数字人口型使用。 */
  getLevel(): number {
    const analyser = this.analyser
    const audio = this.current
    if (!analyser || !audio || audio.paused || audio.ended) return 0
    if (!this.timeData || this.timeData.length !== analyser.fftSize) {
      this.timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize))
    }
    analyser.getByteTimeDomainData(this.timeData)
    let sum = 0
    const step = 4
    for (let i = 0; i < this.timeData.length; i += step) {
      const v = (this.timeData[i] - 128) / 128
      sum += v * v
    }
    const rms = Math.sqrt(sum / (this.timeData.length / step))
    return Math.min(1, rms * 3.4)
  }

  /**
   * 当前朗读子句的精准口型帧：按音频 currentTime 在视素时间线上采样，
   * 并叠加真实音频振幅作为微开口修正。未出声或音频元数据未就绪时返回 null，
   * 由数字人退化到程序化口型。
   */
  getLipSyncFrame(): (VisemeFrame & { level: number; progress: number }) | null {
    const audio = this.current
    const text = this.currentText
    if (!audio || !text || audio.paused || audio.ended) return null
    const duration = audio.duration
    if (!Number.isFinite(duration) || duration <= 0) return null
    if (this.visemeText !== text || this.visemeDuration !== duration) {
      this.visemeText = text
      this.visemeDuration = duration
      this.visemeTimeline = buildVisemeTimeline(text, duration)
    }
    const frame = sampleViseme(this.visemeTimeline, audio.currentTime)
    const level = this.getLevel()
    // 真实振幅轻微放大/收敛张口度（0.85–1.15），保留音素口型主导
    return { ...frame, open: Math.min(1, frame.open * (0.85 + level * 0.3)), level }
  }

  /**
   * 把音频元素接入分析链。每个子句都是新的 Audio 元素，因此 source 只创建一次；
   * 分析链只做观测，仍直连 destination 保证可听；任何失败都静默降级。
   */
  private attachAnalyser(audio: HTMLAudioElement) {
    if (this.analyser) {
      try {
        const ctx = this.audioCtx
        if (!ctx) return
        const source = ctx.createMediaElementSource(audio)
        source.connect(this.analyser)
        return
      } catch {
        return
      }
    }
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      const ctx = new Ctor()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      const source = ctx.createMediaElementSource(audio)
      source.connect(analyser)
      analyser.connect(ctx.destination)
      this.audioCtx = ctx
      this.analyser = analyser
      void ctx.resume().catch(() => undefined)
    } catch {
      this.audioCtx = null
      this.analyser = null
    }
  }

  isEnabled(): boolean {
    return this.enabled
  }

  private normalize(text: string): string {
    return text.replace(AI_SUFFIX_RE, "").trim()
  }

  setEnabled(on: boolean) {
    this.enabled = on
    if (isBrowser()) {
      try {
        window.localStorage.setItem(STORAGE_KEY, on ? "1" : "0")
      } catch {
        // 隐私模式忽略持久化失败
      }
    }
    if (!on) this.stop()
    this.emit()
  }

  toggle(): boolean {
    const next = !this.enabled
    this.setEnabled(next)
    return next
  }

  private resolveUrl(text: string): Promise<string> {
    const cached = this.urlCache.get(text)
    if (cached) return cached
    const promise = fetch(`/api/live/tts?text=${encodeURIComponent(text)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`tts ${res.status}`)
        const blob = await res.blob()
        return URL.createObjectURL(blob)
      })
      .catch((e) => {
        this.urlCache.delete(text)
        throw e
      })
    this.urlCache.set(text, promise)
    return promise
  }

  /**
   * 播报一段文本（内部按意群分句、子句预取、顺序播放）。
   * @param force 手动点击重播时忽略开关，并抢占同组/当前队列
   */
  speak(rawText: string, groupKey?: string, opts?: { force?: boolean }) {
    if (!isBrowser()) return
    const text = this.normalize(rawText)
    if (!text) return
    const group = groupKey ?? `text:${text.slice(0, 32)}`

    if (!opts?.force) {
      if (!this.enabled) return
      if (this.spokenGroups.has(group)) return
    }
    this.spokenGroups.add(group)

    if (opts?.force) {
      // 重播/点击「听讲解」：抢占任意组的当前播放并清空排队，用户点击后立即响应
      this.queue = []
      if (this.current) {
        const el = this.current
        el.onended = null
        el.onerror = null
        el.pause()
        this.current = null
        this.currentKey = null
        this.currentText = null
      }
    } else if (this.queue.some((q) => q.groupKey === group) || this.currentKey?.startsWith(`${group}#`)) {
      return
    }

    const clauses = splitSpeechClauses(text)
    clauses.forEach((clause, i) => {
      const key = `${group}#${i}`
      if (this.queue.some((q) => q.key === key) || this.currentKey === key) return
      this.queue.push({ groupKey: group, key, text: clause })
      // 入队即预取：第一子句尽快出声，其余在首句播放期间并行下载
      void this.resolveUrl(clause).catch((e) =>
        console.warn("[live-speech] prefetch failed", e instanceof Error ? e.message : e)
      )
    })
    void this.pump()
  }

  stop() {
    this.queue = []
    if (this.current) {
      this.current.onended = null
      this.current.onerror = null
      this.current.pause()
      this.current.src = ""
      this.current = null
    }
    this.currentKey = null
    this.currentText = null
    this.emit()
  }

  private async pump() {
    if (this.current || this.queue.length === 0) return
    const item = this.queue.shift()
    if (!item) return

    const audio = new Audio()
    this.current = audio
    this.currentKey = item.key
    this.currentText = item.text
    this.attachAnalyser(audio)
    this.emit()

    const done = () => {
      if (this.current === audio) {
        this.current = null
        this.currentKey = null
        this.currentText = null
        this.emit()
      }
      void this.pump()
    }
    audio.onended = done
    audio.onerror = () => {
      console.warn(`[live-speech] audio playback failed: ${item.key}`)
      done()
    }

    try {
      const url = await this.resolveUrl(item.text)
      // 等待期间可能已被 stop/重播抢占
      if (this.current !== audio) return
      audio.src = url
      await audio.play()
    } catch (e) {
      console.warn("[live-speech] play() rejected", e instanceof Error ? e.message : e)
      done()
    }
  }
}

export const speechPlayer = new LiveSpeechPlayer()
