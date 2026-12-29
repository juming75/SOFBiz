/**
 * 直播机器人 Agent 层领域类型（仅服务端编排使用）。
 * 稳定的 Provider 契约：Server Action 只依赖 generateRobotReply，
 * 不感知底层是 CarpAI MCP 还是本地确定性应答。
 */
import type { LiveMessage, LiveRobotConfig, LiveSessionState } from "../types"
import type { LiveLocale } from "../i18n/locale"

export type LiveAgentProviderName = "mcp" | "local"

/** 错误分类：与经验沉淀的 401/403/429/5xx/timeout/network 口径一致 */
export type LiveAgentErrorKind =
  | "auth"
  | "forbidden"
  | "rate_limited"
  | "upstream_5xx"
  | "timeout"
  | "network"
  | "bad_request"
  | "protocol"
  | "unknown"

export class LiveAgentError extends Error {
  constructor(
    public readonly kind: LiveAgentErrorKind,
    message: string,
    public readonly status?: number,
    public readonly cause?: unknown
  ) {
    super(message)
    this.name = "LiveAgentError"
  }
}

export interface LiveAgentInput {
  liveSessionId: string
  /** 观众原始提问（已 trim、长度已在 action 层限制） */
  question: string
  /** 本轮聚合状态，提供商品/cue/券等工具上下文（RAG 语料） */
  state: LiveSessionState
  robotConfig?: LiveRobotConfig | null
  /** 触发提问的观众消息（含 guestToken 等，可选） */
  viewerMessage?: LiveMessage | null
  /**
   * 观众端展示语种（阶段 1 由 Server Action 从客户端透传，白名单归一化）。
   * en-US 时 mock/本地编排走英语确定性应答与英语 AI 披露后缀；
   * 阶段 2 真实模式由 OFBiz live_guide_reply(locale) 承接。
   */
  locale?: LiveLocale
}

export interface LiveAgentReply {
  /** 已过审核词过滤、已追加 AI 标识的最终回复文本 */
  text: string
  /** 回复关联商品（用于 ROBOT 消息 productId 与前端商品卡联动） */
  productId?: string | null
  provider: LiveAgentProviderName
  /** Y = 经过机器人生成/合规过滤，落库 filteredFlag */
  filteredFlag: "Y" | "N"
  latencyMs: number
  /** true = MCP 不可用等原因降级到本地应答 */
  degraded?: boolean
  /** 降级/失败原因分类（仅日志与排查，不直接展示给观众） */
  errorKind?: LiveAgentErrorKind
}

export interface LiveAgentProviderResult {
  text: string
  /** 回复关联商品（用于 ROBOT 消息 productId 与前端商品卡联动） */
  productId?: string | null
}

export interface LiveAgentProvider {
  readonly name: LiveAgentProviderName
  reply(input: LiveAgentInput): Promise<LiveAgentProviderResult>
}
