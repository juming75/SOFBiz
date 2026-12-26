import { model } from "@medusajs/framework/utils"

/**
 * 增长域助手消息：落库前按 R-04/R-07 口径脱敏，ASSISTANT 消息必须带 AI 显式/隐式标识。
 */
const GrowthAssistantMessage = model.define("growth_assistant_message", {
  id: model.id().primaryKey(),
  conversation_id: model.text().index(),
  role: model.enum(["USER", "ASSISTANT"]),
  content: model.text(),
  provider: model.text().nullable(),
  model: model.text().nullable(),
  latency_ms: model.number().nullable(),
  ai_generated: model.boolean().default(false),
  ai_label: model.text().nullable(),
})

export default GrowthAssistantMessage
