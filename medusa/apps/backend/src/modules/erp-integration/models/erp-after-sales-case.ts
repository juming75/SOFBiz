import { model } from "@medusajs/framework/utils"

/**
 * 渠道售后/退货/退款/换货/质量异议单（M4）。
 * Medusa 负责登记渠道请求；OFBiz Return/Claim 负责 ERP 执行并回传状态。
 */
const ErpAfterSalesCase = model.define("erp_after_sales_case", {
  id: model.id().primaryKey(),
  order_id: model.text().index(),
  channel_order_id: model.text().index(),
  type: model.enum(["return", "refund", "exchange", "quality_dispute"]),
  status: model
    .enum([
      "submitted",
      "pushed",
      "accepted",
      "received",
      "refunded",
      "rejected",
      "cancelled",
      "failed",
    ])
    .default("submitted"),
  reason_code: model.text().nullable(),
  reason: model.text().nullable(),
  description: model.text().nullable(),
  items: model.json().nullable(),
  requested_amount: model.text().nullable(),
  currency_code: model.text().default("CNY"),
  customer_id: model.text().nullable(),
  customer_email: model.text().nullable(),
  ofbiz_doc_id: model.text().nullable(),
  ofbiz_return_id: model.text().nullable(),
  ofbiz_dispute_id: model.text().nullable(),
  idempotency_key: model.text().unique(),
  sync_status: model.enum(["pending", "synced", "failed"]).default("pending"),
  attempts: model.number().default(0),
  last_error: model.text().nullable(),
  last_event_id: model.text().nullable(),
  last_event_at: model.dateTime().nullable(),
  payload: model.json().nullable(),
  synced_at: model.dateTime().nullable(),
})

export default ErpAfterSalesCase
