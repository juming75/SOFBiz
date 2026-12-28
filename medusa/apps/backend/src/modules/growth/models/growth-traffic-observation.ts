import { model } from "@medusajs/framework/utils"

/**
 * 外部流量/花费观测（来自可插拔 TrafficDataAdapter，fixture 与 live 可区分）。
 * 契约见 contracts/mappings/seller-data.md §2.5。
 */
const GrowthTrafficObservation = model.define("growth_traffic_observation", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  provider: model.text(),
  data_origin: model.text(),
  metric_date: model.dateTime(),
  channel: model.text().nullable(),
  campaign: model.text().nullable(),
  sessions: model.number().nullable(),
  users: model.number().nullable(),
  conversions: model.number().nullable(),
  spend_amount: model.text().nullable(),
  currency_code: model.text().nullable(),
  impressions: model.number().nullable(),
  clicks: model.number().nullable(),
  dedupe_key: model.text(),
})

export default GrowthTrafficObservation
