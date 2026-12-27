import {
  INVENTORY_MODES,
  PUBLISH_ACTIONS,
  type InventoryMode,
  type PublishAction,
} from "./types"

/**
 * 渠道协同纯规则层：可售量计算、幂等键派生、发布任务拆分、URL 白名单。
 * 契约见 contracts/mappings/multi-channel.md §2/§6/§11；不依赖数据库/容器/网络。
 */

export class ChannelHubRuleError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = "ChannelHubRuleError"
    this.code = code
  }
}

/** URL 白名单：仅 https?:// 或站内绝对路径（以单个 / 开头），拒绝 javascript:/data:// 等协议 */
export function isAllowedUrl(value: unknown): boolean {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 1024) return false
  if (/[\s\u0000-\u001f]/.test(trimmed)) return false
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//")
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return parsed.protocol === "http:" || parsed.protocol === "https:"
    } catch {
      return false
    }
  }
  return false
}

function parseQty(value: unknown, field: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ChannelHubRuleError("invalid_number", `${field} 必须为有限数字`)
    }
    return value
  }
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  throw new ChannelHubRuleError("invalid_number", `${field} 必须为有限数字`)
}

export interface ResolveSellableQtyInput {
  inventoryMode: string
  /** DEDICATED：该渠道分配合计剩余（remaining） */
  remaining?: number | string | null
  /** SHARED：可售仓自由可分配库存（freeToAllocate） */
  freeToAllocate?: number | string | null
  /** 库存缓冲，缺省 0 */
  buffer?: number | string | null
}

/**
 * 渠道可售快照计算（§11 / FR-C6）：
 * - DEDICATED：max(0, remaining - buffer)
 * - SHARED：max(0, freeToAllocate - buffer)
 * 负数/NaN/非法模式抛出 ChannelHubRuleError，不静默返回错误库存。
 */
export function resolveSellableQty(input: ResolveSellableQtyInput): number {
  const mode = input?.inventoryMode
  if (typeof mode !== "string" || !(INVENTORY_MODES as readonly string[]).includes(mode)) {
    throw new ChannelHubRuleError(
      "invalid_inventory_mode",
      `inventoryMode 必须为 ${INVENTORY_MODES.join("/")}`
    )
  }
  const buffer = input.buffer === undefined || input.buffer === null ? 0 : parseQty(input.buffer, "buffer")
  if (buffer < 0) {
    throw new ChannelHubRuleError("negative_buffer", "buffer 不能为负数")
  }

  let base: number
  if ((mode as InventoryMode) === "DEDICATED") {
    if (input.remaining === undefined || input.remaining === null) {
      throw new ChannelHubRuleError("missing_remaining", "DEDICATED 模式必须提供 remaining")
    }
    base = parseQty(input.remaining, "remaining")
    if (base < 0) {
      throw new ChannelHubRuleError("negative_stock", "remaining 不能为负数")
    }
  } else {
    if (input.freeToAllocate === undefined || input.freeToAllocate === null) {
      throw new ChannelHubRuleError("missing_free_to_allocate", "SHARED 模式必须提供 freeToAllocate")
    }
    base = parseQty(input.freeToAllocate, "freeToAllocate")
    if (base < 0) {
      throw new ChannelHubRuleError("negative_stock", "freeToAllocate 不能为负数")
    }
  }

  const sellable = base - buffer
  return sellable > 0 ? sellable : 0
}

const TASK_KEY_MAX_LENGTH = 200
const ALLOCATION_KEY_MAX_LENGTH = 120

function keyPart(value: unknown, field: string): string {
  if (value === undefined || value === null) {
    throw new ChannelHubRuleError("missing_key_part", `${field} 不能为空`)
  }
  const text = String(value).trim()
  if (!text) {
    throw new ChannelHubRuleError("missing_key_part", `${field} 不能为空`)
  }
  return encodeURIComponent(text)
}

function assertKeyLength(key: string, max: number, field: string): string {
  if (key.length > max) {
    throw new ChannelHubRuleError("idempotency_key_too_long", `${field} 长度不能超过 ${max}`)
  }
  return key
}

export interface DeriveTaskIdempotencyKeyInput {
  jobId?: string | null
  listingId: string
  action: string
  listingVersion: number
}

/**
 * 发布子任务幂等键：`jobId:listingId:action:listingVersion`（§2.4 / §6.1）。
 * 各段使用 encodeURIComponent 转义特殊字符，正常 ID 输出与契约字面量一致。
 */
export function deriveTaskIdempotencyKey(input: DeriveTaskIdempotencyKeyInput): string {
  if (typeof input?.action !== "string" || !(PUBLISH_ACTIONS as readonly string[]).includes(input.action)) {
    throw new ChannelHubRuleError("invalid_action", `action 必须为 ${PUBLISH_ACTIONS.join("/")}`)
  }
  const version = Number(input.listingVersion)
  if (!Number.isInteger(version) || version < 1) {
    throw new ChannelHubRuleError("invalid_listing_version", "listingVersion 必须为正整数")
  }
  const parts: string[] = []
  if (input.jobId !== undefined && input.jobId !== null && String(input.jobId).trim()) {
    parts.push(keyPart(input.jobId, "jobId"))
  }
  parts.push(keyPart(input.listingId, "listingId"))
  parts.push(keyPart(input.action, "action"))
  parts.push(String(version))
  return assertKeyLength(parts.join(":"), TASK_KEY_MAX_LENGTH, "发布任务幂等键")
}

export interface DeriveConsumeKeyInput {
  orderId: string
  orderItemSeqId: string | number
  allocationId: string | number
}

/** OFBiz 分配消耗流水幂等键：`orderId:orderItemSeqId:allocationId`（§6.1） */
export function deriveConsumeKey(input: DeriveConsumeKeyInput): string {
  const key = [
    keyPart(input?.orderId, "orderId"),
    keyPart(input?.orderItemSeqId, "orderItemSeqId"),
    keyPart(input?.allocationId, "allocationId"),
  ].join(":")
  return assertKeyLength(key, ALLOCATION_KEY_MAX_LENGTH, "分配消耗幂等键")
}

export interface DeriveReleaseKeyInput {
  allocationId: string | number
  requestId: string
}

/** OFBiz 分配释放流水幂等键：`release:allocationId:requestId`（§6.1） */
export function deriveReleaseKey(input: DeriveReleaseKeyInput): string {
  const key = [
    keyPart("release", "prefix"),
    keyPart(input?.allocationId, "allocationId"),
    keyPart(input?.requestId, "requestId"),
  ].join(":")
  return assertKeyLength(key, ALLOCATION_KEY_MAX_LENGTH, "分配释放幂等键")
}

export interface PublishPlanListing {
  id: string
  channelAccountId: string
  variantId?: string | null
  productId?: string | null
  listingVersion: number
  status?: string | null
}

export interface PublishPlanAccount {
  id: string
  code: string
  status: string
  adapterKey?: string
}

export interface PlanPublishTasksInput {
  jobId?: string
  jobAction: string
  listings: PublishPlanListing[]
  channelAccounts: PublishPlanAccount[]
}

export interface PlannedPublishTask {
  jobId?: string
  listingId: string
  channelAccountId: string
  action: PublishAction
  listingVersion: number
  idempotencyKey: string
  status: "PENDING" | "SKIPPED"
  skipReason?: string
}

export interface PublishPlanResult {
  /** 可执行任务（PENDING），按幂等键稳定排序 */
  tasks: PlannedPublishTask[]
  /** 跳过任务（DISABLED 渠道、缺失渠道、重复项等） */
  skipped: PlannedPublishTask[]
  /** 无任何可执行任务时为 true，并给出 message 说明 */
  failed: boolean
  message: string | null
}

/**
 * 发布任务拆分（§11）：按 channelAccounts × listings × jobAction × listingVersion 稳定拆分；
 * DISABLED 渠道跳过并标记 SKIPPED；无匹配 Listing 返回空任务 + failed 说明，不抛 500。
 */
export function planPublishTasks(input: PlanPublishTasksInput): PublishPlanResult {
  const jobAction = input?.jobAction
  if (typeof jobAction !== "string" || !(PUBLISH_ACTIONS as readonly string[]).includes(jobAction)) {
    throw new ChannelHubRuleError("invalid_action", `jobAction 必须为 ${PUBLISH_ACTIONS.join("/")}`)
  }
  const action = jobAction as PublishAction
  const listings = Array.isArray(input.listings) ? input.listings : []
  const accounts = Array.isArray(input.channelAccounts) ? input.channelAccounts : []

  if (listings.length === 0) {
    return {
      tasks: [],
      skipped: [],
      failed: true,
      message: "无匹配 Listing，无法拆分发布任务",
    }
  }

  const accountById = new Map<string, PublishPlanAccount>()
  for (const account of accounts) {
    if (account && typeof account.id === "string") accountById.set(account.id, account)
  }

  const tasks: PlannedPublishTask[] = []
  const skipped: PlannedPublishTask[] = []
  const seenKeys = new Set<string>()

  for (const listing of listings) {
    if (!listing || typeof listing.id !== "string" || !listing.id.trim()) continue
    const accountId = typeof listing.channelAccountId === "string" ? listing.channelAccountId : ""
    const version = Number(listing.listingVersion)
    if (!Number.isInteger(version) || version < 1) {
      skipped.push({
        jobId: input.jobId,
        listingId: listing.id,
        channelAccountId: accountId,
        action,
        listingVersion: Number.isFinite(version) ? version : 0,
        idempotencyKey: `invalid:${listing.id}`,
        status: "SKIPPED",
        skipReason: "listingVersion 非法",
      })
      continue
    }
    const idempotencyKey = deriveTaskIdempotencyKey({
      jobId: input.jobId,
      listingId: listing.id,
      action,
      listingVersion: version,
    })
    if (seenKeys.has(idempotencyKey)) continue
    seenKeys.add(idempotencyKey)

    const account = accountById.get(accountId)
    if (!account) {
      skipped.push({
        jobId: input.jobId,
        listingId: listing.id,
        channelAccountId: accountId,
        action,
        listingVersion: version,
        idempotencyKey,
        status: "SKIPPED",
        skipReason: "渠道档案不存在或未提供",
      })
      continue
    }
    if (account.status === "DISABLED") {
      skipped.push({
        jobId: input.jobId,
        listingId: listing.id,
        channelAccountId: accountId,
        action,
        listingVersion: version,
        idempotencyKey,
        status: "SKIPPED",
        skipReason: "渠道已禁用（DISABLED）",
      })
      continue
    }
    tasks.push({
      jobId: input.jobId,
      listingId: listing.id,
      channelAccountId: accountId,
      action,
      listingVersion: version,
      idempotencyKey,
      status: "PENDING",
    })
  }

  const byKey = (a: PlannedPublishTask, b: PlannedPublishTask) => a.idempotencyKey.localeCompare(b.idempotencyKey)
  tasks.sort(byKey)
  skipped.sort(byKey)

  if (tasks.length === 0) {
    return {
      tasks: [],
      skipped,
      failed: true,
      message: "无可执行任务：匹配的 Listing 均属于 DISABLED 或缺失的渠道",
    }
  }
  return { tasks, skipped, failed: false, message: null }
}
