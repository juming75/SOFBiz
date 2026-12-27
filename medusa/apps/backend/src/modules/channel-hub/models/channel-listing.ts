import { model } from "@medusajs/framework/utils"

/**
 * 渠道 Listing（channel_listing）：按 (channelAccountId, variantId) 与
 * (channelAccountId, externalSku) 唯一；只保存渠道展示覆盖与渠道价格策略，
 * 不允许覆盖基础价/成本/库存（由校验层拦截）。
 */
const ChannelListing = model
  .define("channel_listing", {
    id: model.id().primaryKey(),
    channel_account_id: model.text(),
    product_id: model.text(),
    variant_id: model.text(),
    ofbiz_product_id: model.text().nullable(),
    external_product_id: model.text().nullable(),
    external_sku: model.text(),
    category_path: model.text().nullable(),
    title_override: model.text().nullable(),
    description_override: model.text().nullable(),
    media_override: model.json().nullable(),
    attribute_overrides: model.json().nullable(),
    price_override: model.json().nullable(),
    status: model
      .enum(["DRAFT", "READY", "SUBMITTING", "ONLINE", "REJECTED", "OFFLINE"])
      .default("DRAFT"),
    listing_version: model.number().default(1),
    last_published_version: model.number().nullable(),
    last_error: model.text().nullable(),
    external_status: model.json().nullable(),
    published_at: model.dateTime().nullable(),
    last_synced_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_channel_listing_account_variant_unique",
      on: ["channel_account_id", "variant_id"],
      unique: true,
    },
    {
      name: "IDX_channel_listing_account_sku_unique",
      on: ["channel_account_id", "external_sku"],
      unique: true,
    },
    {
      name: "IDX_channel_listing_status",
      on: ["status"],
    },
  ])

export default ChannelListing
