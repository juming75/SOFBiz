import { model } from "@medusajs/framework/utils"

/**
 * 增长域直播切片：引用既有直播场次与回放 recordingUrl，不修改直播场次/回放/订单数据。
 */
const GrowthClip = model.define("growth_clip", {
  id: model.id().primaryKey(),
  live_session_id: model.text().index(),
  title: model.text(),
  caption: model.text().nullable(),
  hashtags: model.json().nullable(),
  start_sec: model.number(),
  end_sec: model.number(),
  recording_url: model.text(),
  cover_url: model.text().nullable(),
  platforms: model.json().nullable(),
  product_ids: model.json().nullable(),
  status: model.enum(["DRAFT", "PUBLISHED"]).default("DRAFT"),
  published_at: model.dateTime().nullable(),
})

export default GrowthClip
