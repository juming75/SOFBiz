/**
 * CarpAI MCP 直播应答 Provider —— 最小 MCP Streamable HTTP 客户端（无额外依赖）。
 *
 * 协议参考 Model Context Protocol 2025-03-26 Streamable HTTP transport：
 * 1) POST initialize，缓存 `mcp-session-id` 响应头；
 * 2) POST notifications/initialized；
 * 3) POST tools/call 调用直播导购应答工具（工具名由 CARPAI_MCP_TOOL 配置，
 *    默认 live_guide_reply），从 result.content[].text 取回复。
 *
 * 设计约束（经验 1685407）：
 * - Endpoint / API Key 仅来自服务端环境变量，本模块带 server-only，禁止客户端引用；
 * - 所有失败归类为 LiveAgentErrorKind（auth/forbidden/rate_limited/5xx/timeout/...），
 *   由编排层记录结构化日志并降级到 LocalRagAgentProvider，不把异常抛到直播间 UI。
 */
import "server-only"

import {
  CARPAI_MCP_API_KEY,
  CARPAI_MCP_ENDPOINT,
  CARPAI_MCP_TOOL,
  LIVE_AGENT_TIMEOUT_MS,
} from "../server-config"
import { LiveAgentError, type LiveAgentInput, type LiveAgentProvider } from "./types"

const PROTOCOL_VERSION = "2025-03-26"

type JsonRpcResponse = {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

function classifyHttpStatus(status: number): LiveAgentError["kind"] {
  if (status === 401) return "auth"
  if (status === 403) return "forbidden"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "upstream_5xx"
  if (status === 408 || status === 504) return "timeout"
  if (status >= 400) return "bad_request"
  return "unknown"
}

/** 从 application/json 或 text/event-stream 响应中解析出与 id 匹配的 JSON-RPC 消息 */
async function parseRpcResponse(res: Response, requestId: number): Promise<JsonRpcResponse> {
  const contentType = res.headers.get("content-type") ?? ""
  const raw = await res.text()

  if (contentType.includes("text/event-stream")) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
    let matched: JsonRpcResponse | null = null
    for (const chunk of dataLines) {
      try {
        const parsed = JSON.parse(chunk) as JsonRpcResponse
        if (parsed.id === requestId) {
          matched = parsed
          break
        }
        if (!matched) matched = parsed
      } catch {
        // 忽略心跳/注释行
      }
    }
    if (matched) return matched
    throw new LiveAgentError("protocol", "MCP SSE 响应中没有可解析的 JSON-RPC data 帧")
  }

  try {
    return JSON.parse(raw) as JsonRpcResponse
  } catch {
    throw new LiveAgentError("protocol", `MCP 返回非 JSON 响应（HTTP ${res.status}）：${raw.slice(0, 200)}`)
  }
}

export class McpLiveAgentProvider implements LiveAgentProvider {
  readonly name = "mcp" as const
  private sessionId: string | null = null
  private initPromise: Promise<void> | null = null
  private nextId = 1

  constructor(
    private readonly endpoint: string = CARPAI_MCP_ENDPOINT,
    private readonly apiKey: string = CARPAI_MCP_API_KEY,
    private readonly toolName: string = CARPAI_MCP_TOOL,
    private readonly timeoutMs: number = LIVE_AGENT_TIMEOUT_MS
  ) {}

  private async postRpc(method: string, params: Record<string, unknown>, withSession: boolean): Promise<unknown> {
    const id = this.nextId++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)

    const headers = new Headers({
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    })
    if (this.apiKey) headers.set("Authorization", `Bearer ${this.apiKey}`)
    if (withSession && this.sessionId) headers.set("mcp-session-id", this.sessionId)

    let res: Response
    try {
      res = await fetch(this.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: controller.signal,
        cache: "no-store",
      })
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new LiveAgentError("timeout", `MCP 请求超时（${this.timeoutMs}ms）：${method}`, undefined, e)
      }
      throw new LiveAgentError("network", `MCP 网络错误：${e instanceof Error ? e.message : String(e)}`, undefined, e)
    } finally {
      clearTimeout(timer)
    }

    if (!res.ok) {
      const kind = classifyHttpStatus(res.status)
      const detail = (await res.text().catch(() => "")).slice(0, 300)
      throw new LiveAgentError(kind, `MCP ${method} HTTP ${res.status}：${detail}`, res.status)
    }

    const sid = res.headers.get("mcp-session-id")
    if (sid) this.sessionId = sid

    // notifications 等无 id 调用：202/204 无 body 属正常
    if (res.status === 202 || res.status === 204) return null

    const rpc = await parseRpcResponse(res, id)
    if (rpc.error) {
      throw new LiveAgentError(
        "upstream_5xx",
        `MCP JSON-RPC 错误 ${rpc.error.code ?? ""}：${rpc.error.message ?? "unknown"}`,
        res.status,
        rpc.error
      )
    }
    return rpc.result
  }

  /** 懒初始化 MCP 会话；端点若是裸 JSON-RPC 服务（无 initialize）则允许跳过 */
  private async ensureInitialized(): Promise<void> {
    if (this.sessionId) return
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      try {
        await this.postRpc(
          "initialize",
          {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "sofbiz-storefront-live-agent", version: "0.1.0" },
          },
          false
        )
        // initialized 通知（服务端通常返回 202）
        await this.postRpc("notifications/initialized", {}, true).catch(() => null)
      } catch (e) {
        // 404/405/协议不支持：视为无握手的轻量 JSON-RPC 端点，后续直接 tools/call
        if (e instanceof LiveAgentError && (e.status === 404 || e.status === 405 || e.kind === "protocol")) {
          return
        }
        throw e
      }
    })()

    try {
      await this.initPromise
    } finally {
      this.initPromise = null
    }
  }

  async reply(input: LiveAgentInput): Promise<{ text: string; productId?: string | null }> {
    if (!this.endpoint) {
      throw new LiveAgentError("bad_request", "未配置 CARPAI_MCP_ENDPOINT")
    }
    await this.ensureInitialized()

    // 只把应答所需的本场上下文交给 MCP，避免越权拉取其他场次数据
    const context = {
      liveSessionId: input.liveSessionId,
      question: input.question,
      locale: input.robotConfig?.localeId ?? "zh-CN",
      robot: input.robotConfig
        ? {
            robotConfigId: input.robotConfig.robotConfigId,
            agentId: input.robotConfig.agentId ?? null,
            modelName: input.robotConfig.modelName ?? null,
            promptTemplate: input.robotConfig.promptTemplate ?? null,
            knowledgeScope: input.robotConfig.knowledgeScope ?? null,
          }
        : null,
      products: input.state.products.map((p) => ({
        productId: p.productId,
        displaySeq: p.displaySeq ?? null,
        livePrice: p.livePrice ?? null,
        currencyUomId: p.currencyUomId ?? "CNY",
        stockQuota: p.stockQuota ?? null,
        stockSold: p.stockSold ?? null,
        lpStatusId: p.lpStatusId ?? null,
      })),
      cues: input.state.cues.map((c) => ({
        cueSeq: c.cueSeq,
        cueType: c.cueType,
        productId: c.productId ?? null,
        cueText: c.cueText ?? null,
        actionPayload: c.actionPayload ?? null,
      })),
    }

    const result = (await this.postRpc(
      "tools/call",
      {
        name: this.toolName,
        arguments: {
          sessionId: input.liveSessionId,
          question: input.question,
          context,
        },
      },
      true
    )) as { content?: Array<{ type?: string; text?: string }>; text?: string; productId?: string } | null

    if (!result) {
      throw new LiveAgentError("protocol", `MCP 工具 ${this.toolName} 返回空结果`)
    }
    const text =
      result.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text ??
      (typeof result.text === "string" ? result.text : "")
    if (!text.trim()) {
      throw new LiveAgentError("protocol", `MCP 工具 ${this.toolName} 未返回文本内容`)
    }
    return { text: text.trim(), productId: result.productId ?? null }
  }
}
