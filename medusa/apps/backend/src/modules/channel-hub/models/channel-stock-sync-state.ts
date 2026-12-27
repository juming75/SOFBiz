import { model } from "@medusajs/framework/utils"

/**
 * 渠道库存同步状态（channel_stock_sync_state）：按 (channelAccountId, variantId)
 * 记录最近推送数量/单调版本与平台回传数量；失败保持 FAILED，不伪造 SYNCED。
 * last_pushed_qty / platform_reported_qty 使用 bigNumber（numeric + raw_ 伴随列）。
 */
const ChannelStockSyncState = model
  .define("channel_stock_sync_state", {
    id: model.id().primaryKey(),
    channel_account_id: model.text(),
    variant_id: model.text(),
    last_pushed_qty: model.bigNumber().nullable(),
    last_pushed_version: model.number().default(0),
    platform_reported_qty: model.bigNumber().nullable(),
    status: model.enum(["PENDING", "SYNCED", "FAILED"]).default("PENDING"),
    last_error: model.text().nullable(),
    last_pushed_at: model.dateTime().nullable(),
    last_reported_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_channel_stock_sync_state_account_variant_unique",
      on: ["channel_account_id", "variant_id"],
      unique: true,
    },
  ])

export default ChannelStockSyncState
