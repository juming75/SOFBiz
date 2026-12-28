import { model } from "@medusajs/framework/utils"

/**
 * 订单转化（order_id 唯一幂等锚点），保留匿名访客/客户/OFBiz 映射与来源归因。
 * 契约见 contracts/mappings/seller-data.md §2.3。
 */
const GrowthConversion = model.define("growth_conversion", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  order_id: model.text(),
  visitor_id: model.text().nullable(),
  customer_id: model.text().nullable(),
  channel_order_id: model.text().nullable(),
  ofbiz_order_id: model.text().nullable(),
  amount: model.text(),
  currency_code: model.text(),
  item_count: model.number().default(0),
  status: model.text().default("PLACED"),
  refund_amount: model.text().nullable(),
  attribution_source: model.text().nullable(),
  first_touch_id: model.text().nullable(),
  last_touch_id: model.text().nullable(),
  occurred_at: model.dateTime(),
})

export default GrowthConversion
