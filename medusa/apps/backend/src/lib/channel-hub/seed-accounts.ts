/**
 * 渠道档案幂等种子数据（纯数据，便于单测与脚本复用）。
 * 首发试点：STOREFRONT（自营站，SHARED）与 PARK（园区平台，DEDICATED）。
 * 不包含任何真实密钥；PARK 只写 credentialsRef 引用名。
 */
export interface ChannelAccountSeed {
  code: string
  name: string
  platform_type: "SELF_SITE" | "PARK_PLATFORM"
  adapter_key: "self-site" | "park"
  status: "ACTIVE"
  inventory_mode: "SHARED" | "DEDICATED"
  ofbiz_channel_code: string
  credentials_ref: string | null
  config: Record<string, unknown>
}

export const CHANNEL_ACCOUNT_SEEDS: readonly ChannelAccountSeed[] = [
  {
    code: "STOREFRONT",
    name: "自营站（SOFBiz 独立站）",
    platform_type: "SELF_SITE",
    adapter_key: "self-site",
    status: "ACTIVE",
    inventory_mode: "SHARED",
    ofbiz_channel_code: "STOREFRONT",
    credentials_ref: null,
    config: {
      autoPublishUpdates: false,
      stockBuffer: 0,
    },
  },
  {
    code: "PARK",
    name: "园区平台（试点）",
    platform_type: "PARK_PLATFORM",
    adapter_key: "park",
    status: "ACTIVE",
    inventory_mode: "DEDICATED",
    ofbiz_channel_code: "PARK",
    credentials_ref: "CHANNEL_PARK_",
    config: {
      autoPublishUpdates: false,
      stockBuffer: 0,
    },
  },
]
