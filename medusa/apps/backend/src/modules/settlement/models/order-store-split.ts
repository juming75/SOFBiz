import { model } from "@medusajs/framework/utils"

/**
 * 订单按店铺拆分后的结算行。
 * 平台统一收款，工厂按此表与 OFBiz 应付账款对账。
 */
const OrderStoreSplit = model.define("order_store_split", {
  id: model.id().primaryKey(),
  order_id: model.text(),
  store_code: model.text(),
  currency_code: model.text(),
  gross_amount: model.bigNumber(),
  commission_amount: model.bigNumber(),
  platform_funded_discount: model.bigNumber(),
  supplier_funded_discount: model.bigNumber(),
  refund_amount: model.bigNumber(),
  payable_amount: model.bigNumber(),
  status: model.text().default("pending"),
  metadata: model.json().nullable(),
})

export default OrderStoreSplit
