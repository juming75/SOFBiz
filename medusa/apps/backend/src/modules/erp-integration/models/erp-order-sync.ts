import { model } from "@medusajs/framework/utils"

/**
 * 全渠道订单 → OFBiz 销售订单同步状态（M4）。
 * 一个 Medusa 订单只保留一条主记录；直播归因是订单同步成功后的附加写操作。
 */
const ErpOrderSync = model.define("erp_order_sync", {
  id: model.id().primaryKey(),
  order_id: model.text().unique(),
  channel_order_id: model.text().index(),
  ofbiz_order_id: model.text().nullable(),
  status: model.enum(["pending", "synced", "failed"]).default("pending"),
  attempts: model.number().default(0),
  idempotency_key: model.text().unique(),
  last_error: model.text().nullable(),
  response: model.json().nullable(),
  synced_at: model.dateTime().nullable(),
  next_retry_at: model.dateTime().nullable(),
})

export default ErpOrderSync
