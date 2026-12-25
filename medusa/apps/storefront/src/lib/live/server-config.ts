import "server-only"

/**
 * LIVE 频道服务端专属配置（密钥/内部地址）。
 * 该模块带 `server-only` 边界，任何 "use client" 组件都不得 import；
 * 浏览器端只允许从 ./config 读取 NEXT_PUBLIC_* 与公开开关。
 */

/** OFBiz carpai REST 基址；本地 OFBiz HTTP 端口为 8089（见 docs/deployment/local-config.md） */
export const OFBIZ_REST_BASE =
  process.env.OFBIZ_REST_BASE ??
  process.env.NEXT_PUBLIC_OFBIZ_REST_BASE ??
  "http://localhost:8089/rest/carpai"

/** 服务账号/Bearer Token（仅服务端）；生产应改用 SSO 换发的短期 token */
export const OFBIZ_SERVICE_TOKEN = process.env.OFBIZ_SERVICE_TOKEN ?? ""

/**
 * CarpAI MCP / Agent 端点（仅服务端），例如 http://localhost:8090/mcp。
 * 留空时直播机器人使用内置 local-rag-provider 确定性应答。
 */
export const CARPAI_MCP_ENDPOINT = process.env.CARPAI_MCP_ENDPOINT ?? ""

/** MCP 鉴权 Key（仅服务端，禁止加 NEXT_PUBLIC_ 前缀） */
export const CARPAI_MCP_API_KEY = process.env.CARPAI_MCP_API_KEY ?? ""

/** 调用的 MCP 工具名（CarpAI MCP 直播导购应答工具） */
export const CARPAI_MCP_TOOL = process.env.CARPAI_MCP_TOOL ?? "live_guide_reply"

/**
 * 机器人供应策略：
 * - auto（默认）：配置了 CARPAI_MCP_ENDPOINT 就走 MCP，失败按错误分类记录后降级本地应答；
 * - mcp：强制走 MCP（失败仍由编排层兜底，避免直播间无响应）；
 * - local：始终使用内置确定性 RAG 应答（离线演示/测试）。
 */
export const LIVE_AGENT_PROVIDER = (process.env.LIVE_AGENT_PROVIDER ?? "auto").toLowerCase()

/** 机器人回复统一追加的 AI 生成标识（合规 AC-9）；置空字符串可关闭 */
export const LIVE_ROBOT_AI_SUFFIX =
  process.env.LIVE_ROBOT_AI_SUFFIX ?? "（本回复由 AI 虚拟主播生成）"

/** MCP 调用超时（毫秒），超时归类为 timeout 并降级 */
export const LIVE_AGENT_TIMEOUT_MS = Number(process.env.LIVE_AGENT_TIMEOUT_MS ?? 8000)

/**
 * 本地/服务端 TTS 服务基址（Piper FastAPI PoC，见 docs/research/poc/tts-local）。
 * 仅服务端 Route Handler 读取；浏览器一律走同源 /api/live/tts 代理，不直接访问该地址。
 */
export const LIVE_TTS_SERVICE_URL =
  process.env.LIVE_TTS_SERVICE_URL ?? "http://127.0.0.1:8132"
