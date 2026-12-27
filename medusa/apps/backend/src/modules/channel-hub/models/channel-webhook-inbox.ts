import { model } from "@medusajs/framework/utils"

/**
 * 渠道 Webhook 收件箱（channel_webhook_inbox）：先验签再按 (channelCode, eventId)
 * 幂等落库；未验签事件不执行任何业务副作用。
 */
const ChannelWebhookInbox = model
  .define("channel_webhook_inbox", {
    id: model.id().primaryKey(),
    channel_code: model.text(),
    event_id: model.text(),
    event_type: model.text(),
    payload_hash: model.text(),
    signature_valid: model.boolean().default(false),
    status: model
      .enum(["RECEIVED", "PROCESSING", "PROCESSED", "IGNORED", "FAILED"])
      .default("RECEIVED"),
    attempts: model.number().default(0),
    error: model.text().nullable(),
    received_at: model.dateTime(),
    processed_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_channel_webhook_inbox_code_event_unique",
      on: ["channel_code", "event_id"],
      unique: true,
    },
    {
      name: "IDX_channel_webhook_inbox_status",
      on: ["status"],
    },
  ])

export default ChannelWebhookInbox
