/**
 * 精准唇形引擎（T28 二期）：中文文本 → 音素 → 视素（viseme）时间线。
 *
 * 设计：
 * - 用 pinyin-pro 把汉字转成无调拼音，拆声母/韵母，再把复韵母拆成滑音序列
 *   （如 "ai" → A+I、"iao" → I+A+U），得到比「振幅开合」更接近真实发音的口型序列；
 * - 时间轴按字/标点权重把音频总时长分配给各视素（TTS 无字级时间戳时的前端估算），
 *   由 speech-player 用音频 currentTime 采样，实现音画同步；
 * - 纯函数、无 DOM 依赖，可被 SVG 数字人与 Live2D 模型共用；
 * - 每个视素自带包络（快速起音 + 短收尾），边界处自然闭口，避免口型硬切。
 */

import { pinyin } from "pinyin-pro"

export type Viseme = "CLOSED" | "M" | "F" | "A" | "E" | "I" | "O" | "U"

export interface VisemeSegment {
  start: number
  end: number
  viseme: Viseme
  /** 开口缩放：声母/轻读韵尾小于 1 */
  openScale: number
}

export interface VisemeFrame {
  viseme: Viseme
  /** 0–1 张口度（含音素节拍包络，未叠加音频振幅） */
  open: number
  /** -1 圆唇嘟嘴 … +1 展唇 */
  form: number
  /** 段内进度 0–1 */
  progress: number
}

/** 各视素在满开口时的张口度 */
export const VISEME_OPEN: Record<Viseme, number> = {
  CLOSED: 0,
  M: 0,
  F: 0.18,
  A: 0.95,
  E: 0.62,
  I: 0.34,
  O: 0.72,
  U: 0.42,
}

/** 各视素的唇形：-1 圆唇嘟嘴，+1 展唇露齿 */
export const VISEME_FORM: Record<Viseme, number> = {
  CLOSED: 0,
  M: 0,
  F: 0.15,
  A: 0.3,
  E: 0.55,
  I: 0.95,
  O: -0.55,
  U: -1,
}

interface RawSegment {
  viseme: Viseme
  scale: number
  weight: number
}

const INITIALS = [
  "zh",
  "ch",
  "sh",
  "b",
  "p",
  "m",
  "f",
  "d",
  "t",
  "n",
  "l",
  "g",
  "k",
  "h",
  "j",
  "q",
  "x",
  "r",
  "z",
  "c",
  "s",
  "y",
  "w",
]

const INITIAL_VISEME: Record<string, Viseme> = {
  b: "M",
  p: "M",
  m: "M",
  f: "F",
  d: "E",
  t: "E",
  n: "E",
  l: "E",
  g: "O",
  k: "O",
  h: "O",
  j: "I",
  q: "I",
  x: "I",
  zh: "O",
  ch: "O",
  sh: "O",
  r: "O",
  z: "I",
  c: "I",
  s: "I",
  y: "I",
  w: "U",
}

/** 平翘舌/齿音后的舌尖元音 i（zhi/chi/shi/ri/zi/ci/si）不是展唇的 I，而是略开口的 E */
const APICAL_INITIALS = new Set(["zh", "ch", "sh", "r", "z", "c", "s"])

/** 韵母（已去鼻音尾）→ 视素序列，复合韵母拆滑音 */
const FINAL_UNITS: Record<string, Viseme[]> = {
  a: ["A"],
  o: ["O"],
  e: ["E"],
  i: ["I"],
  u: ["U"],
  v: ["U"],
  er: ["E"],
  ai: ["A", "I"],
  ei: ["E", "I"],
  ao: ["A", "U"],
  ou: ["O", "U"],
  ia: ["I", "A"],
  io: ["I", "O"],
  ie: ["I", "E"],
  iao: ["I", "A", "U"],
  iu: ["I", "U"],
  ua: ["U", "A"],
  uo: ["U", "O"],
  ue: ["U", "E"],
  va: ["U", "E"],
  ve: ["U", "E"],
  uai: ["U", "A", "I"],
  ui: ["U", "I"],
}

const DIGIT_PINYIN: Record<string, string> = {
  "0": "ling",
  "1": "yi",
  "2": "er",
  "3": "san",
  "4": "si",
  "5": "wu",
  "6": "liu",
  "7": "qi",
  "8": "ba",
  "9": "jiu",
}

/** 英文字母按字母读音近似映射到视素序列（型号 STL-001 / CTN-001 等） */
const LETTER_UNITS: Record<string, Viseme[]> = {
  a: ["E", "I"],
  b: ["M", "I"],
  c: ["I"],
  d: ["I"],
  e: ["I"],
  f: ["F", "E"],
  g: ["I"],
  h: ["E", "I"],
  i: ["A", "I"],
  j: ["I"],
  k: ["O", "E"],
  l: ["E"],
  m: ["M"],
  n: ["E"],
  o: ["O"],
  p: ["M", "I"],
  q: ["I", "U"],
  r: ["O"],
  s: ["E"],
  t: ["I"],
  u: ["I", "U"],
  v: ["U", "I"],
  w: ["U"],
  x: ["E", "I"],
  y: ["I"],
  z: ["I"],
}

/** 标点/停顿的相对时长权重（单位与一个汉字相同，约等于 1 个音节时值） */
const PAUSE_WEIGHT: Record<string, number> = {
  "，": 0.9,
  "、": 0.6,
  "；": 0.9,
  "：": 0.7,
  ",": 0.9,
  ";": 0.9,
  ":": 0.7,
  "。": 1.3,
  "！": 1.3,
  "？": 1.3,
  "!": 1.3,
  "?": 1.3,
  ".": 1.2,
  "…": 1.2,
  "—": 0.8,
  "-": 0.35,
  "/": 0.4,
}

function splitPinyin(raw: string): { initial: string; final: string } {
  const lower = raw
    .toLowerCase()
    .replace(/ü/g, "v")
    .replace(/[^a-z]/g, "")
  const initial = INITIALS.find((i) => lower.startsWith(i) && lower.length > i.length) ?? ""
  const final = initial ? lower.slice(initial.length) : lower
  return { initial, final }
}

function finalToRaw(final: string, initial: string): RawSegment[] {
  if (!final) return []
  if (APICAL_INITIALS.has(initial) && final === "i") {
    return [{ viseme: "E", scale: 0.55, weight: 1 }]
  }
  let base = final
  if (base.endsWith("ng")) base = base.slice(0, -2)
  else if (base.endsWith("n")) base = base.slice(0, -1)
  const units = FINAL_UNITS[base] ?? FINAL_UNITS[final] ?? ["E"]
  return units.map((viseme, i) => ({
    viseme,
    scale: i === 0 ? 1 : 0.82,
    weight: units.length === 1 ? 1 : units.length === 2 ? (i === 0 ? 1 : 0.85) : i === 0 ? 0.8 : 0.72,
  }))
}

function pinyinToRaw(raw: string, weightScale: number): RawSegment[] {
  const { initial, final } = splitPinyin(raw)
  const segments: RawSegment[] = []
  if (initial) {
    segments.push({
      viseme: INITIAL_VISEME[initial] ?? "E",
      scale: 0.5,
      weight: 0.32,
    })
  }
  segments.push(...finalToRaw(final, initial))
  if (segments.length === 0) segments.push({ viseme: "E", scale: 0.7, weight: 1 })
  return segments.map((s) => ({ ...s, weight: s.weight * weightScale }))
}

function charToRaw(ch: string): RawSegment[] {
  const pause = PAUSE_WEIGHT[ch]
  if (pause !== undefined) return [{ viseme: "CLOSED", scale: 0, weight: pause }]
  if (/\s/.test(ch)) return [{ viseme: "CLOSED", scale: 0, weight: 0.4 }]
  const digit = DIGIT_PINYIN[ch]
  if (digit) return pinyinToRaw(digit, 1.15)
  if (/[a-zA-Z]/.test(ch)) {
    const units = LETTER_UNITS[ch.toLowerCase()] ?? ["E"]
    return units.map((viseme, i) => ({
      viseme,
      scale: i === 0 ? 0.9 : 0.75,
      weight: units.length === 1 ? 0.8 : 0.6,
    }))
  }
  if (/[\u4e00-\u9fff]/.test(ch)) {
    const py = pinyin(ch, { toneType: "none", type: "string" })
    return pinyinToRaw(py, 1)
  }
  return [{ viseme: "CLOSED", scale: 0, weight: 0.4 }]
}

export function textToRawSegments(text: string): Array<{ viseme: Viseme; scale: number; weight: number }> {
  const raw: RawSegment[] = []
  for (const ch of text) raw.push(...charToRaw(ch))
  return raw
}

/**
 * 构建视素时间线：把音频时长按音节/停顿权重分配给各视素。
 * 头尾各留一小段静音余量，避免 TTS 首尾静音导致口型提前/滞后。
 */
export function buildVisemeTimeline(text: string, durationSec: number): VisemeSegment[] {
  const clean = text.trim()
  if (!clean || !Number.isFinite(durationSec) || durationSec <= 0) return []
  const raw = textToRawSegments(clean)
  if (raw.length === 0) return []
  const lead = Math.min(0.05, durationSec * 0.03)
  const trail = Math.min(0.14, durationSec * 0.05)
  const usable = Math.max(0.05, durationSec - lead - trail)
  const totalWeight = raw.reduce((sum, r) => sum + r.weight, 0) || 1
  let cursor = lead
  return raw.map((r) => {
    const start = cursor
    cursor += (usable * r.weight) / totalWeight
    return { start, end: cursor, viseme: r.viseme, openScale: r.scale }
  })
}

/** 在时间线上采样口型帧（timeSec 取音频 currentTime） */
export function sampleViseme(timeline: VisemeSegment[], timeSec: number): VisemeFrame {
  if (timeline.length === 0) return { viseme: "CLOSED", open: 0, form: 0, progress: 0 }
  const first = timeline[0]
  if (timeSec <= first.start) {
    return { viseme: first.viseme, open: 0, form: VISEME_FORM[first.viseme], progress: 0 }
  }
  const last = timeline[timeline.length - 1]
  if (timeSec >= last.end) return { viseme: "CLOSED", open: 0, form: 0, progress: 1 }

  let lo = 0
  let hi = timeline.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (timeline[mid].start <= timeSec) lo = mid
    else hi = mid - 1
  }
  const seg = timeline[lo]
  const dur = Math.max(1e-4, seg.end - seg.start)
  const progress = Math.min(1, Math.max(0, (timeSec - seg.start) / dur))
  // 起音/收尾使用绝对时间常数（约 22ms / 30ms），音节越短包络占比越高，形成自然闭口
  const attack = Math.min(0.45, 0.022 / dur)
  const release = Math.min(0.45, 0.03 / dur)
  const envelope = Math.min(1, progress / attack) * Math.min(1, (1 - progress) / release)
  return {
    viseme: seg.viseme,
    open: VISEME_OPEN[seg.viseme] * seg.openScale * envelope,
    form: VISEME_FORM[seg.viseme],
    progress,
  }
}
