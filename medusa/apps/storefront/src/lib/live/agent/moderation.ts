/**
 * 直播机器人回复的合规过滤（广告法极限词 / 平台违禁词）。
 * 词表来源：CarpaiLiveRobotConfig.moderationWords（逗号分隔），
 * 缺省使用与 CarpaiLiveDemoData.xml 演示配置一致的内置词表。
 */

export const DEFAULT_MODERATION_WORDS = [
  "最先进",
  "最好",
  "最优",
  "第一",
  "国家级",
  "顶级",
  "绝无仅有",
  "100%",
]

export function parseModerationWords(raw?: string | null): string[] {
  if (!raw) return DEFAULT_MODERATION_WORDS
  const words = raw
    .split(/[,，、;；\n]/)
    .map((w) => w.trim())
    .filter(Boolean)
  return words.length > 0 ? Array.from(new Set(words)) : DEFAULT_MODERATION_WORDS
}

export interface ModerationResult {
  text: string
  hits: string[]
  filtered: boolean
}

/**
 * 将命中的违禁词整体替换为等长星号，保持口播/字幕长度稳定。
 * 按词长降序替换，避免短词先命中破坏长词。
 */
export function moderateReply(text: string, words: string[] = DEFAULT_MODERATION_WORDS): ModerationResult {
  if (!text) return { text, hits: [], filtered: false }
  const hits: string[] = []
  let out = text
  const sorted = [...words].sort((a, b) => b.length - a.length)
  for (const word of sorted) {
    if (!word) continue
    if (out.includes(word)) {
      hits.push(word)
      out = out.split(word).join("*".repeat([...word].length))
    }
  }
  return { text: out, hits, filtered: hits.length > 0 }
}

/** 简单的提问清洗：去控制字符、折叠空白、限长 */
export function sanitizeQuestion(question: string, maxLength = 500): string {
  return question
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
}

export const DEFAULT_AI_SUFFIX = "（本回复由 AI 虚拟主播生成）"

/**
 * 统一追加 AI 生成标识（合规 AC-9）。仅当文本已包含本次配置的完整标识时才跳过去重，
 * 避免把「CarpAI 虚拟主播小C」这类人设文案误判为已带标识；suffix 传空字符串可关闭。
 * leadingSpace=true 时在正文与标识间补一个空格（英语等拉丁文案需要，中文括号后缀不需要）。
 * 该函数为纯函数，评测脚本直接复用同一实现。
 */
export function appendAiLabel(
  text: string,
  suffix: string = DEFAULT_AI_SUFFIX,
  leadingSpace = false
): string {
  const label = suffix.trim()
  if (!label) return text
  if (text.includes(label)) return text
  return `${text.replace(/\s+$/, "")}${leadingSpace ? " " : ""}${label}`
}
