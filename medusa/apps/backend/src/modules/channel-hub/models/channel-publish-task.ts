import { model } from "@medusajs/framework/utils"

/**
 * 渠道发布子任务（channel_publish_task）：按
 * jobId:listingId:action:listingVersion 幂等拆分，重试仅针对 FAILED/REJECTED。
 */
const ChannelPublishTask = model
  .define("channel_publish_task", {
    id: model.id().primaryKey(),
    job_id: model.text(),
    listing_id: model.text(),
    channel_account_id: model.text(),
    action: model.enum(["PUBLISH", "UPDATE", "UNPUBLISH", "REPUBLISH"]),
    status: model
      .enum(["PENDING", "SUBMITTING", "SUCCEEDED", "FAILED", "REJECTED", "SKIPPED"])
      .default("PENDING"),
    attempt_count: model.number().default(0),
    listing_version: model.number(),
    idempotency_key: model.text().unique(),
    external_task_id: model.text().nullable(),
    request_payload: model.json().nullable(),
    response_payload: model.json().nullable(),
    last_error: model.text().nullable(),
    next_retry_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_channel_publish_task_job_status",
      on: ["job_id", "status"],
    },
    {
      name: "IDX_channel_publish_task_listing_status",
      on: ["listing_id", "status"],
    },
    {
      name: "IDX_channel_publish_task_status_retry",
      on: ["status", "next_retry_at"],
    },
  ])

export default ChannelPublishTask
