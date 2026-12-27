/**
 * 多渠道协同（channel-hub）纯类型与枚举常量。
 * 契约见 contracts/mappings/multi-channel.md §2/§4/§7/§9；本文件不依赖数据库与 Medusa 容器。
 */

export const PLATFORM_TYPES = [
  "SELF_SITE",
  "PARK_PLATFORM",
  "DOUYIN",
  "TAOBAO",
  "JD",
  "GOOGLE",
] as const
export type PlatformType = (typeof PLATFORM_TYPES)[number]

export const CHANNEL_STATUSES = ["ACTIVE", "DISABLED"] as const
export type ChannelStatus = (typeof CHANNEL_STATUSES)[number]

export const INVENTORY_MODES = ["SHARED", "DEDICATED"] as const
export type InventoryMode = (typeof INVENTORY_MODES)[number]

/** 已注册适配器键；未知 key 必须报错，不能默认成功 */
export const ADAPTER_KEYS = ["self-site", "park", "mock"] as const
export type AdapterKey = (typeof ADAPTER_KEYS)[number]

export const LISTING_STATUSES = [
  "DRAFT",
  "READY",
  "SUBMITTING",
  "ONLINE",
  "REJECTED",
  "OFFLINE",
] as const
export type ListingStatus = (typeof LISTING_STATUSES)[number]

export const PUBLISH_ACTIONS = ["PUBLISH", "UPDATE", "UNPUBLISH", "REPUBLISH"] as const
export type PublishAction = (typeof PUBLISH_ACTIONS)[number]

export const PUBLISH_SCOPES = ["PRODUCT", "VARIANT", "BATCH"] as const
export type PublishScope = (typeof PUBLISH_SCOPES)[number]

export const PUBLISH_JOB_STATUSES = [
  "PENDING",
  "RUNNING",
  "PARTIAL",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
] as const
export type PublishJobStatus = (typeof PUBLISH_JOB_STATUSES)[number]

export const PUBLISH_TASK_STATUSES = [
  "PENDING",
  "SUBMITTING",
  "SUCCEEDED",
  "FAILED",
  "REJECTED",
  "SKIPPED",
] as const
export type PublishTaskStatus = (typeof PUBLISH_TASK_STATUSES)[number]

export const OUTBOX_STATUSES = ["PENDING", "PROCESSING", "DONE", "FAILED", "DEAD"] as const
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number]

export const WEBHOOK_INBOX_STATUSES = [
  "RECEIVED",
  "PROCESSING",
  "PROCESSED",
  "IGNORED",
  "FAILED",
] as const
export type WebhookInboxStatus = (typeof WEBHOOK_INBOX_STATUSES)[number]

export const STOCK_SYNC_STATUSES = ["PENDING", "SYNCED", "FAILED"] as const
export type StockSyncStatus = (typeof STOCK_SYNC_STATUSES)[number]

/** 渠道短码：≤20，大写字母/数字/下划线/连字符（STOREFRONT、PARK、DOUYIN 等） */
export const CHANNEL_CODE_MAX_LENGTH = 20
export const CHANNEL_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,19}$/

export interface ChannelValidationIssue {
  field: string
  message: string
}

/** §9 适配器预检结果（也是 A7 预检错误列表结构） */
export interface ValidationResult {
  ok: boolean
  errors: ChannelValidationIssue[]
  details?: Record<string, unknown>
}

/** 渠道档案 / Listing 输入校验结果 */
export type InputValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 42201 | 42241 | 42242; message: string; errors: ChannelValidationIssue[] }

export interface ChannelAccountRecord {
  id: string
  code: string
  name: string
  platform_type: string
  adapter_key: string
  status: string
  sales_channel_id: string | null
  store_profile_id: string | null
  ofbiz_store_id: string | null
  ofbiz_channel_code: string | null
  inventory_mode: string
  config: Record<string, unknown> | null
  credentials_ref: string | null
  created_at: Date | string
  updated_at: Date | string
  deleted_at?: Date | string | null
}

export interface ChannelListingRecord {
  id: string
  channel_account_id: string
  product_id: string
  variant_id: string
  ofbiz_product_id: string | null
  external_product_id: string | null
  external_sku: string
  category_path: string | null
  title_override: string | null
  description_override: string | null
  media_override: unknown
  attribute_overrides: unknown
  price_override: unknown
  status: string
  listing_version: number
  last_published_version: number | null
  last_error: string | null
  external_status: Record<string, unknown> | null
  published_at: Date | string | null
  last_synced_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
  deleted_at?: Date | string | null
}

/** 渠道档案快照（适配器输入，不含任何明文密钥） */
export interface ChannelAccountSnapshot {
  id: string
  code: string
  platformType: string
  adapterKey: string
  status: string
  salesChannelId: string | null
  ofbizChannelCode: string | null
  inventoryMode: string
  config: Record<string, unknown> | null
  credentialsRef: string | null
}

/** 渠道 Listing 快照（§9 validateListing 输入） */
export interface ChannelListingSnapshot {
  id?: string
  channelAccountId: string
  channelCode: string
  platformType: string
  adapterKey: string
  productId: string
  variantId: string
  ofbizProductId: string | null
  externalSku: string | null
  externalProductId?: string | null
  categoryPath: string | null
  titleOverride: string | null
  descriptionOverride: string | null
  mediaOverride: unknown
  attributeOverrides: unknown
  priceOverride: unknown
  listingVersion: number
  /** 渠道账号 config 快照（供 mock 等确定性适配器读取开关，不得含密钥） */
  channelConfig?: Record<string, unknown> | null
}

export interface PublishTaskInput {
  jobId?: string
  taskId?: string
  action: PublishAction
  idempotencyKey: string
  channelAccount: ChannelAccountSnapshot
  listing: ChannelListingSnapshot
}

export interface AdapterResult {
  ok: boolean
  /** 平台明确拒绝（对应 REJECTED）；false/未设置且 ok=false 时视为 FAILED */
  rejected?: boolean
  externalProductId?: string | null
  externalTaskId?: string | null
  externalStatus?: Record<string, unknown> | null
  errorCode?: number
  errorMessage?: string
}

export interface StockPushInput {
  channelAccount: ChannelAccountSnapshot
  variantId: string
  qty: number
  version: number
}

export interface StockPushResult {
  ok: boolean
  pushedQty?: number
  version?: number
  externalStatus?: Record<string, unknown> | null
  errorMessage?: string
}

export interface RawWebhookRequest {
  headers: Record<string, string | string[] | undefined>
  rawBody: string | Buffer
}

export interface WebhookVerification {
  valid: boolean
  reason?: string
}

export interface ParsedChannelEvent {
  eventId: string
  eventType: string
  payload: Record<string, unknown>
}

/** §9 渠道适配器契约 */
export interface ChannelAdapter {
  readonly key: string
  validateListing(input: ChannelListingSnapshot): Promise<ValidationResult>
  publishListing(input: PublishTaskInput): Promise<AdapterResult>
  unpublishListing(input: PublishTaskInput): Promise<AdapterResult>
  pushStock(input: StockPushInput): Promise<StockPushResult>
  verifyWebhook(input: RawWebhookRequest): Promise<WebhookVerification>
  parseWebhook(input: RawWebhookRequest): Promise<ParsedChannelEvent>
}

/** channel-hub 模块服务的宽松接口（路由层使用，避免与 MikroORM 实体强耦合） */
export interface ChannelHubServiceLike {
  findChannelAccountById(id: string): Promise<ChannelAccountRecord | null>
  findChannelAccountByCode(code: string): Promise<ChannelAccountRecord | null>
  seedChannelAccount(input: Record<string, unknown>): Promise<{ account: ChannelAccountRecord; created: boolean }>
  listChannelAccounts(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<ChannelAccountRecord[]>
  listAndCountChannelAccounts(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<[ChannelAccountRecord[], number]>
  createChannelAccounts(input: Record<string, unknown>): Promise<ChannelAccountRecord>
  updateChannelAccounts(input: Record<string, unknown>): Promise<ChannelAccountRecord>

  findChannelListingById(id: string, channelAccountId?: string): Promise<ChannelListingRecord | null>
  findChannelListingByVariant(
    channelAccountId: string,
    variantId: string
  ): Promise<ChannelListingRecord | null>
  findChannelListingByExternalSku(
    channelAccountId: string,
    externalSku: string
  ): Promise<ChannelListingRecord | null>
  listChannelListings(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<ChannelListingRecord[]>
  listAndCountChannelListings(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<[ChannelListingRecord[], number]>
  createChannelListings(input: Record<string, unknown>): Promise<ChannelListingRecord>
  updateChannelListings(input: Record<string, unknown>): Promise<ChannelListingRecord>
  updateListingWithVersion(input: {
    id: string
    channelAccountId: string
    expectedVersion: number
    data: Record<string, unknown>
  }): Promise<
    | { ok: true; listing: ChannelListingRecord }
    | { ok: false; reason: "not_found" | "version_conflict" }
  >
}

export function accountToSnapshot(account: ChannelAccountRecord): ChannelAccountSnapshot {
  return {
    id: account.id,
    code: account.code,
    platformType: account.platform_type,
    adapterKey: account.adapter_key,
    status: account.status,
    salesChannelId: account.sales_channel_id,
    ofbizChannelCode: account.ofbiz_channel_code,
    inventoryMode: account.inventory_mode,
    config: account.config,
    credentialsRef: account.credentials_ref,
  }
}

export function listingToSnapshot(
  listing: ChannelListingRecord,
  account: ChannelAccountRecord
): ChannelListingSnapshot {
  return {
    id: listing.id,
    channelAccountId: listing.channel_account_id,
    channelCode: account.code,
    platformType: account.platform_type,
    adapterKey: account.adapter_key,
    productId: listing.product_id,
    variantId: listing.variant_id,
    ofbizProductId: listing.ofbiz_product_id,
    externalSku: listing.external_sku,
    externalProductId: listing.external_product_id,
    categoryPath: listing.category_path,
    titleOverride: listing.title_override,
    descriptionOverride: listing.description_override,
    mediaOverride: listing.media_override,
    attributeOverrides: listing.attribute_overrides,
    priceOverride: listing.price_override,
    listingVersion: listing.listing_version,
    channelConfig: account.config,
  }
}
