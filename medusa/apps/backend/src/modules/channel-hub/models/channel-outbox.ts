import { model } from "@medusajs/framework/utils"

/**
 * 渠道 Outbox（channel_outbox）：商品/Listing 变更与渠道推送事件先落库，
 * 由处理器异步消费；payload 只含 ID 与必要快照版本，不含密钥。
 */
const ChannelOutbox = model.define("channel_outbox", {
  id: model.id().primaryKey(),
  aggregate_type: model.text(),
  aggregate_id: model.text(),
  event_type: model.text(),
  payload: model.json(),
  status: model.enum(["PENDING", "PROCESSING", "DONE", "FAILED", "DEAD"]).default("PENDING"),
  attempts: model.number().default(0),
  idempotency_key: model.text().unique(),
  available_at: model.dateTime(),
  locked_at: model.dateTime().nullable(),
  processed_at: model.dateTime().nullable(),
  last_error: model.text().nullable(),
})

export default ChannelOutbox
