import { createHash, createHmac, timingSafeEqual } from "crypto"
import {
  ADAPTER_KEYS,
  type AdapterResult,
  type ChannelAdapter,
  type ChannelListingSnapshot,
  type ParsedChannelEvent,
  type PublishTaskInput,
  type RawWebhookRequest,
  type StockPushInput,
  type StockPushResult,
  type ValidationResult,
  type WebhookVerification,
} from "./types"

/**
 * 渠道适配器注册表与实现（契约 §9）：
 * - self-site：自营站，本地 Medusa 商品/变体与 Sales Channel 校验，不调用外部 HTTP；
 * - park：园区平台占位，未配置或未实现真实调用时返回失败，不伪造成功；
 * - mock：仅非生产/测试使用的确定性适配器。
 * 未知 adapterKey 必须抛错，不能默认返回成功。
 */

export interface QueryGraphInput {
  entity: string
  fields: string[]
  filters?: Record<string, unknown>
  pagination?: Record<string, unknown>
}

export interface QueryGraphResult {
  data: Array<Record<string, unknown>>
}

export type QueryGraphFn = (input: QueryGraphInput) => Promise<QueryGraphResult>

export interface AdapterDependencies {
  queryGraph?: QueryGraphFn
  env?: Record<string, string | undefined>
  nodeEnv?: string
  now?: () => Date
  /** 可注入 fetch 便于单测模拟园区平台响应；默认使用全局 fetch */
  fetchImpl?: typeof fetch
  /** 园区平台接口超时（毫秒），默认 10000 */
  timeoutMs?: number
}

export class UnknownAdapterError extends Error {
  readonly key: string
  constructor(key: string) {
    super(`未知渠道适配器: ${key || "(empty)"}`)
    this.name = "UnknownAdapterError"
    this.key = key
  }
}

function envOf(deps: AdapterDependencies): Record<string, string | undefined> {
  return deps.env ?? process.env
}

function nowIso(deps: AdapterDependencies): string {
  return (deps.now ? deps.now() : new Date()).toISOString()
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function metadataOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

// ---------------------------------------------------------------------------
// self-site（自营站）
// ---------------------------------------------------------------------------

export function createSelfSiteAdapter(deps: AdapterDependencies = {}): ChannelAdapter {
  const validateListing = async (snapshot: ChannelListingSnapshot): Promise<ValidationResult> => {
    const errors: ValidationResult["errors"] = []
    if (!textValue(snapshot?.variantId)) {
      errors.push({ field: "variantId", message: "variantId 必填" })
    }
    if (!textValue(snapshot?.productId)) {
      errors.push({ field: "productId", message: "productId 必填" })
    }
    if (!textValue(snapshot?.externalSku)) {
      errors.push({ field: "externalSku", message: "externalSku 必填" })
    }
    if (!textValue(snapshot?.ofbizProductId)) {
      errors.push({ field: "ofbizProductId", message: "ofbizProductId 必填" })
    }
    if (errors.length) return { ok: false, errors }
    if (!deps.queryGraph) {
      return {
        ok: false,
        errors: [{ field: "adapter", message: "self-site 适配器缺少 query.graph 依赖" }],
      }
    }
    const queryGraph = deps.queryGraph

    const variantId = textValue(snapshot.variantId)
    const productId = textValue(snapshot.productId)
    const ofbizProductId = textValue(snapshot.ofbizProductId)
    const externalSku = textValue(snapshot.externalSku)

    let variant: Record<string, unknown> | undefined
    try {
      const { data } = await queryGraph({
        entity: "variant",
        fields: ["id", "product_id", "sku", "metadata"],
        filters: { id: variantId },
      })
      variant = data?.[0]
    } catch (error) {
      return {
        ok: false,
        errors: [
          {
            field: "adapter",
            message: `self-site 查询变体失败: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      }
    }
    if (!variant) {
      errors.push({ field: "variantId", message: `Medusa 变体不存在: ${variantId}` })
    } else {
      const variantProductId = textValue(variant.product_id)
      if (variantProductId && variantProductId !== productId) {
        errors.push({ field: "productId", message: "productId 与变体归属的商品不一致" })
      }
      const variantMeta = metadataOf(variant.metadata)
      const metaSku = textValue(variantMeta.external_sku)
      if (metaSku && metaSku !== externalSku) {
        errors.push({
          field: "externalSku",
          message: `externalSku 与变体 metadata.external_sku 不一致（metadata=${metaSku}）`,
        })
      }
    }

    let product: Record<string, unknown> | undefined
    try {
      const { data } = await queryGraph({
        entity: "product",
        fields: ["id", "title", "metadata"],
        filters: { id: productId },
      })
      product = data?.[0]
    } catch (error) {
      return {
        ok: false,
        errors: [
          {
            field: "adapter",
            message: `self-site 查询商品失败: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      }
    }
    if (!product) {
      errors.push({ field: "productId", message: `Medusa 商品不存在: ${productId}` })
    } else {
      const productMeta = metadataOf(product.metadata)
      const metaOfbiz = textValue(productMeta.ofbiz_product_id)
      if (!metaOfbiz) {
        errors.push({
          field: "ofbizProductId",
          message: "Medusa 商品 metadata 缺少 ofbiz_product_id",
        })
      } else if (metaOfbiz !== ofbizProductId) {
        errors.push({
          field: "ofbizProductId",
          message: `ofbizProductId 与商品 metadata 不一致（metadata=${metaOfbiz}）`,
        })
      }
    }

    return {
      ok: errors.length === 0,
      errors,
      details: {
        adapter: "self-site",
        productTitle: product ? textValue(product.title) : null,
        variantSku: variant ? textValue(variant.sku) : null,
      },
    }
  }

  return {
    key: "self-site",
    validateListing,
    async publishListing(input: PublishTaskInput): Promise<AdapterResult> {
      // Task 2 最小实现：校验商品/变体与 Sales Channel 关联后返回本地投影结果；
      // 真正的展示覆盖写入与 Sales Channel 绑定由 Task 3 发布编排完善。
      const validation = await validateListing(input.listing)
      if (!validation.ok) {
        return {
          ok: false,
          rejected: false,
          errorCode: 42242,
          errorMessage: validation.errors.map((item) => item.message).join("；"),
        }
      }
      const salesChannelId = textValue(input.channelAccount.salesChannelId)
      const queryGraph = deps.queryGraph
      if (salesChannelId && queryGraph) {
        try {
          const { data } = await queryGraph({
            entity: "product",
            fields: ["id", "sales_channels.id"],
            filters: { id: input.listing.productId },
          })
          const channels = (data?.[0]?.sales_channels ?? []) as Array<{ id?: string }>
          if (!channels.some((item) => item?.id === salesChannelId)) {
            return {
              ok: false,
              rejected: false,
              errorCode: 50203,
              errorMessage: `商品未关联自营站 Sales Channel: ${salesChannelId}`,
            }
          }
        } catch (error) {
          return {
            ok: false,
            rejected: false,
            errorCode: 50203,
            errorMessage: `self-site 校验 Sales Channel 关联失败: ${
              error instanceof Error ? error.message : String(error)
            }`,
          }
        }
      }
      return {
        ok: true,
        externalProductId: input.listing.externalProductId ?? input.listing.productId,
        externalTaskId: null,
        externalStatus: {
          adapter: "self-site",
          salesChannelId: salesChannelId || null,
          syncedAt: nowIso(deps),
        },
      }
    },
    async unpublishListing(input: PublishTaskInput): Promise<AdapterResult> {
      return {
        ok: true,
        externalProductId: input.listing.externalProductId ?? null,
        externalStatus: {
          adapter: "self-site",
          unpublished: true,
          unpublishedAt: nowIso(deps),
        },
      }
    },
    async pushStock(input: StockPushInput): Promise<StockPushResult> {
      if (!Number.isFinite(input.qty) || input.qty < 0) {
        return { ok: false, errorMessage: "qty 必须为 >=0 的有限数字" }
      }
      // 自营站库存由 OFBiz 快照实时投影，不调用外部 HTTP
      return {
        ok: true,
        pushedQty: input.qty,
        version: input.version,
        externalStatus: { adapter: "self-site", localProjection: true },
      }
    },
    async verifyWebhook(): Promise<WebhookVerification> {
      return { valid: false, reason: "self-site 不接收外部回调" }
    },
    async parseWebhook(): Promise<ParsedChannelEvent> {
      throw new Error("self-site 不接收外部回调")
    },
  }
}

// ---------------------------------------------------------------------------
// park（园区平台占位）
// ---------------------------------------------------------------------------

function parkNotConfiguredMessage(env: Record<string, string | undefined>): string {
  if (!textValue(env.CHANNEL_PARK_API_BASE)) {
    return "园区平台适配器未配置（缺少 CHANNEL_PARK_API_BASE），不伪造外部成功"
  }
  return "园区平台适配器未配置，不伪造外部成功"
}

function headerValue(headers: RawWebhookRequest["headers"], names: string[]): string {
  const lower = new Map<string, string>()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (typeof value === "string") lower.set(key.toLowerCase(), value)
    else if (Array.isArray(value) && value.length) lower.set(key.toLowerCase(), String(value[0]))
  }
  for (const name of names) {
    const found = lower.get(name.toLowerCase())
    if (found) return found.trim()
  }
  return ""
}

interface ParkEndpointConfig {
  base: string
  token: string
}

/**
 * 园区平台接口配置解析：优先按 credentialsRef 前缀读取环境变量
 * （如 credentialsRef=CHANNEL_PARK_ → CHANNEL_PARK_API_BASE / CHANNEL_PARK_API_TOKEN），
 * 缺省回退 CHANNEL_PARK_API_BASE / CHANNEL_PARK_API_TOKEN；不读取任何明文 config。
 */
function resolveParkEndpoint(
  env: Record<string, string | undefined>,
  credentialsRef: string | null | undefined
): ParkEndpointConfig | null {
  const ref = textValue(credentialsRef)
  const baseCandidates: string[] = []
  const tokenCandidates: string[] = []
  if (ref) {
    baseCandidates.push(`${ref}API_BASE`, `${ref}BASE`)
    tokenCandidates.push(`${ref}API_TOKEN`, `${ref}TOKEN`)
  }
  baseCandidates.push("CHANNEL_PARK_API_BASE")
  tokenCandidates.push("CHANNEL_PARK_API_TOKEN")
  let base = ""
  for (const key of baseCandidates) {
    const value = textValue(env[key])
    if (value) {
      base = value
      break
    }
  }
  if (!base) return null
  if (!/^https?:\/\//i.test(base)) return null
  let token = ""
  for (const key of tokenCandidates) {
    const value = textValue(env[key])
    if (value) {
      token = value
      break
    }
  }
  return { base: base.replace(/\/+$/, ""), token }
}

interface ParkHttpResult {
  ok: boolean
  status: number
  body: Record<string, unknown> | null
  raw: string
}

type ParkCallOutcome =
  | { kind: "ok"; result: ParkHttpResult }
  | { kind: "not_configured" }
  | { kind: "unreachable"; message: string }

async function parkRequest(
  deps: AdapterDependencies,
  endpoint: ParkEndpointConfig,
  method: "POST" | "GET",
  path: string,
  payload?: Record<string, unknown>
): Promise<ParkCallOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const timeoutMs =
    typeof deps.timeoutMs === "number" && deps.timeoutMs > 0
      ? deps.timeoutMs
      : Number(textValue(envOf(deps).CHANNEL_PARK_TIMEOUT_MS)) > 0
        ? Number(textValue(envOf(deps).CHANNEL_PARK_TIMEOUT_MS))
        : 10000
  const url = `${endpoint.base}${path}`
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  }
  if (endpoint.token) headers.Authorization = `Bearer ${endpoint.token}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: controller.signal,
    })
    const raw = await response.text()
    let body: Record<string, unknown> | null = null
    try {
      const parsed = raw ? JSON.parse(raw) : null
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>
      }
    } catch {
      body = null
    }
    return { kind: "ok", result: { ok: response.ok, status: response.status, body, raw } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      kind: "unreachable",
      message: `园区平台接口不可达（${url}）: ${message}`,
    }
  } finally {
    clearTimeout(timer)
  }
}

function parkErrorMessage(result: ParkHttpResult, fallback: string): string {
  const fromBody =
    textValue(result.body?.message) ||
    textValue(result.body?.error) ||
    textValue(result.body?.errorMessage)
  return fromBody || `${fallback}（HTTP ${result.status}）`
}

function parkExternalId(body: Record<string, unknown> | null, camel: string, snake: string): string | null {
  const value = body?.[camel] ?? body?.[snake]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export function createParkAdapter(deps: AdapterDependencies = {}): ChannelAdapter {
  const env = envOf(deps)
  const endpointFor = (credentialsRef?: string | null) => resolveParkEndpoint(env, credentialsRef)

  return {
    key: "park",
    async validateListing(snapshot: ChannelListingSnapshot): Promise<ValidationResult> {
      const endpoint = endpointFor(null)
      if (!endpoint) {
        return { ok: false, errors: [{ field: "adapter", message: parkNotConfiguredMessage(env) }] }
      }
      const outcome = await parkRequest(deps, endpoint, "POST", "/listings/validate", {
        channelCode: snapshot.channelCode,
        platformType: snapshot.platformType,
        listing: {
          productId: snapshot.productId,
          variantId: snapshot.variantId,
          ofbizProductId: snapshot.ofbizProductId,
          externalSku: snapshot.externalSku,
          categoryPath: snapshot.categoryPath,
          titleOverride: snapshot.titleOverride,
          descriptionOverride: snapshot.descriptionOverride,
          mediaOverride: snapshot.mediaOverride,
          attributeOverrides: snapshot.attributeOverrides,
          priceOverride: snapshot.priceOverride,
          listingVersion: snapshot.listingVersion,
        },
      })
      if (outcome.kind === "not_configured") {
        return { ok: false, errors: [{ field: "adapter", message: parkNotConfiguredMessage(env) }] }
      }
      if (outcome.kind === "unreachable") {
        return { ok: false, errors: [{ field: "adapter", message: outcome.message }] }
      }
      const { result } = outcome
      const body = result.body
      if (result.ok && (body?.ok === true || body?.valid === true)) {
        const details =
          body && typeof body.details === "object" && body.details !== null && !Array.isArray(body.details)
            ? (body.details as Record<string, unknown>)
            : undefined
        return { ok: true, errors: [], details }
      }
      const rawErrors = Array.isArray(body?.errors) ? (body.errors as unknown[]) : []
      const errors: ValidationResult["errors"] = []
      for (const item of rawErrors) {
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>
          errors.push({
            field: textValue(record.field) || "adapter",
            message: textValue(record.message) || "园区平台预检失败",
          })
        } else if (typeof item === "string" && item.trim()) {
          errors.push({ field: "adapter", message: item.trim() })
        }
      }
      if (errors.length === 0) {
        errors.push({
          field: "adapter",
          message: parkErrorMessage(result, "园区平台预检失败"),
        })
      }
      return { ok: false, errors }
    },
    async publishListing(input: PublishTaskInput): Promise<AdapterResult> {
      const endpoint = endpointFor(input.channelAccount?.credentialsRef)
      if (!endpoint) {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: parkNotConfiguredMessage(env) }
      }
      const outcome = await parkRequest(deps, endpoint, "POST", "/listings/publish", {
        channelCode: input.channelAccount.code,
        action: input.action,
        idempotencyKey: input.idempotencyKey,
        jobId: input.jobId ?? null,
        taskId: input.taskId ?? null,
        listing: {
          productId: input.listing.productId,
          variantId: input.listing.variantId,
          ofbizProductId: input.listing.ofbizProductId,
          externalSku: input.listing.externalSku,
          externalProductId: input.listing.externalProductId ?? null,
          categoryPath: input.listing.categoryPath,
          titleOverride: input.listing.titleOverride,
          descriptionOverride: input.listing.descriptionOverride,
          mediaOverride: input.listing.mediaOverride,
          attributeOverrides: input.listing.attributeOverrides,
          priceOverride: input.listing.priceOverride,
          listingVersion: input.listing.listingVersion,
        },
      })
      if (outcome.kind === "not_configured") {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: parkNotConfiguredMessage(env) }
      }
      if (outcome.kind === "unreachable") {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: outcome.message }
      }
      const { result } = outcome
      const body = result.body
      if (result.ok && body?.ok !== false) {
        const externalStatus =
          body && typeof body.externalStatus === "object" && body.externalStatus !== null
            ? (body.externalStatus as Record<string, unknown>)
            : body
        return {
          ok: true,
          externalProductId:
            parkExternalId(body, "externalProductId", "external_product_id") ??
            input.listing.externalProductId ??
            null,
          externalTaskId: parkExternalId(body, "externalTaskId", "external_task_id") ?? null,
          externalStatus: externalStatus ?? null,
        }
      }
      const rejected = body?.rejected === true || result.status === 422
      return {
        ok: false,
        rejected,
        errorCode: 50203,
        errorMessage: parkErrorMessage(result, "园区平台发布失败"),
        externalTaskId: parkExternalId(body, "externalTaskId", "external_task_id"),
        externalStatus: body,
      }
    },
    async unpublishListing(input: PublishTaskInput): Promise<AdapterResult> {
      const endpoint = endpointFor(input.channelAccount?.credentialsRef)
      if (!endpoint) {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: parkNotConfiguredMessage(env) }
      }
      const outcome = await parkRequest(deps, endpoint, "POST", "/listings/unpublish", {
        channelCode: input.channelAccount.code,
        action: input.action,
        idempotencyKey: input.idempotencyKey,
        listing: {
          variantId: input.listing.variantId,
          externalSku: input.listing.externalSku,
          externalProductId: input.listing.externalProductId ?? null,
        },
      })
      if (outcome.kind === "not_configured") {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: parkNotConfiguredMessage(env) }
      }
      if (outcome.kind === "unreachable") {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: outcome.message }
      }
      const { result } = outcome
      const body = result.body
      if (result.ok && body?.ok !== false) {
        return {
          ok: true,
          externalProductId: input.listing.externalProductId ?? null,
          externalTaskId: parkExternalId(body, "externalTaskId", "external_task_id"),
          externalStatus: body ?? { unpublished: true },
        }
      }
      return {
        ok: false,
        rejected: body?.rejected === true || result.status === 422,
        errorCode: 50203,
        errorMessage: parkErrorMessage(result, "园区平台下架失败"),
        externalStatus: body,
      }
    },
    async pushStock(input: StockPushInput): Promise<StockPushResult> {
      const endpoint = endpointFor(input.channelAccount.credentialsRef)
      if (!endpoint) {
        return { ok: false, errorMessage: parkNotConfiguredMessage(env) }
      }
      const outcome = await parkRequest(deps, endpoint, "POST", "/stock/push", {
        channelCode: input.channelAccount.code,
        variantId: input.variantId,
        qty: input.qty,
        version: input.version,
      })
      if (outcome.kind === "not_configured") {
        return { ok: false, errorMessage: parkNotConfiguredMessage(env) }
      }
      if (outcome.kind === "unreachable") {
        return { ok: false, errorMessage: outcome.message }
      }
      const { result } = outcome
      const body = result.body
      if (result.ok && body?.ok !== false) {
        const pushed = Number(body?.pushedQty ?? body?.pushed_qty ?? input.qty)
        const version = Number(body?.version ?? input.version)
        return {
          ok: true,
          pushedQty: Number.isFinite(pushed) ? pushed : input.qty,
          version: Number.isFinite(version) ? version : input.version,
          externalStatus: body ?? null,
        }
      }
      return { ok: false, errorMessage: parkErrorMessage(result, "园区平台库存推送失败") }
    },
    async verifyWebhook(input: RawWebhookRequest): Promise<WebhookVerification> {
      const secret =
        textValue(env.CHANNEL_PARK_WEBHOOK_SECRET) || textValue(env.OFBIZ_WEBHOOK_SECRET)
      if (!secret) {
        return {
          valid: false,
          reason: "园区平台 webhook 共享密钥未配置（CHANNEL_PARK_WEBHOOK_SECRET/OFBIZ_WEBHOOK_SECRET）",
        }
      }
      const signature = headerValue(input.headers, [
        "x-park-signature",
        "x-channel-signature",
        "x-sofbiz-signature",
        "x-signature",
      ])
      if (!signature) return { valid: false, reason: "缺少 webhook 签名头" }
      const rawBody = Buffer.isBuffer(input.rawBody)
        ? input.rawBody
        : Buffer.from(String(input.rawBody ?? ""), "utf8")
      const expected = createHmac("sha256", secret).update(rawBody).digest("hex")
      const provided = signature.replace(/^sha256=/i, "").trim().toLowerCase()
      const expectedBuf = Buffer.from(expected, "utf8")
      const providedBuf = Buffer.from(provided, "utf8")
      if (expectedBuf.length !== providedBuf.length) {
        return { valid: false, reason: "webhook 签名不匹配" }
      }
      return timingSafeEqual(expectedBuf, providedBuf)
        ? { valid: true }
        : { valid: false, reason: "webhook 签名不匹配" }
    },
    async parseWebhook(input: RawWebhookRequest): Promise<ParsedChannelEvent> {
      const raw = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString("utf8") : String(input.rawBody ?? "")
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw new Error("园区平台 webhook body 不是合法 JSON")
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("园区平台 webhook body 必须为 JSON 对象")
      }
      const payload = parsed as Record<string, unknown>
      const eventId =
        textValue(payload.eventId) ||
        textValue(payload.id) ||
        `sha256:${createHash("sha256").update(raw).digest("hex")}`
      const eventType = textValue(payload.eventType) || textValue(payload.type) || "unknown"
      return { eventId, eventType, payload }
    },
  }
}

// ---------------------------------------------------------------------------
// mock（仅非生产/测试）
// ---------------------------------------------------------------------------

function isProductionEnv(deps: AdapterDependencies): boolean {
  const nodeEnv = deps.nodeEnv ?? process.env.NODE_ENV ?? "development"
  if (nodeEnv !== "production") return false
  return textValue(envOf(deps).CHANNEL_MOCK_ALLOW_PRODUCTION) !== "true"
}

const MOCK_PRODUCTION_MESSAGE = "mock 适配器仅允许在非生产/测试环境使用"

export function createMockAdapter(deps: AdapterDependencies = {}): ChannelAdapter {
  return {
    key: "mock",
    async validateListing(snapshot: ChannelListingSnapshot): Promise<ValidationResult> {
      if (isProductionEnv(deps)) {
        return { ok: false, errors: [{ field: "adapter", message: MOCK_PRODUCTION_MESSAGE }] }
      }
      const config = metadataOf(snapshot?.channelConfig)
      if (config.mockValidate === false) {
        const message = textValue(config.mockError) || "mock 模拟预检失败"
        return { ok: false, errors: [{ field: "mock", message }] }
      }
      return { ok: true, errors: [], details: { adapter: "mock", deterministic: true } }
    },
    async publishListing(input: PublishTaskInput): Promise<AdapterResult> {
      if (isProductionEnv(deps)) {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: MOCK_PRODUCTION_MESSAGE }
      }
      const config = metadataOf(input.channelAccount?.config)
      const outcome = textValue(config.mockPublish) || "success"
      const customError = textValue(config.mockError)
      if (outcome === "rejected") {
        return {
          ok: false,
          rejected: true,
          errorCode: 50203,
          errorMessage: customError || "mock 模拟平台审核拒绝",
        }
      }
      if (outcome === "failed" || outcome === "timeout") {
        return {
          ok: false,
          rejected: false,
          errorCode: 50203,
          errorMessage:
            customError || (outcome === "timeout" ? "mock 模拟适配器超时" : "mock 模拟适配器失败"),
        }
      }
      const hash = createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 12)
      return {
        ok: true,
        externalProductId: `mock_${input.listing.variantId}`,
        externalTaskId: `mocktask_${hash}`,
        externalStatus: { adapter: "mock", mock: true, outcome: "success" },
      }
    },
    async unpublishListing(input: PublishTaskInput): Promise<AdapterResult> {
      if (isProductionEnv(deps)) {
        return { ok: false, rejected: false, errorCode: 50203, errorMessage: MOCK_PRODUCTION_MESSAGE }
      }
      const config = metadataOf(input.channelAccount?.config)
      if (textValue(config.mockUnpublish) === "failed") {
        return {
          ok: false,
          rejected: false,
          errorCode: 50203,
          errorMessage: textValue(config.mockError) || "mock 模拟下架失败",
        }
      }
      return {
        ok: true,
        externalProductId: input.listing.externalProductId ?? null,
        externalStatus: { adapter: "mock", mock: true, unpublished: true },
      }
    },
    async pushStock(input: StockPushInput): Promise<StockPushResult> {
      if (isProductionEnv(deps)) {
        return { ok: false, errorMessage: MOCK_PRODUCTION_MESSAGE }
      }
      const config = metadataOf(input.channelAccount?.config)
      if (textValue(config.mockStock) === "failed") {
        return { ok: false, errorMessage: textValue(config.mockError) || "mock 模拟库存推送失败" }
      }
      return {
        ok: true,
        pushedQty: input.qty,
        version: input.version,
        externalStatus: { adapter: "mock", mock: true },
      }
    },
    async verifyWebhook(): Promise<WebhookVerification> {
      if (isProductionEnv(deps)) return { valid: false, reason: MOCK_PRODUCTION_MESSAGE }
      return { valid: true }
    },
    async parseWebhook(input: RawWebhookRequest): Promise<ParsedChannelEvent> {
      const raw = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString("utf8") : String(input.rawBody ?? "")
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw new Error("mock webhook body 不是合法 JSON")
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("mock webhook body 必须为 JSON 对象")
      }
      const payload = parsed as Record<string, unknown>
      const eventId =
        textValue(payload.eventId) ||
        textValue(payload.id) ||
        `mock-${createHash("sha256").update(raw).digest("hex").slice(0, 16)}`
      const eventType = textValue(payload.eventType) || textValue(payload.type) || "mock.event"
      return { eventId, eventType, payload }
    },
  }
}

// ---------------------------------------------------------------------------
// 注册表
// ---------------------------------------------------------------------------

export function createAdapterRegistry(deps: AdapterDependencies = {}): Record<string, ChannelAdapter> {
  return {
    "self-site": createSelfSiteAdapter(deps),
    park: createParkAdapter(deps),
    mock: createMockAdapter(deps),
  }
}

export function isRegisteredAdapterKey(adapterKey: unknown): boolean {
  return typeof adapterKey === "string" && (ADAPTER_KEYS as readonly string[]).includes(adapterKey)
}

/** 按 adapterKey 解析适配器；未知 key 抛 UnknownAdapterError，不默认返回成功 */
export function resolveAdapter(adapterKey: string, deps: AdapterDependencies = {}): ChannelAdapter {
  const registry = createAdapterRegistry(deps)
  const adapter = typeof adapterKey === "string" ? registry[adapterKey] : undefined
  if (!adapter) throw new UnknownAdapterError(String(adapterKey ?? ""))
  return adapter
}
