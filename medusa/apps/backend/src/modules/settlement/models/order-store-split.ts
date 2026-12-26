import { model } from "@medusajs/framework/utils"

/**
 * 订单按店铺拆分后的结算/履约行。
 * 平台统一收款，工厂按此表与 OFBiz 销售订单、应付账款和后续结算单对账。
 */
const OrderStoreSplit = model.define("order_store_split", {
  id: model.id().primaryKey(),
  /** 确定性幂等键：order_id + store_code。 */
  split_key: model.text().unique(),
  order_id: model.text().index(),
  store_code: model.text().index(),
  currency_code: model.text(),
  /** Medusa 订单行 ID 集合，用于商品行不重不漏校验和售后路由。 */
  item_ids: model.json().nullable(),
  gross_amount: model.bigNumber(),
  items_amount: model.bigNumber().nullable(),
  shipping_amount: model.bigNumber().nullable(),
  tax_amount: model.bigNumber().nullable(),
  discount_amount: model.bigNumber().nullable(),
  commission_amount: model.bigNumber(),
  platform_funded_discount: model.bigNumber(),
  supplier_funded_discount: model.bigNumber(),
  refund_amount: model.bigNumber(),
  payable_amount: model.bigNumber(),
  status: model.text().default("pending"),
  /** pending/synced/failed：对应 OFBiz 按店订单同步状态。 */
  sync_status: model.text().default("pending"),
  channel_order_id: model.text().index().nullable(),
  ofbiz_order_id: model.text().nullable(),
  sync_error: model.text().nullable(),
  attempts: model.number().default(0),
  synced_at: model.dateTime().nullable(),
  metadata: model.json().nullable(),
})

export default OrderStoreSplit
