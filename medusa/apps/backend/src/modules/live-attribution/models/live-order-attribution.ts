import { model } from "@medusajs/framework/utils"

/**
 * 直播订单归因（M14 T8）：一个 Medusa 订单只保留首次归因（order_id 唯一）。
 * status 记录回写 OFBiz OrderAttribute 的结果：pending（待回写）/ synced / failed（待重试或对账补偿）。
 */
const LiveOrderAttribution = model.define("live_order_attribution", {
  id: model.id().primaryKey(),
  order_id: model.text().unique(),
  cart_id: model.text().nullable(),
  live_session_id: model.text(),
  live_room_id: model.text().nullable(),
  anchor_type: model.text().default("ROBOT"),
  status: model.enum(["pending", "synced", "failed"]).default("pending"),
  ofbiz_order_id: model.text().nullable(),
  ofbiz_synced_at: model.dateTime().nullable(),
  last_error: model.text().nullable(),
  payload: model.json().nullable(),
})

export default LiveOrderAttribution
