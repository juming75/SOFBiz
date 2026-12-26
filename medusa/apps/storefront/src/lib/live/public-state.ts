import type { LiveSessionState } from "./types"

/**
 * 观众可见的机器人配置字段白名单。
 * promptTemplate / agentEndpoint / moderationWords / knowledgeScope 等内部配置
 * 不得进入 SSR/RSC 载荷、Server Action 返回值或 SSE state 事件（T30 安全评审 P1-3）。
 */
const PUBLIC_ROBOT_CONFIG_KEYS = [
  "robotConfigId",
  "configName",
  "voiceId",
  "avatarUrl",
  "localeId",
  "aiLabelText",
  "enabled",
] as const

export function toPublicRobotConfig(
  config: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!config) return null
  const out: Record<string, unknown> = {}
  for (const key of PUBLIC_ROBOT_CONFIG_KEYS) {
    if (key in config) out[key] = config[key]
  }
  return out
}

export function toPublicLiveState(state: LiveSessionState): LiveSessionState {
  if (!state.robotConfig) return state
  return {
    ...state,
    robotConfig: toPublicRobotConfig(state.robotConfig as unknown as Record<string, unknown>) as unknown as LiveSessionState["robotConfig"],
  }
}
