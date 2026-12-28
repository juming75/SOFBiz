import { model } from "@medusajs/framework/utils"

/**
 * 归因触达（匿名 visitorId + 会话 + 落地路径 + UTM/点击 ID），按 dedupe_key 幂等。
 * 契约见 contracts/mappings/seller-data.md §2.1。
 */
const GrowthTouch = model.define("growth_touch", {
  id: model.id().primaryKey(),
  scope_id: model.text().default("default"),
  visitor_id: model.text(),
  session_id: model.text().nullable(),
  landing_path: model.text(),
  referrer: model.text().nullable(),
  utm_source: model.text().nullable(),
  utm_medium: model.text().nullable(),
  utm_campaign: model.text().nullable(),
  utm_term: model.text().nullable(),
  utm_content: model.text().nullable(),
  click_id_type: model.text().nullable(),
  click_id_value: model.text().nullable(),
  consent: model.boolean().default(true),
  dedupe_key: model.text(),
  occurred_at: model.dateTime(),
})

export default GrowthTouch
