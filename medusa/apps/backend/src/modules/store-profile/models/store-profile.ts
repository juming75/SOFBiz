import { model } from "@medusajs/framework/utils"

/**
 * 店铺档案：一家工厂/供应商在国内站上的店铺归属。
 * 与 OFBiz 的 Party（法人）和 Facility（库存地点）一一映射。
 */
const StoreProfile = model.define("store_profile", {
  id: model.id().primaryKey(),
  code: model.text().unique(),
  name: model.text(),
  ofbiz_party_id: model.text().nullable(),
  ofbiz_facility_id: model.text().nullable(),
  sales_channel_id: model.text().nullable(),
  status: model.text().default("active"),
  metadata: model.json().nullable(),
})

export default StoreProfile
