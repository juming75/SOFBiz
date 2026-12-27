import { MedusaService } from "@medusajs/framework/utils"
import ChannelAccount from "./models/channel-account"
import ChannelListing from "./models/channel-listing"
import ChannelPublishJob from "./models/channel-publish-job"
import ChannelPublishTask from "./models/channel-publish-task"
import ChannelOutbox from "./models/channel-outbox"
import ChannelWebhookInbox from "./models/channel-webhook-inbox"
import ChannelStockSyncState from "./models/channel-stock-sync-state"
import type {
  ChannelAccountRecord,
  ChannelListingRecord,
  ChannelOutboxRecord,
  ChannelPublishJobRecord,
  ChannelPublishTaskRecord,
  ChannelStockSyncStateRecord,
  ChannelWebhookInboxRecord,
} from "../../lib/channel-hub/types"

function firstRow<T>(value: T | T[] | undefined | null): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

/**
 * 多渠道协同（channel-hub）模块服务：持有渠道档案、渠道 Listing、发布批次/子任务、
 * Outbox、WebhookInbox 与库存同步状态。纯校验/规则在 src/lib/channel-hub/*，
 * 本服务只负责持久化与最小查询辅助。
 */
class ChannelHubModuleService extends MedusaService({
  ChannelAccount,
  ChannelListing,
  ChannelPublishJob,
  ChannelPublishTask,
  ChannelOutbox,
  ChannelWebhookInbox,
  ChannelStockSyncState,
}) {
  async findChannelAccountById(id: string): Promise<ChannelAccountRecord | null> {
    if (!id) return null
    const [account] = await this.listChannelAccounts({ id }, { take: 1 })
    return (account as unknown as ChannelAccountRecord) ?? null
  }

  async findChannelAccountByCode(code: string): Promise<ChannelAccountRecord | null> {
    if (!code) return null
    const [account] = await this.listChannelAccounts({ code }, { take: 1 })
    return (account as unknown as ChannelAccountRecord) ?? null
  }

  /** 幂等种子：按 code 只创建不存在的渠道档案，不覆盖运营已修改配置 */
  async seedChannelAccount(
    input: Record<string, unknown>
  ): Promise<{ account: ChannelAccountRecord; created: boolean }> {
    const code = typeof input.code === "string" ? input.code : ""
    const existing = await this.findChannelAccountByCode(code)
    if (existing) return { account: existing, created: false }
    const account = await this.createChannelAccounts(input as never)
    return { account: account as unknown as ChannelAccountRecord, created: true }
  }

  async findChannelListingById(
    id: string,
    channelAccountId?: string
  ): Promise<ChannelListingRecord | null> {
    if (!id) return null
    const filter: Record<string, unknown> = { id }
    if (channelAccountId) filter.channel_account_id = channelAccountId
    const [listing] = await this.listChannelListings(filter, { take: 1 })
    return (listing as unknown as ChannelListingRecord) ?? null
  }

  async findChannelListingByVariant(
    channelAccountId: string,
    variantId: string
  ): Promise<ChannelListingRecord | null> {
    const [listing] = await this.listChannelListings(
      { channel_account_id: channelAccountId, variant_id: variantId },
      { take: 1 }
    )
    return (listing as unknown as ChannelListingRecord) ?? null
  }

  async findChannelListingByExternalSku(
    channelAccountId: string,
    externalSku: string
  ): Promise<ChannelListingRecord | null> {
    const [listing] = await this.listChannelListings(
      { channel_account_id: channelAccountId, external_sku: externalSku },
      { take: 1 }
    )
    return (listing as unknown as ChannelListingRecord) ?? null
  }

  /**
   * 带乐观锁的 Listing 更新：仅当 listing_version === expectedVersion 时原子更新；
   * 未命中时区分 not_found 与 version_conflict，供路由返回 40418/40908。
   */
  async updateListingWithVersion(input: {
    id: string
    channelAccountId: string
    expectedVersion: number
    data: Record<string, unknown>
  }): Promise<
    | { ok: true; listing: ChannelListingRecord }
    | { ok: false; reason: "not_found" | "version_conflict" }
  > {
    const updated = (await this.updateChannelListings({
      selector: {
        id: input.id,
        channel_account_id: input.channelAccountId,
        listing_version: input.expectedVersion,
      },
      data: input.data,
    } as never)) as unknown as ChannelListingRecord[] | ChannelListingRecord
    const listing = Array.isArray(updated) ? updated[0] : updated
    if (listing) return { ok: true, listing }
    const existing = await this.findChannelListingById(input.id, input.channelAccountId)
    if (!existing) return { ok: false, reason: "not_found" }
    return { ok: false, reason: "version_conflict" }
  }

  // -------------------------------------------------------------------------
  // 发布任务 / Outbox / WebhookInbox（Task 3）
  // -------------------------------------------------------------------------

  async findChannelPublishJobById(id: string): Promise<ChannelPublishJobRecord | null> {
    if (!id) return null
    const [job] = await this.listChannelPublishJobs({ id }, { take: 1 })
    return (job as unknown as ChannelPublishJobRecord) ?? null
  }

  async findChannelPublishJobByIdempotencyKey(
    key: string
  ): Promise<ChannelPublishJobRecord | null> {
    if (!key) return null
    const [job] = await this.listChannelPublishJobs({ idempotency_key: key }, { take: 1 })
    return (job as unknown as ChannelPublishJobRecord) ?? null
  }

  async findChannelPublishTaskByKey(key: string): Promise<ChannelPublishTaskRecord | null> {
    if (!key) return null
    const [task] = await this.listChannelPublishTasks({ idempotency_key: key }, { take: 1 })
    return (task as unknown as ChannelPublishTaskRecord) ?? null
  }

  async updatePublishJobGuarded(input: {
    id: string
    fromStatuses: string[]
    data: Record<string, unknown>
  }): Promise<ChannelPublishJobRecord | null> {
    for (const status of input.fromStatuses) {
      const updated = await this.updateChannelPublishJobs({
        selector: { id: input.id, status },
        data: input.data,
      } as never)
      const job = firstRow(updated as unknown as ChannelPublishJobRecord | ChannelPublishJobRecord[])
      if (job) return job
    }
    return null
  }

  async updatePublishTaskGuarded(input: {
    id: string
    fromStatuses: string[]
    data: Record<string, unknown>
  }): Promise<ChannelPublishTaskRecord | null> {
    for (const status of input.fromStatuses) {
      const updated = await this.updateChannelPublishTasks({
        selector: { id: input.id, status },
        data: input.data,
      } as never)
      const task = firstRow(updated as unknown as ChannelPublishTaskRecord | ChannelPublishTaskRecord[])
      if (task) return task
    }
    return null
  }

  async findOutboxByIdempotencyKey(key: string): Promise<ChannelOutboxRecord | null> {
    if (!key) return null
    const [item] = await this.listChannelOutboxes({ idempotency_key: key }, { take: 1 })
    return (item as unknown as ChannelOutboxRecord) ?? null
  }

  async updateOutboxGuarded(input: {
    id: string
    fromStatuses: string[]
    data: Record<string, unknown>
  }): Promise<ChannelOutboxRecord | null> {
    for (const status of input.fromStatuses) {
      const updated = await this.updateChannelOutboxes({
        selector: { id: input.id, status },
        data: input.data,
      } as never)
      const item = firstRow(updated as unknown as ChannelOutboxRecord | ChannelOutboxRecord[])
      if (item) return item
    }
    return null
  }

  async findWebhookInboxByEvent(
    channelCode: string,
    eventId: string
  ): Promise<ChannelWebhookInboxRecord | null> {
    if (!channelCode || !eventId) return null
    const [item] = await this.listChannelWebhookInboxes(
      { channel_code: channelCode, event_id: eventId },
      { take: 1 }
    )
    return (item as unknown as ChannelWebhookInboxRecord) ?? null
  }

  // -------------------------------------------------------------------------
  // 渠道库存同步状态（Task 6）
  // -------------------------------------------------------------------------

  async findChannelStockSyncState(
    channelAccountId: string,
    variantId: string
  ): Promise<ChannelStockSyncStateRecord | null> {
    if (!channelAccountId || !variantId) return null
    const [row] = await this.listChannelStockSyncStates(
      { channel_account_id: channelAccountId, variant_id: variantId },
      { take: 1 }
    )
    return (row as unknown as ChannelStockSyncStateRecord) ?? null
  }

  async upsertChannelStockSyncState(input: {
    channelAccountId: string
    variantId: string
    data: Record<string, unknown>
  }): Promise<ChannelStockSyncStateRecord> {
    const existing = await this.findChannelStockSyncState(input.channelAccountId, input.variantId)
    if (existing) {
      const updated = await this.updateChannelStockSyncStates({
        id: existing.id,
        ...input.data,
      } as never)
      return firstRow(updated as unknown as ChannelStockSyncStateRecord | ChannelStockSyncStateRecord[]) as ChannelStockSyncStateRecord
    }
    try {
      const created = await this.createChannelStockSyncStates({
        channel_account_id: input.channelAccountId,
        variant_id: input.variantId,
        last_pushed_qty: null,
        last_pushed_version: 0,
        platform_reported_qty: null,
        status: "PENDING",
        last_error: null,
        last_pushed_at: null,
        last_reported_at: null,
        ...input.data,
      } as never)
      return created as unknown as ChannelStockSyncStateRecord
    } catch (error) {
      const raced = await this.findChannelStockSyncState(input.channelAccountId, input.variantId)
      if (raced) {
        const updated = await this.updateChannelStockSyncStates({
          id: raced.id,
          ...input.data,
        } as never)
        return firstRow(updated as unknown as ChannelStockSyncStateRecord | ChannelStockSyncStateRecord[]) as ChannelStockSyncStateRecord
      }
      throw error
    }
  }
}

export default ChannelHubModuleService
