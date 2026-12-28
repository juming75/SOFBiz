import { model } from "@medusajs/framework/utils"

/**
 * Admin-only 成本快照投影。
 *
 * 敏感约束：进货价/落地成本不得写入商品公开 metadata，也不得通过 Store API 暴露。
 * OFBiz CarpaiCostSnapshot/CarpaiProductCost 是权威，本模块仅保存管理端查询投影。
 */
const ErpCostSnapshot = model.define("erp_cost_snapshot", {
  id: model.id().primaryKey(),
  ofbiz_snapshot_id: model.text().unique().nullable(),
  product_id: model.text(),
  variant_id: model.text().nullable(),
  ofbiz_product_id: model.text(),
  facility_id: model.text().nullable(),
  cost_domain: model.text().default("PURCHASE"),
  source_type: model.text().default("OFBIZ_SYNC"),
  source_id: model.text().nullable(),
  currency_code: model.text().default("CNY"),
  unit_cost: model.number().nullable(),
  weighted_avg_unit_cost: model.number().nullable(),
  landed_cost: model.number().nullable(),
  quantity: model.number().nullable(),
  cumulative_quantity: model.number().nullable(),
  cumulative_cost: model.number().nullable(),
  detail: model.json().nullable(),
  synced_at: model.dateTime(),
})

export default ErpCostSnapshot
