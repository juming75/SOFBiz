import { model } from "@medusajs/framework/utils"

/**
 * 卖家指标阈值覆盖（平台默认值在 lib/seller/metrics.ts 版本化维护）。
 * 契约见 contracts/mappings/seller-data.md §2.4。
 */
const GrowthMetricThreshold = model.define("growth_metric_threshold", {
  id: model.id().primaryKey(),
  scope_type: model.text().default("seller"),
  scope_id: model.text(),
  metric_key: model.text(),
  threshold_value: model.text(),
  target_value: model.text().nullable(),
  enabled: model.boolean().default(true),
  updated_by: model.text().nullable(),
})

export default GrowthMetricThreshold
