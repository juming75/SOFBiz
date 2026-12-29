import "server-only"

/**
 * 直播机器人统一编排入口（Server Action / Route Handler 只允许调用本模块）。
 *
 * 流程：选择 Provider（MCP / 本地 RAG）→ 生成回答 → 合规词过滤 →
 * 追加 AI 生成标识 → 返回可直接落库 CarpaiLiveMessage(roleTypeId=ROBOT) 的结果。
 *
 * 韧性：MCP 任何一类失败（401/403/429/5xx/timeout/network/protocol）都记录
 * 结构化日志并降级到本地确定性应答，保证直播间问答闭环不中断；降级会在
 * 返回值中以 degraded/errorKind 标注，供 action 与后续监控统计。
 */
import {
  CARPAI_MCP_ENDPOINT,
  LIVE_AGENT_PROVIDER,
  LIVE_ROBOT_AI_SUFFIX,
} from "../server-config"
import { LocalRagAgentProvider } from "./local-rag-provider"
import { localEnglishReply } from "./local-en-provider"
import { McpLiveAgentProvider } from "./mcp-provider"
import { moderateReply, parseModerationWords, sanitizeQuestion, appendAiLabel } from "./moderation"
import type { LiveAgentInput, LiveAgentReply, LiveAgentProvider } from "./types"

/** 英语 AI 生成内容披露后缀（方案 §9.1：使用目标语言自然模板，不机械翻译中文括号后缀） */
const EN_AI_SUFFIX = "(AI-generated reply)"

const localProvider = new LocalRagAgentProvider()
let mcpProvider: McpLiveAgentProvider | null = null

function selectProvider(): { provider: LiveAgentProvider; preferMcp: boolean } {
  const mcpEnabled = LIVE_AGENT_PROVIDER !== "local" && Boolean(CARPAI_MCP_ENDPOINT)
  if (LIVE_AGENT_PROVIDER === "mcp" || mcpEnabled) {
    if (!mcpProvider) mcpProvider = new McpLiveAgentProvider()
    return { provider: mcpProvider, preferMcp: true }
  }
  return { provider: localProvider, preferMcp: false }
}

/**
 * 生成一条机器人回复。永不向调用方抛错（最终兜底为静态话术），
 * 但会保留 provider/耗时/降级标记。
 */
export async function generateRobotReply(rawInput: LiveAgentInput): Promise<LiveAgentReply> {
  const started = Date.now()
  const question = sanitizeQuestion(rawInput.question)
  const input: LiveAgentInput = { ...rawInput, question }
  const words = parseModerationWords(input.robotConfig?.moderationWords)
  const { provider, preferMcp } = selectProvider()
  // 非中文语种（en/fr/ru，及未来扩展）在 mock/本地编排下统一走确定性英文应答兜底：
  // UI 与 CUE 字幕已本地化，但自由问答的各语种规则包/翻译管线属阶段 2。
  // 真实 MCP 多语由 OFBiz live_guide_reply(locale) 契约承接（方案 §6.2/§14）。
  const nonChinese = input.locale !== "zh-CN"

  let text = ""
  let productId: string | null | undefined = null
  let usedProvider: LiveAgentReply["provider"] = "local"
  let degraded = false
  let errorKind: LiveAgentReply["errorKind"]

  if (nonChinese) {
    const r = localEnglishReply(input)
    text = r.text
    productId = r.productId
  } else if (preferMcp && provider.name === "mcp") {
    try {
      const r = await provider.reply(input)
      text = r.text
      productId = r.productId
      usedProvider = "mcp"
    } catch (e) {
      degraded = true
      const kind =
        e && typeof e === "object" && "kind" in e
          ? ((e as { kind: LiveAgentReply["errorKind"] }).kind ?? "unknown")
          : "unknown"
      errorKind = kind
      // 结构化日志（不含 API Key / 敏感头）
      console.warn(
        `[live-agent] MCP provider failed, fallback to local RAG | session=${input.liveSessionId} kind=${kind} latencyMs=${Date.now() - started}`,
        e instanceof Error ? e.message : String(e)
      )
      const fallback = await localProvider.reply(input)
      text = fallback.text
      productId = fallback.productId
    }
  } else {
    const r = await localProvider.reply(input)
    text = r.text
    productId = r.productId
  }

  if (!text.trim()) {
    text = nonChinese
      ? "Thanks for your question. Xiao C is still preparing an answer — please try again in a moment or contact live customer service."
      : "收到您的问题，小C暂时没有组织好回答，请稍后再试，或直接咨询在线客服。"
    degraded = true
  }

  const moderated = moderateReply(text, words)
  if (moderated.filtered) {
    console.warn(
      `[live-agent] moderation hit | session=${input.liveSessionId} words=${moderated.hits.join(",")}`
    )
  }
  // 合规 AC-9：无论语种都必须追加 AI 生成标识；非中文走英文兜底回复，配自然英文模板并补空格
  const finalText = appendAiLabel(
    moderated.text,
    nonChinese ? EN_AI_SUFFIX : LIVE_ROBOT_AI_SUFFIX,
    nonChinese
  )

  return {
    text: finalText,
    productId: productId ?? null,
    provider: usedProvider,
    filteredFlag: "Y",
    latencyMs: Date.now() - started,
    degraded,
    errorKind,
  }
}
