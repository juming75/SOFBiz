import { model } from "@medusajs/framework/utils"

/**
 * 增长域第一方事件（匿名 visitorId + 路径 + UTM + 对象 ID），不存明文个人敏感信息。
 */
const GrowthEvent = model.define("growth_event", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  event_name: model.text(),
  visitor_id: model.text(),
  session_id: model.text().nullable(),
  path: model.text(),
  referrer: model.text().nullable(),
  utm_source: model.text().nullable(),
  utm_medium: model.text().nullable(),
  utm_campaign: model.text().nullable(),
  utm_term: model.text().nullable(),
  utm_content: model.text().nullable(),
  object_type: model.text().nullable(),
  object_id: model.text().nullable(),
  metadata: model.json().nullable(),
  occurred_at: model.dateTime(),
})

export default GrowthEvent
