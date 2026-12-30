import { NextRequest, NextResponse } from "next/server"
import "server-only"
import { LIVE_TTS_SERVICE_URL } from "@/lib/live/server-config"

/**
 * 直播 TTS 同源代理：浏览器 <audio src="/api/live/tts?text=...&lang=zh-CN"> → 本地 Piper FastAPI。
 * 密钥/内网地址只在服务端；GET 便于原生 Audio 与缓存头工作。
 * 服务不可用时返回 503，由浏览器播放器静默跳过，不影响文字直播。
 *
 * lang 契约（阶段 1 + fr/ru + 东南亚四国 + de + my + ar + sw + 中亚五国 + 第九轮小语种扩展）：白名单
 * zh-CN/en-US/fr-FR/ru-RU/vi-VN/th-TH/km-KH/lo-LA/de-DE/my-MM/ar/sw/kk/ky/tg/tk/uz/az/mn/hy/fa，
 * 按两字母前缀宽松映射；非法值回退 zh-CN。当前上游 Piper 仅部署 zh_CN 音色，
 * 非中文请求即使透传也无法保证音质；storefront 播放器对非中文语种默认改用浏览器
 * SpeechSynthesis 兜底，因此正常情况下外语文本不会请求本路由。
 * 阶段 2 CosyVoice2/TtsProvider 接入后在此按 lang/voice 路由到对应合成服务。
 */
export const dynamic = "force-dynamic"

const MAX_TEXT_LEN = 500
const UPSTREAM_TIMEOUT_MS = 15000
const SUPPORTED_TTS_LANGS = [
  "zh-CN",
  "en-US",
  "fr-FR",
  "ru-RU",
  "vi-VN",
  "th-TH",
  "km-KH",
  "lo-LA",
  "de-DE",
  "my-MM",
  "ar",
  "sw",
  "kk",
  "ky",
  "tg",
  "tk",
  "uz",
  "az",
  "mn",
  "hy",
  "fa",
] as const
type TtsLang = (typeof SUPPORTED_TTS_LANGS)[number]

function normalizeTtsLang(raw: string | null): TtsLang {
  if (!raw) return "zh-CN"
  const v = raw.trim()
  if ((SUPPORTED_TTS_LANGS as readonly string[]).includes(v)) return v as TtsLang
  const prefixMap: Record<string, TtsLang> = {
    zh: "zh-CN",
    en: "en-US",
    fr: "fr-FR",
    ru: "ru-RU",
    vi: "vi-VN",
    th: "th-TH",
    km: "km-KH",
    kh: "km-KH",
    lo: "lo-LA",
    la: "lo-LA",
    de: "de-DE",
    my: "my-MM",
    mm: "my-MM",
    ar: "ar",
    sw: "sw",
    swk: "sw",
    kk: "kk",
    ky: "ky",
    tg: "tg",
    tk: "tk",
    uz: "uz",
    az: "az",
    mn: "mn",
    hy: "hy",
    fa: "fa",
    per: "fa", // 波斯语旧码 ISO-639-3
    fair: "fa",
  }
  const prefix = v.split(/[-_]/)[0]?.toLowerCase()
  return (prefix && prefixMap[prefix]) || "zh-CN"
}

export async function GET(req: NextRequest) {
  const text = (req.nextUrl.searchParams.get("text") ?? "").trim()
  const lang = normalizeTtsLang(req.nextUrl.searchParams.get("lang"))
  if (!text) {
    return NextResponse.json({ code: 40001, message: "缺少 text 参数" }, { status: 400 })
  }
  if (text.length > MAX_TEXT_LEN) {
    return NextResponse.json(
      { code: 40001, message: `text 不能超过 ${MAX_TEXT_LEN} 字` },
      { status: 400 }
    )
  }

  const upstream = `${LIVE_TTS_SERVICE_URL.replace(/\/$/, "")}/tts?${new URLSearchParams({
    text,
    lang,
  }).toString()}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
  try {
    const res = await fetch(upstream, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    })
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => "")
      return NextResponse.json(
        { code: 50301, message: `TTS 上游返回 ${res.status}`, detail: detail.slice(0, 200) },
        { status: 502 }
      )
    }
    const bytes = await res.arrayBuffer()
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "private, max-age=3600",
        "X-TTS-Lang": lang,
        "X-TTS-Cache": res.headers.get("x-tts-cache") ?? "",
        "X-TTS-Synth-Ms": res.headers.get("x-tts-synth-ms") ?? "",
      },
    })
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError"
    return NextResponse.json(
      {
        code: 50301,
        message: aborted ? "TTS 上游超时" : "TTS 服务不可用（请确认本地 Piper 服务已启动）",
      },
      { status: 503 }
    )
  } finally {
    clearTimeout(timer)
  }
}
