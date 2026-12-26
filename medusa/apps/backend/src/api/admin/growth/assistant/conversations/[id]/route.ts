import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../../modules/growth"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import type { GrowthServiceLike } from "../../../../../../lib/growth/types"

/** GET /admin/growth/assistant/conversations/[id] — 会话详情与已脱敏消息 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const conversation = await service.findConversation(id)
    if (!conversation) {
      sendGrowthError(res, 404, 40416, "助手会话不存在")
      return
    }
    const messages = await service.listConversationMessages(id)
    res.json({
      conversation: {
        id: conversation.id,
        visitor_id: conversation.visitor_id,
        context: conversation.context,
        provider: conversation.provider,
        degraded: conversation.degraded,
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
      },
      messages: messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        provider: message.provider,
        model: message.model,
        latency_ms: message.latency_ms,
        ai_generated: message.ai_generated,
        ai_label: message.ai_label,
        created_at: message.created_at,
      })),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.assistant.conversation.detail", error)
  }
}
