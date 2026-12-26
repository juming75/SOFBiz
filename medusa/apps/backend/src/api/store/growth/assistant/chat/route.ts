import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import { bodyObject, clientIp, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { assistantRateLimiter } from "../../../../../lib/growth/rate-limit"
import {
  validateAssistantContext,
  validateAssistantMessage,
  validateVisitorId,
  maskSensitiveText,
} from "../../../../../lib/growth/validation"
import {
  ASSISTANT_AI_LABEL,
  createGrowthAssistantProvider,
  type AssistantProduct,
} from "../../../../../lib/growth/assistant"
import type { GrowthServiceLike } from "../../../../../lib/growth/types"

interface ProductQueryResult {
  data?: Array<{
    id: string
    title?: string
    handle?: string | null
    description?: string | null
  }>
}

async function loadProducts(req: MedusaRequest): Promise<AssistantProduct[]> {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as unknown as {
      graph: (input: Record<string, unknown>) => Promise<ProductQueryResult>
    }
    const result = await query.graph({
      entity: "product",
      fields: ["id", "title", "handle", "description"],
      filters: { status: "published" },
      pagination: { take: 50 },
    })
    return (result.data ?? []).map((item) => ({
      id: item.id,
      title: item.title ?? item.handle ?? item.id,
      handle: item.handle ?? null,
      description: item.description ?? null,
    }))
  } catch {
    return []
  }
}

/** POST /store/growth/assistant/chat — AI 导购/客服助手（本期 provider 固定 local，不伪造 mcp） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = bodyObject(req)
  const visitorId = validateVisitorId(body.visitor_id)
  if (!visitorId) {
    sendGrowthError(res, 400, 40003, "visitor_id 必填，格式为 8-64 位字母数字/下划线/连字符")
    return
  }
  const message = validateAssistantMessage(body.message)
  if (!message) {
    sendGrowthError(res, 400, 40003, "message 必填，长度 1-1000")
    return
  }
  const context = validateAssistantContext(body.context)
  const conversationIdInput = queryString(body.conversation_id)

  const limit = await assistantRateLimiter.check(`${clientIp(req)}|${visitorId}`)
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)))
    sendGrowthError(res, 429, 42902, "助手请求过于频繁，请稍后再试")
    return
  }

  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    let conversation
    if (conversationIdInput) {
      conversation = await service.findConversation(conversationIdInput)
      if (!conversation || conversation.visitor_id !== visitorId) {
        sendGrowthError(res, 404, 40416, "助手会话不存在")
        return
      }
    } else {
      conversation = await service.createGrowthAssistantConversations({
        visitor_id: visitorId,
        context,
        provider: "local",
        degraded: false,
      })
    }

    // 用户消息落库前按 R-07 口径脱敏
    await service.createGrowthAssistantMessages({
      conversation_id: conversation.id,
      role: "USER",
      content: maskSensitiveText(message),
      ai_generated: false,
    })

    const products = await loadProducts(req)
    const provider = createGrowthAssistantProvider()
    const startedAt = Date.now()
    const answer = await provider.answer({
      message,
      conversationId: conversation.id,
      context: context ?? conversation.context ?? null,
      products,
    })
    const latencyMs = Date.now() - startedAt
    const providerName = answer.provider === "mcp" ? "mcp" : "local"

    const assistantMessage = await service.createGrowthAssistantMessages({
      conversation_id: conversation.id,
      role: "ASSISTANT",
      content: maskSensitiveText(answer.content),
      provider: providerName,
      model: answer.model,
      latency_ms: latencyMs,
      ai_generated: true,
      ai_label: ASSISTANT_AI_LABEL,
    })

    await service.updateGrowthAssistantConversations({
      id: conversation.id,
      provider: providerName,
      degraded: Boolean(answer.degraded),
      context: context ?? conversation.context ?? null,
    })

    res.json({
      conversation_id: conversation.id,
      provider: providerName,
      degraded: Boolean(answer.degraded),
      ai_generated: true,
      ai_label: ASSISTANT_AI_LABEL,
      message: {
        id: assistantMessage.id,
        role: "ASSISTANT",
        content: assistantMessage.content,
        provider: providerName,
        model: answer.model,
        latency_ms: latencyMs,
        ai_generated: true,
        ai_label: ASSISTANT_AI_LABEL,
      },
      suggested_actions: answer.suggestedActions,
    })
  } catch (error) {
    sendGrowthUnexpected(res, "assistant.chat", error)
  }
}
