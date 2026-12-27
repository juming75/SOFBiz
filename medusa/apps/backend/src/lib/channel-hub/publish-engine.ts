import {
  resolveAdapter,
  type AdapterDependencies,
  type QueryGraphFn,
} from "./adapters"
import {
  MAX_OUTBOX_ATTEMPTS,
  autoPublishJobKey,
  outboxJobCreatedKey,
  summarizePublishTasks,
  truncateError,
} from "./publish"
import {
  accountToSnapshot,
  listingToSnapshot,
  type AdapterResult,
  type ChannelAccountRecord,
  type ChannelHubServiceLike,
  type ChannelListingRecord,
  type ChannelOutboxRecord,
  type ChannelPublishJobRecord,
  type ChannelPublishTaskRecord,
} from "./types"
import { validateListingSnapshot } from "./validation"
import { deriveTaskIdempotencyKey } from "./rules"

/**
 * 发布编排处理器（Task 3）：Outbox 消费、发布 Job/Task 执行与适配器调用。
 * 只通过 channel-hub 服务读写模块表；外部调用仅在适配器内发生，失败保留错误不伪造成功。
 */

export interface PublishEngineDeps extends AdapterDependencies {
  /** Medusa product/variant 查询（self-site 适配器使用） */
  queryGraph?: QueryGraphFn
}

export interface ExecuteJobResult {
  jobId: string
  status?: string
  skipped?: string
  total?: number
  succeeded?: number
  failed?: number
  errorSummary?: string | null
}

function errorText(error: unknown): string {
  return truncateError(error)
}

function sanitizeAdapterResult(result: AdapterResult): Record<string, unknown> {
  return {
    ok: Boolean(result?.ok),
    rejected: Boolean(result?.rejected),
    externalProductId: result?.externalProductId ?? null,
    externalTaskId: result?.externalTaskId ?? null,
    externalStatus: result?.externalStatus ?? null,
    errorCode: result?.errorCode ?? null,
    errorMessage: result?.errorMessage ? truncateError(result.errorMessage, 1000) : null,
  }
}

function listingStatusAllowsAction(action: string, status: string): string | null {
  if (action === "PUBLISH") {
    if (status === "READY") return null
    if (status === "ONLINE") return "Listing 已在线，无需重复发布（请使用 UPDATE 或 REPUBLISH）"
    return `Listing 当前状态 ${status} 不允许 PUBLISH（需先通过预检进入 READY）`
  }
  if (action === "UPDATE") {
    if (status === "ONLINE") return null
    return `Listing 当前状态 ${status} 不允许 UPDATE（仅 ONLINE 可更新发布）`
  }
  if (action === "REPUBLISH") {
    if (status === "READY" || status === "OFFLINE" || status === "ONLINE") return null
    return `Listing 当前状态 ${status} 不允许 REPUBLISH`
  }
  if (action === "UNPUBLISH") {
    if (status === "ONLINE") return null
    return `Listing 当前状态 ${status} 不允许 UNPUBLISH（仅 ONLINE 可下架）`
  }
  return `未知发布动作: ${action}`
}

/**
 * 幂等写入 Outbox 事件：同 idempotency_key 已存在时返回已有记录，不重复写入。
 * 唯一索引冲突（并发）时回查一次，仍失败则抛出。
 */
export async function enqueueOutbox(
  service: ChannelHubServiceLike,
  input: {
    aggregateType: string
    aggregateId: string
    eventType: string
    payload: Record<string, unknown>
    idempotencyKey: string
    availableAt?: Date
  }
): Promise<{ outbox: ChannelOutboxRecord; created: boolean }> {
  const existing = await service.findOutboxByIdempotencyKey(input.idempotencyKey)
  if (existing) return { outbox: existing, created: false }
  try {
    const outbox = await service.createChannelOutboxes({
      aggregate_type: input.aggregateType,
      aggregate_id: input.aggregateId,
      event_type: input.eventType,
      payload: input.payload,
      status: "PENDING",
      attempts: 0,
      idempotency_key: input.idempotencyKey,
      available_at: input.availableAt ?? new Date(),
      locked_at: null,
      processed_at: null,
      last_error: null,
    })
    return { outbox, created: true }
  } catch (error) {
    const again = await service.findOutboxByIdempotencyKey(input.idempotencyKey)
    if (again) return { outbox: again, created: false }
    throw error
  }
}

async function runPublishTask(
  service: ChannelHubServiceLike,
  task: ChannelPublishTaskRecord,
  deps: PublishEngineDeps
): Promise<void> {
  const now = deps.now ? deps.now() : new Date()
  const attemptCount = Number(task.attempt_count ?? 0) + 1

  const account: ChannelAccountRecord | null = await service.findChannelAccountById(
    task.channel_account_id
  )
  const listing: ChannelListingRecord | null = await service.findChannelListingById(
    task.listing_id,
    task.channel_account_id
  )
  if (!account || !listing) {
    await service.updateChannelPublishTasks({
      id: task.id,
      status: "FAILED",
      attempt_count: attemptCount,
      last_error: !account ? "渠道档案不存在，无法执行发布任务" : "渠道 Listing 不存在，无法执行发布任务",
      next_retry_at: null,
    })
    return
  }

  if (listing.listing_version !== task.listing_version) {
    await service.updateChannelPublishTasks({
      id: task.id,
      status: "SKIPPED",
      attempt_count: attemptCount,
      last_error: `Listing 版本已变更（当前 ${listing.listing_version}，任务 ${task.listing_version}），旧版本任务跳过`,
      next_retry_at: null,
    })
    return
  }
  if (account.status === "DISABLED") {
    await service.updateChannelPublishTasks({
      id: task.id,
      status: "SKIPPED",
      attempt_count: attemptCount,
      last_error: "渠道已禁用（DISABLED），跳过发布任务",
      next_retry_at: null,
    })
    return
  }

  const action = task.action
  const snapshot = listingToSnapshot(listing, account)
  const accountSnapshot = accountToSnapshot(account)
  const requestPayload = {
    jobId: task.job_id,
    taskId: task.id,
    action,
    idempotencyKey: task.idempotency_key,
    channelCode: account.code,
    adapterKey: account.adapter_key,
    listingId: listing.id,
    listingVersion: task.listing_version,
    productId: listing.product_id,
    variantId: listing.variant_id,
    ofbizProductId: listing.ofbiz_product_id,
    externalSku: listing.external_sku,
    externalProductId: listing.external_product_id,
  }

  // 预检：状态机前置条件 + Listing 快照校验；失败置 REJECTED 且不调用适配器
  let precheckError: string | null = null
  if (action !== "UNPUBLISH") {
    const statusError = listingStatusAllowsAction(action, listing.status)
    if (statusError) {
      precheckError = statusError
    } else {
      const localResult = validateListingSnapshot(snapshot, account.config)
      if (!localResult.ok) {
        precheckError = localResult.errors.map((item) => item.message).join("；")
      }
    }
  } else {
    const statusError = listingStatusAllowsAction(action, listing.status)
    if (statusError) precheckError = statusError
  }

  if (precheckError) {
    await service.updateChannelPublishTasks({
      id: task.id,
      status: "REJECTED",
      attempt_count: attemptCount,
      request_payload: requestPayload,
      response_payload: { rejectedBy: "PRECHECK", message: truncateError(precheckError) },
      last_error: truncateError(precheckError),
      next_retry_at: null,
    })
    await service.updateChannelListings({
      id: listing.id,
      status: listing.status === "ONLINE" ? "ONLINE" : "REJECTED",
      last_error: truncateError(precheckError),
    })
    return
  }

  // 进入 SUBMITTING：记录请求快照（不含任何密钥）
  await service.updateChannelPublishTasks({
    id: task.id,
    status: "SUBMITTING",
    attempt_count: attemptCount,
    request_payload: requestPayload,
    last_error: null,
    next_retry_at: null,
  })
  const previousListingStatus = listing.status
  if (action !== "UNPUBLISH") {
    await service.updateChannelListings({
      id: listing.id,
      status: "SUBMITTING",
    })
  }

  let result: AdapterResult
  try {
    const adapter = resolveAdapter(account.adapter_key, {
      queryGraph: deps.queryGraph,
      env: deps.env,
      nodeEnv: deps.nodeEnv,
      now: deps.now,
    })
    const input = {
      jobId: task.job_id,
      taskId: task.id,
      action: action as "PUBLISH" | "UPDATE" | "UNPUBLISH" | "REPUBLISH",
      idempotencyKey: task.idempotency_key,
      channelAccount: accountSnapshot,
      listing: snapshot,
    }
    result =
      action === "UNPUBLISH"
        ? await adapter.unpublishListing(input)
        : await adapter.publishListing(input)
  } catch (error) {
    result = {
      ok: false,
      rejected: false,
      errorCode: 50203,
      errorMessage: `渠道适配器调用失败: ${errorText(error)}`,
    }
  }

  const responsePayload = sanitizeAdapterResult(result)
  if (result.ok) {
    await service.updateChannelPublishTasks({
      id: task.id,
      status: "SUCCEEDED",
      external_task_id: result.externalTaskId ?? null,
      response_payload: responsePayload,
      last_error: null,
      next_retry_at: null,
    })
    if (action === "UNPUBLISH") {
      await service.updateChannelListings({
        id: listing.id,
        status: "OFFLINE",
        external_status: result.externalStatus ?? listing.external_status,
        last_synced_at: now,
        last_error: null,
      })
    } else {
      await service.updateChannelListings({
        id: listing.id,
        status: "ONLINE",
        external_product_id: result.externalProductId ?? listing.external_product_id,
        last_published_version: task.listing_version,
        published_at: now,
        last_synced_at: now,
        last_error: null,
        external_status: result.externalStatus ?? null,
      })
    }
    return
  }

  const rejected = Boolean(result.rejected)
  const message = truncateError(result.errorMessage || "渠道适配器发布失败")
  await service.updateChannelPublishTasks({
    id: task.id,
    status: rejected ? "REJECTED" : "FAILED",
    external_task_id: result.externalTaskId ?? null,
    response_payload: responsePayload,
    last_error: message,
    next_retry_at: null,
  })
  // 失败绝不置 ONLINE：恢复调用前状态（若原本 ONLINE 则保留 ONLINE 并记录错误）
  await service.updateChannelListings({
    id: listing.id,
    status: rejected ? "REJECTED" : previousListingStatus,
    last_error: message,
  })
}

/**
 * 执行一个发布批次：原子 claim PENDING→RUNNING，逐个执行 PENDING 子任务，汇总 Job 状态。
 * 已终态（SUCCEEDED/CANCELLED/PARTIAL/FAILED）的 Job 不会被重复执行。
 */
export async function executePublishJob(
  service: ChannelHubServiceLike,
  jobId: string,
  deps: PublishEngineDeps = {}
): Promise<ExecuteJobResult> {
  const now = deps.now ? deps.now() : new Date()
  const job: ChannelPublishJobRecord | null = await service.findChannelPublishJobById(jobId)
  if (!job) return { jobId, skipped: "not_found" }

  const claimed = await service.updatePublishJobGuarded({
    id: job.id,
    fromStatuses: ["PENDING"],
    data: {
      status: "RUNNING",
      started_at: job.started_at ?? now,
      error_summary: null,
      finished_at: null,
    },
  })
  if (!claimed) {
    return { jobId, skipped: `status_${job.status}`, status: job.status }
  }

  const tasks = await service.listChannelPublishTasks(
    { job_id: job.id },
    { order: { idempotency_key: "ASC" } }
  )
  for (const task of tasks) {
    if (task.status !== "PENDING") continue
    try {
      await runPublishTask(service, task, deps)
    } catch (error) {
      // 子任务异常不中断批次：记录 FAILED，等待重试
      await service.updateChannelPublishTasks({
        id: task.id,
        status: "FAILED",
        attempt_count: Number(task.attempt_count ?? 0) + 1,
        last_error: truncateError(error),
        next_retry_at: null,
      })
    }
  }

  const allTasks = await service.listChannelPublishTasks(
    { job_id: job.id },
    { order: { idempotency_key: "ASC" } }
  )
  const summary = summarizePublishTasks(allTasks)
  await service.updateChannelPublishJobs({
    id: job.id,
    status: summary.status,
    total_count: summary.total,
    succeeded_count: summary.succeeded,
    failed_count: summary.failed,
    error_summary: summary.errorSummary,
    finished_at: now,
  })
  return {
    jobId: job.id,
    status: summary.status,
    total: summary.total,
    succeeded: summary.succeeded,
    failed: summary.failed,
    errorSummary: summary.errorSummary,
  }
}

async function handleListingUpdatedEvent(
  service: ChannelHubServiceLike,
  outbox: ChannelOutboxRecord,
  deps: PublishEngineDeps
): Promise<Record<string, unknown>> {
  const payload = (outbox.payload ?? {}) as Record<string, unknown>
  const listingId = typeof payload.listingId === "string" ? payload.listingId : outbox.aggregate_id
  const channelAccountId =
    typeof payload.channelAccountId === "string" ? payload.channelAccountId : ""
  const listingVersion = Number(payload.listingVersion)
  const account = await service.findChannelAccountById(channelAccountId)
  if (!account) throw new Error(`渠道档案不存在: ${channelAccountId}`)
  const listing = await service.findChannelListingById(listingId, channelAccountId)
  if (!listing) throw new Error(`渠道 Listing 不存在: ${listingId}`)

  const config = (account.config ?? {}) as Record<string, unknown>
  if (config.autoPublishUpdates !== true) {
    return { autoPublish: false, reason: "autoPublishUpdates=false，不自动推送外部平台" }
  }
  if (!Number.isInteger(listingVersion) || listing.listing_version !== listingVersion) {
    return { autoPublish: false, reason: "Listing 版本已变化，跳过自动更新发布" }
  }
  if (account.status !== "ACTIVE") {
    return { autoPublish: false, reason: "渠道已禁用，跳过自动更新发布" }
  }

  const idempotencyKey = autoPublishJobKey(listing.id, listingVersion)
  let job = await service.findChannelPublishJobByIdempotencyKey(idempotencyKey)
  let created = false
  if (!job) {
    job = await service.createChannelPublishJobs({
      channel_account_id: account.id,
      action: "UPDATE",
      scope: "VARIANT",
      status: "PENDING",
      idempotency_key: idempotencyKey,
      total_count: 1,
      succeeded_count: 0,
      failed_count: 0,
      requested_by: "system:auto-publish",
      error_summary: null,
      started_at: null,
      finished_at: null,
    })
    created = true
    await service.createChannelPublishTasks({
      job_id: job.id,
      listing_id: listing.id,
      channel_account_id: account.id,
      action: "UPDATE",
      status: "PENDING",
      attempt_count: 0,
      listing_version: listing.listing_version,
      idempotency_key: deriveTaskIdempotencyKey({
        jobId: job.id,
        listingId: listing.id,
        action: "UPDATE",
        listingVersion: listing.listing_version,
      }),
      external_task_id: null,
      request_payload: null,
      response_payload: null,
      last_error: null,
      next_retry_at: null,
    })
  }
  const result = await executePublishJob(service, job.id, deps)
  return { autoPublish: true, jobCreated: created, ...result }
}

async function dispatchOutboxEvent(
  service: ChannelHubServiceLike,
  outbox: ChannelOutboxRecord,
  deps: PublishEngineDeps
): Promise<Record<string, unknown>> {
  const payload = (outbox.payload ?? {}) as Record<string, unknown>
  switch (outbox.event_type) {
    case "publish.job.created":
    case "publish.job.retry": {
      const jobId = typeof payload.jobId === "string" ? payload.jobId : outbox.aggregate_id
      const result = await executePublishJob(service, jobId, deps)
      return result as unknown as Record<string, unknown>
    }
    case "listing.updated":
      return handleListingUpdatedEvent(service, outbox, deps)
    case "allocation.changed":
      return { acknowledged: true }
    default:
      throw new Error(`未知 Outbox 事件类型: ${outbox.event_type}`)
  }
}

export interface OutboxProcessItemResult {
  outboxId: string
  eventType: string
  status: "DONE" | "FAILED" | "DEAD" | "SKIPPED"
  attempts?: number
  detail?: Record<string, unknown>
  error?: string
}

export interface OutboxProcessSummary {
  scanned: number
  processed: number
  done: number
  failed: number
  dead: number
  skipped: number
  results: OutboxProcessItemResult[]
}

/**
 * 显式驱动 Outbox 处理器（A11）：claim PENDING/FAILED 事件 → 分发 → DONE/FAILED/DEAD。
 * attempts 达到 MAX_OUTBOX_ATTEMPTS 转 DEAD 死信（仍可通过 GET 查询）。
 */
export async function processOutboxBatch(
  service: ChannelHubServiceLike,
  deps: PublishEngineDeps = {},
  options: { limit?: number } = {}
): Promise<OutboxProcessSummary> {
  const now = deps.now ? deps.now() : new Date()
  const limit = Math.min(Math.max(Math.floor(Number(options.limit ?? 20)) || 20, 1), 100)

  const pending = await service.listChannelOutboxes(
    { status: "PENDING" },
    { take: limit, order: { created_at: "ASC" } }
  )
  const remaining = limit - pending.length
  const failed =
    remaining > 0
      ? await service.listChannelOutboxes(
          { status: "FAILED" },
          { take: remaining, order: { created_at: "ASC" } }
        )
      : []
  const candidates = [...pending, ...failed]
    .filter((item) => {
      if (!item.available_at) return true
      const available = new Date(item.available_at)
      return Number.isNaN(available.getTime()) || available.getTime() <= now.getTime()
    })
    .slice(0, limit)

  const summary: OutboxProcessSummary = {
    scanned: candidates.length,
    processed: 0,
    done: 0,
    failed: 0,
    dead: 0,
    skipped: 0,
    results: [],
  }

  for (const item of candidates) {
    const claimed = await service.updateOutboxGuarded({
      id: item.id,
      fromStatuses: [item.status],
      data: { status: "PROCESSING", locked_at: now },
    })
    if (!claimed) {
      summary.skipped += 1
      summary.results.push({
        outboxId: item.id,
        eventType: item.event_type,
        status: "SKIPPED",
      })
      continue
    }
    const attempts = Number(item.attempts ?? 0) + 1
    try {
      const detail = await dispatchOutboxEvent(service, claimed, deps)
      await service.updateChannelOutboxes({
        id: item.id,
        status: "DONE",
        attempts,
        processed_at: now,
        locked_at: null,
        last_error: null,
      })
      summary.processed += 1
      summary.done += 1
      summary.results.push({
        outboxId: item.id,
        eventType: item.event_type,
        status: "DONE",
        attempts,
        detail,
      })
    } catch (error) {
      const message = truncateError(error)
      const dead = attempts >= MAX_OUTBOX_ATTEMPTS
      await service.updateChannelOutboxes({
        id: item.id,
        status: dead ? "DEAD" : "FAILED",
        attempts,
        locked_at: null,
        last_error: message,
      })
      summary.processed += 1
      if (dead) summary.dead += 1
      else summary.failed += 1
      summary.results.push({
        outboxId: item.id,
        eventType: item.event_type,
        status: dead ? "DEAD" : "FAILED",
        attempts,
        error: message,
      })
    }
  }
  return summary
}
