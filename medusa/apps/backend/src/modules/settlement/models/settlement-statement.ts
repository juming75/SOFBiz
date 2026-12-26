import { model } from "@medusajs/framework/utils"

/**
 * 周期结算单：按店铺汇总应付金额，是 OFBiz 应付账款的来源凭证。
 * M3-S1 起保存确定性键、版本、明细快照、阻塞项和确认留痕；confirmed 后冻结。
 */
const SettlementStatement = model
  .define("settlement_statement", {
    id: model.id().primaryKey(),
    statement_key: model.text().unique(),
    store_code: model.text().index(),
    period_start: model.dateTime(),
    period_end: model.dateTime(),
    currency_code: model.text(),
    gross_amount: model.bigNumber(),
    commission_amount: model.bigNumber(),
    refund_amount: model.bigNumber(),
    payable_amount: model.bigNumber(),
    status: model.text().default("draft"),
    source_split_ids: model.json().nullable(),
    line_count: model.number().default(0),
    order_count: model.number().default(0),
    version: model.number().default(1),
    snapshot: model.json().nullable(),
    created_by: model.text().nullable(),
    confirmed_by: model.text().nullable(),
    confirmed_at: model.dateTime().nullable(),
    metadata: model.json().nullable(),
  })
  .indexes([
    {
      name: "idx_stl_scope_period",
      on: ["store_code", "currency_code", "status", "period_start", "period_end"],
    },
  ])

export default SettlementStatement
