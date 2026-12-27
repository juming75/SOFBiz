import { model } from "@medusajs/framework/utils"

/**
 * 渠道档案（channel_account）：渠道短码唯一，声明平台类型、适配器与库存模式。
 * config 只保存非敏感配置；密钥只允许通过 credentials_ref 引用环境变量/密钥管理。
 */
const ChannelAccount = model
  .define("channel_account", {
    id: model.id().primaryKey(),
    code: model.text().unique(),
    name: model.text(),
    platform_type: model.enum([
      "SELF_SITE",
      "PARK_PLATFORM",
      "DOUYIN",
      "TAOBAO",
      "JD",
      "GOOGLE",
    ]),
    adapter_key: model.text(),
    status: model.enum(["ACTIVE", "DISABLED"]).default("ACTIVE"),
    sales_channel_id: model.text().nullable(),
    store_profile_id: model.text().nullable(),
    ofbiz_store_id: model.text().nullable(),
    ofbiz_channel_code: model.text().nullable(),
    inventory_mode: model.enum(["SHARED", "DEDICATED"]).default("SHARED"),
    config: model.json().nullable(),
    credentials_ref: model.text().nullable(),
  })
  .indexes([
    {
      name: "IDX_channel_account_platform_status",
      on: ["platform_type", "status"],
    },
  ])

export default ChannelAccount
