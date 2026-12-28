import { model } from "@medusajs/framework/utils"

/**
 * 增长域 RFQ 询价线索（线索采集与跟进，不是正式报价单/合同/订单）。
 * items 采用 JSON 数组替代独立明细表，由校验函数限制条数与字段。
 */
const GrowthRfq = model.define("growth_rfq", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  reference: model.text().unique(),
  name: model.text(),
  phone: model.text().nullable(),
  email: model.text().nullable(),
  company: model.text().nullable(),
  message: model.text(),
  items: model.json().nullable(),
  delivery_date: model.text().nullable(),
  source: model.enum(["product", "content", "clip", "assistant", "quote"]).default("quote"),
  source_ref: model.text().nullable(),
  consent: model.boolean().default(false),
  utm: model.json().nullable(),
  visitor_id: model.text().nullable(),
  status: model.enum(["NEW", "CONTACTED", "QUALIFIED", "CLOSED"]).default("NEW"),
  notes: model.json().nullable(),
})

export default GrowthRfq
