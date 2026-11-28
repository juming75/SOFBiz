import { model } from "@medusajs/framework/utils"

/**
 * OFBiz 订单状态事件：eventId 为主键，用于回调幂等。
 */
const OfbizOrderStatusEvent = model.define("ofbiz_order_status_event", {
  id: model.id().primaryKey(),
  channel_order_id: model.text(),
  ofbiz_order_id: model.text(),
  status: model.text(),
  occurred_at: model.dateTime(),
  payload: model.json(),
  received_at: model.dateTime(),
})

export default OfbizOrderStatusEvent
