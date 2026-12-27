import {
  CHANNEL_CODE_MAX_LENGTH,
  CHANNEL_CODE_PATTERN,
  PUBLISH_ACTIONS,
  PUBLISH_SCOPES,
  type PublishAction,
  type PublishJobStatus,
  type PublishScope,
} from "./types"

/**
 * 发布编排纯规则（Task 3）：A8 请求校验、任务汇总状态机、幂等请求指纹与 Outbox 键。
 * 不依赖数据库/容器/网络，便于单测。
 */

export const PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH = 200
export const MAX_PUBLISH_TARGETS = 200
export const MAX_OUTBOX_ATTEMPTS = 5

export interface PublishJobRequest {
  action: PublishAction
  scope: PublishScope
  channelAccountIds: string[] | null
  channelCodes: string[] | null
  listingIds: string[] | null
  productIds: string[] | null
  variantIds: string[] | null
  idempotencyKey: string | null
  requestedBy: string | null
}

export interface PublishRequestValidationError {
  ok: false
  code: 42241
  message: string
  errors: Array<{ field: string; message: string }>
}

export type PublishRequestValidationResult =
  | { ok: true; value: PublishJobRequest }
  | PublishRequestValidationError

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasControlChars(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value)
}

function readArray(
  body: Record<string, unknown>,
  camel: string,
  snake: string,
  errors: Array<{ field: string; message: string }>
): string[] | null {
  const hasCamel = Object.prototype.hasOwnProperty.call(body, camel)
  const hasSnake = Object.prototype.hasOwnProperty.call(body, snake)
  if (!hasCamel && !hasSnake) return null
  const value = hasCamel ? body[camel] : body[snake]
  if (!Array.isArray(value)) {
    errors.push({ field: camel, message: `${camel} 必须为字符串数组` })
    return null
  }
  if (value.length > MAX_PUBLISH_TARGETS) {
    errors.push({ field: camel, message: `${camel} 最多 ${MAX_PUBLISH_TARGETS} 项` })
    return null
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || item.trim().length > 128 || hasControlChars(item)) {
      errors.push({ field: camel, message: `${camel} 每一项必须为 1-128 位非空字符串` })
      return null
    }
    const trimmed = item.trim()
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
  }
  if (out.length === 0) {
    errors.push({ field: camel, message: `${camel} 不能为空数组` })
    return null
  }
  return out
}

function normalizeIdempotencyKey(
  body: Record<string, unknown>,
  headerKey: string | undefined,
  errors: Array<{ field: string; message: string }>
): string | null {
  const camel = body.idempotencyKey
  const snake = body.idempotency_key
  let bodyKey: string | null = null
  for (const raw of [camel, snake]) {
    if (raw === undefined || raw === null) continue
    if (typeof raw !== "string" || !raw.trim()) {
      errors.push({ field: "idempotencyKey", message: "idempotencyKey 必须为非空字符串" })
      return null
    }
    const trimmed = raw.trim()
    if (trimmed.length > PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH || hasControlChars(trimmed)) {
      errors.push({
        field: "idempotencyKey",
        message: `idempotencyKey 长度不能超过 ${PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH} 且不能包含控制字符`,
      })
      return null
    }
    if (bodyKey && bodyKey !== trimmed) {
      errors.push({ field: "idempotencyKey", message: "idempotencyKey 与 idempotency_key 不一致" })
      return null
    }
    bodyKey = trimmed
  }
  const header = headerKey && headerKey.trim() ? headerKey.trim() : null
  if (header && (header.length > PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH || hasControlChars(header))) {
    errors.push({ field: "Idempotency-Key", message: "Idempotency-Key 非法" })
    return null
  }
  if (bodyKey && header && bodyKey !== header) {
    errors.push({ field: "Idempotency-Key", message: "Idempotency-Key 与 body idempotencyKey 不一致" })
    return null
  }
  return bodyKey ?? header
}

export function validatePublishJobRequest(
  body: unknown,
  options: { headerIdempotencyKey?: string; requestedBy?: string | null } = {}
): PublishRequestValidationResult {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      code: 42241,
      message: "请求体必须是 JSON 对象",
      errors: [{ field: "body", message: "请求体必须是 JSON 对象" }],
    }
  }
  const errors: Array<{ field: string; message: string }> = []

  const actionRaw = body.action
  if (typeof actionRaw !== "string" || !(PUBLISH_ACTIONS as readonly string[]).includes(actionRaw)) {
    errors.push({ field: "action", message: `action 必须为 ${PUBLISH_ACTIONS.join("/")}` })
  }
  const action = actionRaw as PublishAction

  const listingIds = readArray(body, "listingIds", "listing_ids", errors)
  const productIds = readArray(body, "productIds", "product_ids", errors)
  const variantIds = readArray(body, "variantIds", "variant_ids", errors)
  const channelAccountIds = readArray(body, "channelAccountIds", "channel_account_ids", errors)
  const channelCodesRaw = readArray(body, "channelCodes", "channel_codes", errors)

  let channelCodes: string[] | null = null
  if (channelCodesRaw) {
    channelCodes = []
    for (const raw of channelCodesRaw) {
      const code = raw.toUpperCase()
      if (code.length > CHANNEL_CODE_MAX_LENGTH || !CHANNEL_CODE_PATTERN.test(code)) {
        errors.push({
          field: "channelCodes",
          message: `channelCodes 含非法渠道短码: ${raw}`,
        })
        break
      }
      if (!channelCodes.includes(code)) channelCodes.push(code)
    }
  }

  const hasTarget =
    (listingIds && listingIds.length > 0) ||
    (productIds && productIds.length > 0) ||
    (variantIds && variantIds.length > 0)
  if (!hasTarget) {
    errors.push({
      field: "scope",
      message: "缺少发布范围：必须提供 listingIds、productIds 或 variantIds 之一",
    })
  }

  let scope: PublishScope
  if (body.scope !== undefined && body.scope !== null) {
    if (typeof body.scope !== "string" || !(PUBLISH_SCOPES as readonly string[]).includes(body.scope)) {
      errors.push({ field: "scope", message: `scope 必须为 ${PUBLISH_SCOPES.join("/")}` })
      scope = "BATCH"
    } else {
      scope = body.scope as PublishScope
    }
  } else {
    const targetCount = (listingIds?.length ?? 0) + (variantIds?.length ?? 0) + (productIds?.length ?? 0)
    if (productIds && productIds.length > 0 && !listingIds && !variantIds) scope = "PRODUCT"
    else if (targetCount === 1) scope = "VARIANT"
    else scope = "BATCH"
  }

  const idempotencyKey = normalizeIdempotencyKey(body, options.headerIdempotencyKey, errors)
  const requestedBy =
    typeof options.requestedBy === "string" && options.requestedBy.trim()
      ? options.requestedBy.trim()
      : null

  if (errors.length) {
    return {
      ok: false,
      code: 42241,
      message: errors.map((item) => item.message).join("；"),
      errors,
    }
  }
  return {
    ok: true,
    value: {
      action,
      scope,
      channelAccountIds,
      channelCodes,
      listingIds,
      productIds,
      variantIds,
      idempotencyKey,
      requestedBy,
    },
  }
}

export interface PublishTaskSummaryInput {
  status: string
  last_error?: string | null
}

export interface PublishTaskSummary {
  total: number
  succeeded: number
  failed: number
  skipped: number
  pending: number
  status: PublishJobStatus
  errorSummary: string | null
}

/**
 * 由子任务状态汇总 Job 状态（§7 状态机）：
 * - 仍有 PENDING/SUBMITTING → RUNNING；
 * - 全部成功（允许存在 SKIPPED）→ SUCCEEDED；
 * - 部分成功部分失败 → PARTIAL；全部失败 → FAILED；
 * - 空任务或全部 SKIPPED → FAILED（不伪装成功）。
 */
export function summarizePublishTasks(tasks: PublishTaskSummaryInput[]): PublishTaskSummary {
  const list = Array.isArray(tasks) ? tasks : []
  let succeeded = 0
  let failed = 0
  let skipped = 0
  let pending = 0
  const errors: string[] = []
  for (const task of list) {
    const status = task?.status
    if (status === "SUCCEEDED") succeeded += 1
    else if (status === "FAILED" || status === "REJECTED") {
      failed += 1
      if (task.last_error && !errors.includes(task.last_error)) errors.push(task.last_error)
    } else if (status === "SKIPPED") {
      skipped += 1
      if (task.last_error && !errors.includes(task.last_error)) errors.push(task.last_error)
    } else if (status === "PENDING" || status === "SUBMITTING") pending += 1
    else failed += 1
  }
  let status: PublishJobStatus
  if (pending > 0) status = "RUNNING"
  else if (failed === 0 && succeeded > 0) status = "SUCCEEDED"
  else if (succeeded > 0 && failed > 0) status = "PARTIAL"
  else if (failed > 0) status = "FAILED"
  else status = "FAILED"

  let errorSummary: string | null = null
  if (status !== "SUCCEEDED") {
    const text = errors.slice(0, 5).join("；")
    errorSummary = text.length > 1000 ? `${text.slice(0, 1000)}…` : text || "发布任务未成功"
  }
  return { total: list.length, succeeded, failed, skipped, pending, status, errorSummary }
}

/** 相同 request 判定：用于同 idempotency_key 不同请求返回 40901 */
export interface PublishRequestFingerprint {
  action: string
  scope: string
  channelAccountId: string | null
  listingIds: string
}

export function buildRequestFingerprint(input: {
  action: string
  scope: string
  channelAccountId: string | null
  listingIds: string[]
}): PublishRequestFingerprint {
  return {
    action: input.action,
    scope: input.scope,
    channelAccountId: input.channelAccountId ?? null,
    listingIds: [...new Set(input.listingIds)].sort().join(","),
  }
}

export function sameRequestFingerprint(
  a: PublishRequestFingerprint,
  b: PublishRequestFingerprint
): boolean {
  return (
    a.action === b.action &&
    a.scope === b.scope &&
    (a.channelAccountId ?? null) === (b.channelAccountId ?? null) &&
    a.listingIds === b.listingIds
  )
}

export function outboxJobCreatedKey(jobId: string): string {
  return `publish.job.created:${jobId}`
}

export function outboxJobRetryKey(jobId: string, sequence: string | number): string {
  return `publish.job.retry:${jobId}:${sequence}`
}

export function outboxListingUpdatedKey(listingId: string, listingVersion: number): string {
  return `listing.updated:${listingId}:v${listingVersion}`
}

export function autoPublishJobKey(listingId: string, listingVersion: number): string {
  return `auto:listing:${listingId}:v${listingVersion}`
}

export function truncateError(message: unknown, max = 1000): string {
  const text = typeof message === "string" ? message : message instanceof Error ? message.message : String(message ?? "")
  const normalized = text || "未知错误"
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized
}
