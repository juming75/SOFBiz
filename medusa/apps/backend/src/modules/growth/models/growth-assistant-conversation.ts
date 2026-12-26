import { model } from "@medusajs/framework/utils"

/**
 * 增长域 AI 导购/客服助手会话（匿名 visitorId + 场景上下文）。
 */
const GrowthAssistantConversation = model.define("growth_assistant_conversation", {
  id: model.id().primaryKey(),
  visitor_id: model.text(),
  context: model.json().nullable(),
  provider: model.text().default("local"),
  degraded: model.boolean().default(false),
})

export default GrowthAssistantConversation
