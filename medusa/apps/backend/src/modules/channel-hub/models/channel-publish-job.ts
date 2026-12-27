import { model } from "@medusajs/framework/utils"

/**
 * 渠道发布批次（channel_publish_job）：一个幂等键对应一次一键发布请求，
 * 状态机 PENDING → RUNNING → SUCCEEDED | PARTIAL | FAILED（未开始可 CANCELLED）。
 */
const ChannelPublishJob = model.define("channel_publish_job", {
    id: model.id().primaryKey(),
    channel_account_id: model.text().nullable(),
    action: model.enum(["PUBLISH", "UPDATE", "UNPUBLISH", "REPUBLISH"]),
    scope: model.enum(["PRODUCT", "VARIANT", "BATCH"]),
    status: model
      .enum(["PENDING", "RUNNING", "PARTIAL", "SUCCEEDED", "FAILED", "CANCELLED"])
      .default("PENDING"),
    idempotency_key: model.text().unique(),
    total_count: model.number().default(0),
    succeeded_count: model.number().default(0),
    failed_count: model.number().default(0),
    requested_by: model.text().nullable(),
    error_summary: model.text().nullable(),
    started_at: model.dateTime().nullable(),
    finished_at: model.dateTime().nullable(),
})

export default ChannelPublishJob
