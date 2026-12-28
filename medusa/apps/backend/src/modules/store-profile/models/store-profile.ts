import { model } from "@medusajs/framework/utils"

/**
 * 店铺档案：一家工厂/供应商在国内站上的店铺归属。
 * 与 OFBiz 的 ProductStore（渠道店铺）、Party（法人）和 Facility（库存地点）映射。
 */
const StoreProfile = model.define("store_profile", {
  id: model.id().primaryKey(),
  code: model.text().unique(),
  name: model.text(),
  ofbiz_store_id: model.text().nullable(),
  ofbiz_party_id: model.text().nullable(),
  ofbiz_facility_id: model.text().nullable(),
  sales_channel_id: model.text().nullable(),
  currency_code: model.text().nullable(),
  status: model.text().default("active"),
  metadata: model.json().nullable(),
  /**
   * D2 仓库角色映射投影（OFBiz CarpaiFacilityMapping 权威）。
   * 仅保存最近一次从 OFBiz 拉取/解析的快照，Medusa 侧不做权威写入。
   */
  facility_mappings: model.json().nullable(),
})

export default StoreProfile
