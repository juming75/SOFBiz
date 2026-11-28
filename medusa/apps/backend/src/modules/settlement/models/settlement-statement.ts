import { model } from "@medusajs/framework/utils"

/**
 * 周期结算单：按店铺汇总应付金额，是 OFBiz 应付账款的来源凭证。
 */
const SettlementStatement = model.define("settlement_statement", {
  id: model.id().primaryKey(),
  store_code: model.text(),
  period_start: model.dateTime(),
  period_end: model.dateTime(),
  currency_code: model.text(),
  gross_amount: model.bigNumber(),
  commission_amount: model.bigNumber(),
  refund_amount: model.bigNumber(),
  payable_amount: model.bigNumber(),
  status: model.text().default("draft"),
  metadata: model.json().nullable(),
})

export default SettlementStatement
