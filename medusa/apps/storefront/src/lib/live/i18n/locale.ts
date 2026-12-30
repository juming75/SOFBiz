/**
 * 直播域轻量 i18n —— Locale 定义与解析（同构纯模块，Client/Server 均可引用）。
 *
 * 阶段 1 切片不引入 next-intl/i18next：直播域只有 zh-CN/en-US 两个语种，
 * 用固定字典 + React Context 即可满足观众端 UI/字幕/问答语言跟随。
 * 阶段 2 契约化（CarpaiLiveCueI18n / 术语库）落地后，本模块的解析优先级仍可保留。
 */

/**
 * 直播域已落地 UI 语种（阶段 1 + 2026-12-28 市场口径两轮扩展）：
 * - zh-CN：国内直播间现状；en-US：英语枢纽（新加坡/澳新/英国/卢旺达及东南亚商务通用）
 * - fr-FR：法语枢纽（法国/刚果金/中非西非）；ru-RU：俄语枢纽（俄罗斯/中亚五国通用商务语）
 * - vi-VN/th-TH/km-KH/lo-LA：东南亚四国国语（越南/泰国/柬埔寨/老挝，2026-12-28 第三轮）
 * - de-DE：德语（德国/奥地利/瑞士德语区，2026-12-29 第四轮）
 * - my-MM：缅甸语（缅甸，2026-12-29 第五轮；缅甸文 shaping/无空格分词待母语审核实测）
 * - ar：阿拉伯语（泛阿拉伯/中东市场，2026-12-29 第六轮；RTL 布局，代码按方案 §5 用裸语言码 ar）
 * - sw：斯瓦希里语（东非/坦桑尼亚/肯尼亚，2026-12-29 第七轮，拉丁字母 LTR）
 * - kk/ky/tg/tk/uz：中亚五国语言（2026-12-29 第八轮，按现网主力文字：kk/ky/tg 西里尔，tk/uz 拉丁）
 * - az/mn/hy/fa：第九轮小语种（2026-12-30；az 拉丁、mn 西里尔、hy 自有字母、fa RTL 复用 ar 套件）
 */
export type LiveLocale =
  | "zh-CN"
  | "en-US"
  | "fr-FR"
  | "ru-RU"
  | "vi-VN"
  | "th-TH"
  | "km-KH"
  | "lo-LA"
  | "de-DE"
  | "my-MM"
  | "ar"
  | "sw"
  | "kk"
  | "ky"
  | "tg"
  | "tk"
  | "uz"
  | "az"
  | "mn"
  | "hy"
  | "fa"

export const LIVE_LOCALES: readonly LiveLocale[] = [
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

/**
 * RTL（从右向左书写）直播语种。ar 为泛阿拉伯语裸语言码（方案 §5.1 中东行）；
 * fa 为波斯语（伊朗，2026-12-30 第九轮，复用 ar 的 RTL 套件）。
 * 新增希伯来语等 RTL 语种时在此登记，根节点与 <html> 的 dir 由 Provider/房间视图统一消费。
 */
export const LIVE_RTL_LOCALES: readonly LiveLocale[] = ["ar", "fa"] as const

export function isRtlLiveLocale(locale: LiveLocale): boolean {
  return (LIVE_RTL_LOCALES as readonly string[]).includes(locale)
}

export const DEFAULT_LIVE_LOCALE: LiveLocale = "zh-CN"

/** 手动语言偏好持久化键（值为 LiveLocale；清除该键即回到「自动」） */
export const LIVE_LOCALE_STORAGE_KEY = "live.locale"

/** 语言切换器的三态：自动（跟随 URL/浏览器）或显式语种 */
export type LiveLocaleMode = "auto" | LiveLocale

export function isLiveLocale(value: unknown): value is LiveLocale {
  return typeof value === "string" && (LIVE_LOCALES as readonly string[]).includes(value)
}

/**
 * 把各种宽松输入归一化为受支持的 LiveLocale：
 * en / en-US / en-GB -> en-US；zh / zh-CN / zh-Hans -> zh-CN；
 * vi-VN/vi、th-TH/th、km-KH/km（高棉语）、lo-LA/lo（老挝语）、de-DE/de（含 de-AT/de-CH）、
 * my-MM/my（缅甸语，mm 为常见国家码误用）、ar/ar-SA/ar-AE 等阿拉伯语变体归一化为裸 ar、
 * sw/sw-KE/sw-TZ 归一化为裸 sw；中亚五国 kk/ky/tg/tk/uz（含 kk-KZ/uz-UZ 等区域码）归一化为裸码；
 * az/mn/hy/fa（含 az-AZ/fa-IR 等区域码）归一化为裸码；
 * 无法识别返回 null。
 */
export function parseLiveLocale(raw: unknown): LiveLocale | null {
  if (typeof raw !== "string") return null
  const v = raw.trim().replace(/_/g, "-")
  if (!v) return null
  if (isLiveLocale(v)) return v
  const lower = v.toLowerCase()
  const prefixMap: Record<string, LiveLocale> = {
    zh: "zh-CN",
    en: "en-US",
    fr: "fr-FR",
    ru: "ru-RU",
    vi: "vi-VN",
    th: "th-TH",
    km: "km-KH",
    kh: "km-KH", // 常见误用：国家码 KH 当语言码
    lo: "lo-LA",
    la: "lo-LA", // 常见误用：国家码 LA 当语言码
    de: "de-DE", // 覆盖 de-DE/de-AT/de-CH 等德语区变体
    my: "my-MM",
    mm: "my-MM", // 常见误用：国家码 MM 当语言码
    ar: "ar", // 泛阿拉伯语；ar-SA/ar-EG/ar-AE 等经前缀归一化
    sw: "sw", // 斯瓦希里语；sw-KE/sw-TZ 等经前缀归一化
    kk: "kk", // 哈萨克语（西里尔）；kk-KZ 等经前缀归一化
    ky: "ky", // 吉尔吉斯语（西里尔）；ky-KG 等经前缀归一化
    tg: "tg", // 塔吉克语（西里尔）；tg-TJ 等经前缀归一化
    tk: "tk", // 土库曼语（拉丁）；tk-TM 等经前缀归一化
    uz: "uz", // 乌兹别克语（拉丁）；uz-UZ 等经前缀归一化
    az: "az", // 阿塞拜疆语（拉丁）；az-AZ/az-IR 等经前缀归一化
    mn: "mn", // 蒙古语（西里尔）；mn-MN 等经前缀归一化
    hy: "hy", // 亚美尼亚语（自有字母）；hy-AM/hy 等经前缀归一化
    fa: "fa", // 波斯语（伊朗，RTL）；fa-IR 等经前缀归一化
  }
  const prefix = lower.split("-")[0]
  return (prefix && prefixMap[prefix]) || null
}

/** 读取浏览器 navigator 语言（SSR/不可用时返回 null） */
export function detectNavigatorLocale(): LiveLocale | null {
  if (typeof navigator === "undefined") return null
  const langs = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language]
  for (const lang of langs) {
    const parsed = parseLiveLocale(lang)
    if (parsed) return parsed
  }
  return null
}

/**
 * 观众端 locale 解析优先级（方案 §4.2，策略 A 个体通道）：
 * 1. 手动选择（localStorage["live.locale"]，最高优先级，可复位为自动）
 * 2. URL ?lang=xx-XX（分享链接/投放链接可强制语种）
 * 3. 浏览器语言（navigator.languages）
 * 4. 默认 zh-CN
 *
 * 注意：Medusa region 映射与客户偏好属于阶段 2 服务端能力，当前切片不接入。
 */
export function resolveLiveLocale(options?: {
  urlLang?: string | null
  storedLang?: string | null
  navigatorLanguages?: readonly string[] | null
}): LiveLocale {
  const stored = parseLiveLocale(options?.storedLang)
  if (stored) return stored
  const fromUrl = parseLiveLocale(options?.urlLang)
  if (fromUrl) return fromUrl
  const navLangs = options?.navigatorLanguages
  if (navLangs) {
    for (const lang of navLangs) {
      const parsed = parseLiveLocale(lang)
      if (parsed) return parsed
    }
  } else {
    const nav = detectNavigatorLocale()
    if (nav) return nav
  }
  return DEFAULT_LIVE_LOCALE
}

/** 读取手动偏好（仅浏览器；无记录/解析失败返回 null，即 auto） */
export function readStoredLocale(): LiveLocale | null {
  if (typeof window === "undefined") return null
  try {
    return parseLiveLocale(window.localStorage.getItem(LIVE_LOCALE_STORAGE_KEY))
  } catch {
    return null
  }
}

/** 写入/清除手动偏好；locale 为 null 时清除（回到自动） */
export function writeStoredLocale(locale: LiveLocale | null): void {
  if (typeof window === "undefined") return
  try {
    if (locale) window.localStorage.setItem(LIVE_LOCALE_STORAGE_KEY, locale)
    else window.localStorage.removeItem(LIVE_LOCALE_STORAGE_KEY)
  } catch {
    // 隐私模式等场景持久化失败不影响当次切换
  }
}

/** 切换器上展示的语种短标签（紧凑按钮用）与原生全名（title/无障碍用） */
export const LIVE_LOCALE_SHORT_LABELS: Record<LiveLocale, string> = {
  "zh-CN": "中",
  "en-US": "EN",
  "fr-FR": "FR",
  "ru-RU": "RU",
  "vi-VN": "VI",
  "th-TH": "TH",
  "km-KH": "KH",
  "lo-LA": "LA",
  "de-DE": "DE",
  "my-MM": "MY",
  ar: "AR",
  sw: "SW",
  kk: "KK",
  ky: "KY",
  tg: "TG",
  tk: "TK",
  uz: "UZ",
  az: "AZ",
  mn: "MN",
  hy: "HY",
  fa: "FA",
}

export const LIVE_LOCALE_NATIVE_NAMES: Record<LiveLocale, string> = {
  "zh-CN": "中文",
  "en-US": "English",
  "fr-FR": "Français",
  "ru-RU": "Русский",
  "vi-VN": "Tiếng Việt",
  "th-TH": "ไทย",
  "km-KH": "ខ្មែរ",
  "lo-LA": "ລາວ",
  "de-DE": "Deutsch",
  "my-MM": "မြန်မာ",
  ar: "العربية",
  sw: "Kiswahili",
  kk: "Қазақша",
  ky: "Кыргызча",
  tg: "Тоҷикӣ",
  tk: "Türkmençe",
  uz: "Oʻzbekcha",
  az: "Azərbaycan",
  mn: "Монгол",
  hy: "Հայերեն",
  fa: "فارسی",
}
