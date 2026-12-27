import { randomUUID } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../modules/channel-hub"
import {
  bodyObject,
  headerValue,
  isUniqueViolation,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../lib/channel-hub/http"
import {
  buildRequestFingerprint,
  outboxJobCreatedKey,
  sameRequestFingerprint,
  validatePublishJobRequest,
  type PublishJobRequest,
} from "../../../../../lib/channel-hub/publish"
import { enqueueOutbox } from "../../../../../lib/channel-hub/publish-engine"
import { enforceChannelStoreScope } from "../../../../../lib/authz"
import { planPublishTasks } from "../../../../../lib/channel-hub/rules"
import type {
  ChannelAccountRecord,
  ChannelHubServiceLike,
  ChannelListingRecord,
  ChannelPublishTaskRecord,
} from "../../../../../lib/channel-hub/types"

/**
 * A8: POST /admin/channels/publish/jobs
 * 创建一键发布批次：支持 channelAccountIds/channelCodes + listingIds/productIds/variantIds + action。
 * - 缺范围/参数非法 42241；
 * - 同 idempotency_key 同请求返回已存在 job（200，idempotentReplay=true），不同请求 40901；
 * - 无匹配 Listing 时创建 FAILED job 并说明原因（不 500）；
 * - 创建成功后写入 Outbox 事件 `publish.job.created`，由 A11 显式驱动处理器执行。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const rawBody = bodyObject(req)
  const authContext = (req as unknown as { auth_context?: { actor_id?: string } }).auth_context
  const validation = validatePublishJobRequest(rawBody, {
    headerIdempotencyKey: headerValue(req, "idempotency-key"),
    requestedBy: authContext?.actor_id ?? null,
  })
  if (!validation.ok) {
    sendChannelError(res, 422, validation.code, validation.message, { errors: validation.errors })
    return
  }
  const request: PublishJobRequest = validation.value
  const idempotencyKey = request.idempotencyKey ?? `pub_${randomUUID()}`
  const now = new Date()

  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike

    // 解析渠道范围
    let selectedAccounts: ChannelAccountRecord[] | null = null
    if (request.channelAccountIds || request.channelCodes) {
      const map = new Map<string, ChannelAccountRecord>()
      for (const id of request.channelAccountIds ?? []) {
        const account = await service.findChannelAccountById(id)
        if (account) {
          const scope = await enforceChannelStoreScope(req, account)
          if (!scope.allowed) {
            sendChannelError(res, scope.statusCode, scope.code, scope.message)
            return
          }
          map.set(account.id, account)
        }
      }
      for (const code of request.channelCodes ?? []) {
        const account = await service.findChannelAccountByCode(code)
        if (account) {
          const scope = await enforceChannelStoreScope(req, account)
          if (!scope.allowed) {
            sendChannelError(res, scope.statusCode, scope.code, scope.message)
            return
          }
          map.set(account.id, account)
        }
      }
      selectedAccounts = [...map.values()]
    }

    // 解析目标 Listing（按提供的 selector 取交集，再按渠道范围过滤）
    let candidateListings: ChannelListingRecord[] | null = null
    if (request.listingIds) {
      const found: ChannelListingRecord[] = []
      for (const listingId of request.listingIds) {
        const listing = await service.findChannelListingById(listingId)
        if (listing) found.push(listing)
      }
      candidateListings = found
    }
    if (request.variantIds) {
      const found: ChannelListingRecord[] = []
      for (const variantId of request.variantIds) {
        const rows = await service.listChannelListings({ variant_id: variantId }, { take: 500 })
        found.push(...rows)
      }
      candidateListings = intersectListings(candidateListings, found)
    }
    if (request.productIds) {
      const found: ChannelListingRecord[] = []
      for (const productId of request.productIds) {
        const rows = await service.listChannelListings({ product_id: productId }, { take: 500 })
        found.push(...rows)
      }
      candidateListings = intersectListings(candidateListings, found)
    }
    let listings = candidateListings ?? []
    if (selectedAccounts) {
      const allowed = new Set(selectedAccounts.map((account) => account.id))
      listings = listings.filter((listing) => allowed.has(listing.channel_account_id))
    }
    const uniqueListings = dedupeListings(listings)

    const accountById = new Map<string, ChannelAccountRecord>()
    for (const account of selectedAccounts ?? []) accountById.set(account.id, account)
    for (const listing of uniqueListings) {
      if (!accountById.has(listing.channel_account_id)) {
        const account = await service.findChannelAccountById(listing.channel_account_id)
        if (account) {
          const scope = await enforceChannelStoreScope(req, account)
          if (!scope.allowed) {
            sendChannelError(res, scope.statusCode, scope.code, scope.message)
            return
          }
          accountById.set(account.id, account)
        }
      }
    }
    const channelAccounts = uniqueListings
      .map((listing) => accountById.get(listing.channel_account_id))
      .filter((item): item is ChannelAccountRecord => Boolean(item))

    let resolvedAccountId: string | null = null
    if (selectedAccounts && selectedAccounts.length === 1) {
      resolvedAccountId = selectedAccounts[0].id
    }

    // 幂等重放 / 同键不同体冲突
    const existing = await service.findChannelPublishJobByIdempotencyKey(idempotencyKey)
    if (existing) {
      const existingTasks = await service.listChannelPublishTasks(
        { job_id: existing.id },
        { order: { idempotency_key: "ASC" } }
      )
      const replay = await handleExistingJob(service, existing, existingTasks, {
        action: request.action,
        scope: request.scope,
        channelAccountId: resolvedAccountId,
        listingIds: uniqueListings.map((item) => item.id),
      })
      if (!replay) {
        sendChannelError(res, 409, 40901, `idempotencyKey 已被不同请求使用: ${idempotencyKey}`)
        return
      }
      res.status(200).json({ job: existing, tasks: existingTasks, idempotentReplay: true })
      return
    }

    const planListings = uniqueListings.map((listing) => ({
      id: listing.id,
      channelAccountId: listing.channel_account_id,
      variantId: listing.variant_id,
      productId: listing.product_id,
      listingVersion: listing.listing_version,
      status: listing.status,
    }))
    const planAccounts = [...accountById.values()].map((account) => ({
      id: account.id,
      code: account.code,
      status: account.status,
      adapterKey: account.adapter_key,
    }))
    const preview = planPublishTasks({
      jobAction: request.action,
      listings: planListings,
      channelAccounts: planAccounts,
    })

    const totalPreview = preview.tasks.length + preview.skipped.length
    const scope = request.scope

    const job = await service.createChannelPublishJobs({
      channel_account_id: resolvedAccountId,
      action: request.action,
      scope,
      status: preview.failed ? "FAILED" : "PENDING",
      idempotency_key: idempotencyKey,
      total_count: preview.failed ? preview.skipped.length : totalPreview,
      succeeded_count: 0,
      failed_count: preview.failed ? preview.skipped.length : 0,
      requested_by: request.requestedBy,
      error_summary: preview.failed ? preview.message : null,
      started_at: null,
      finished_at: preview.failed ? now : null,
    })

    const plan = preview.failed
      ? preview
      : planPublishTasks({
          jobId: job.id,
          jobAction: request.action,
          listings: planListings,
          channelAccounts: planAccounts,
        })

    const createdTasks: ChannelPublishTaskRecord[] = []
    for (const planned of plan.tasks) {
      const task = await service.createChannelPublishTasks({
        job_id: job.id,
        listing_id: planned.listingId,
        channel_account_id: planned.channelAccountId,
        action: planned.action,
        status: "PENDING",
        attempt_count: 0,
        listing_version: planned.listingVersion,
        idempotency_key: planned.idempotencyKey,
        external_task_id: null,
        request_payload: null,
        response_payload: null,
        last_error: null,
        next_retry_at: null,
      })
      createdTasks.push(task)
    }
    for (const planned of plan.skipped) {
      const task = await service.createChannelPublishTasks({
        job_id: job.id,
        listing_id: planned.listingId,
        channel_account_id: planned.channelAccountId || "unknown",
        action: planned.action,
        status: "SKIPPED",
        attempt_count: 0,
        listing_version: planned.listingVersion,
        idempotency_key: planned.idempotencyKey,
        external_task_id: null,
        request_payload: null,
        response_payload: null,
        last_error: planned.skipReason ?? "跳过",
        next_retry_at: null,
      })
      createdTasks.push(task)
    }

    let outboxId: string | null = null
    if (!plan.failed) {
      const outbox = await enqueueOutbox(service, {
        aggregateType: "publish.job",
        aggregateId: job.id,
        eventType: "publish.job.created",
        payload: {
          jobId: job.id,
          action: request.action,
          channelAccountId: resolvedAccountId,
        },
        idempotencyKey: outboxJobCreatedKey(job.id),
        availableAt: now,
      })
      outboxId = outbox.outbox.id
    }

    const finalJob = await service.findChannelPublishJobById(job.id)
    res.status(201).json({
      job: finalJob ?? job,
      tasks: createdTasks,
      outboxId,
      idempotentReplay: false,
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      // 并发同 idempotency_key：回查并视为幂等重放
      try {
        const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
        const existing = await service.findChannelPublishJobByIdempotencyKey(idempotencyKey)
        if (existing) {
          const tasks = await service.listChannelPublishTasks(
            { job_id: existing.id },
            { order: { idempotency_key: "ASC" } }
          )
          res.status(200).json({ job: existing, tasks, idempotentReplay: true })
          return
        }
      } catch {
        // fall through to generic 409
      }
      sendChannelError(res, 409, 40901, `idempotencyKey 并发冲突: ${idempotencyKey}`)
      return
    }
    sendChannelUnexpected(res, "admin.channels.publish.jobs.create", error)
  }
}

function dedupeListings(listings: ChannelListingRecord[]): ChannelListingRecord[] {
  const map = new Map<string, ChannelListingRecord>()
  for (const listing of listings) {
    if (listing && typeof listing.id === "string") map.set(listing.id, listing)
  }
  return [...map.values()]
}

function intersectListings(
  base: ChannelListingRecord[] | null,
  incoming: ChannelListingRecord[]
): ChannelListingRecord[] {
  const incomingMap = new Map(dedupeListings(incoming).map((item) => [item.id, item]))
  if (base === null) return [...incomingMap.values()]
  return dedupeListings(base).filter((item) => incomingMap.has(item.id))
}

async function handleExistingJob(
  service: ChannelHubServiceLike,
  existing: { id: string; action: string; scope: string; channel_account_id: string | null; created_at: Date | string },
  existingTasks: ChannelPublishTaskRecord[],
  request: { action: string; scope: string; channelAccountId: string | null; listingIds: string[] }
): Promise<boolean> {
  const existingFingerprint = buildRequestFingerprint({
    action: existing.action,
    scope: existing.scope,
    channelAccountId: existing.channel_account_id,
    listingIds: existingTasks.map((task) => task.listing_id),
  })
  const incomingFingerprint = buildRequestFingerprint({
    action: request.action,
    scope: request.scope,
    channelAccountId: request.channelAccountId,
    listingIds: request.listingIds,
  })
  if (sameRequestFingerprint(existingFingerprint, incomingFingerprint)) return true
  // 刚创建但子任务尚未落库的并发窗口：视为重放，避免误报冲突
  if (existingTasks.length === 0) {
    const created = new Date(existing.created_at).getTime()
    if (Number.isFinite(created) && Date.now() - created < 15000) {
      return true
    }
  }
  // 首次请求解析出的 listing 集合为空（job FAILED 无任务）时，仅按动作/范围比对
  if (existingTasks.length === 0 && request.listingIds.length === 0) {
    return existing.action === request.action && existing.scope === request.scope
  }
  return false
}
