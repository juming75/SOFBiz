import { model } from "@medusajs/framework/utils"

/**
 * 身份缝合：visitor ↔ customer ↔ Medusa 订单 ↔ OFBiz 渠道短键/订单。
 * 契约见 contracts/mappings/seller-data.md §2.2。
 */
const GrowthIdentityLink = model.define("growth_identity_link", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  visitor_id: model.text().nullable(),
  customer_id: model.text().nullable(),
  order_id: model.text().nullable(),
  channel_order_id: model.text().nullable(),
  ofbiz_order_id: model.text().nullable(),
  link_type: model.text(),
  source: model.text().nullable(),
  idempotency_key: model.text(),
  linked_at: model.dateTime(),
})

export default GrowthIdentityLink
