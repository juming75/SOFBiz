import { createHash } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { pushAfterSalesCase } from "../../../../lib/erp-after-sales-sync"
import { resolveAfterSalesRouting } from "../../../../lib/order-store-splits"
import { M3StoreResolutionError } from "../../../../lib/m3-multi-store"

const TYPES = new Set(["return", "refund", "exchange", "quality_dispute"])

interface OrderSnapshot {
  id: string
  email?: string | null
  customer_id?: string | null
  currency_code?: string | null
}

interface IntegrationLike {
  createAfterSalesCase(input: Record<string, unknown>): Promise<{ record: { id: string }; created: boolean }>
  listErpAfterSalesCases(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown[]>
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const orderId = stringValue(req.query.order_id)
  const email = stringValue(req.query.customer_email)
  const authCustomerId = stringValue((req as unknown as { auth_context?: { actor_id?: unknown } }).auth_context?.actor_id)

  if (!authCustomerId && (!orderId || !email)) {
    res.status(403).json({ code: 40302, message: "客户登录态或订单号+订单邮箱用于归属校验" })
    return
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  let order: OrderSnapshot | null = null
  if (orderId) {
    const { data } = await query.graph({
      entity: "order",
      fields: ["id", "email", "customer_id"],
      filters: { id: orderId },
    })
    order = (data?.[0] ?? null) as OrderSnapshot | null
    if (!order) {
      res.status(404).json({ code: 40401, message: `订单不存在: ${orderId}` })
      return
    }
  }

  const emailMatches = !!order && !!email && order.email?.toLowerCase() === email.toLowerCase()
  const ownerMatches = !!authCustomerId && !!order?.customer_id && authCustomerId === order.customer_id
  const filter: Record<string, unknown> = {}
  if (authCustomerId && !orderId) {
    filter.customer_id = authCustomerId
  } else if (ownerMatches) {
    filter.customer_id = authCustomerId
    if (orderId) filter.order_id = orderId
  } else if (emailMatches && orderId) {
    filter.order_id = orderId
    filter.customer_email = email
  } else {
    res.status(403).json({ code: 40302, message: "需要客户登录态，或提供与订单一致的 customer_email" })
    return
  }

  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as unknown as IntegrationLike
  const items = await service.listErpAfterSalesCases(filter, {
    order: { created_at: "DESC" },
    take: 100,
  })
  res.json({ items, count: items.length })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const orderId = stringValue(body.order_id)
  const type = stringValue(body.type)
  if (!orderId) {
    res.status(400).json({ code: 40001, message: "缺少 order_id" })
    return
  }
  if (!type || !TYPES.has(type)) {
    res.status(400).json({ code: 40001, message: "type 必须为 return/refund/exchange/quality_dispute" })
    return
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "email", "customer_id", "currency_code"],
    filters: { id: orderId },
  })
  const order = (data?.[0] ?? null) as OrderSnapshot | null
  if (!order) {
    res.status(404).json({ code: 40401, message: `订单不存在: ${orderId}` })
    return
  }

  const authCustomerId = stringValue((req as unknown as { auth_context?: { actor_id?: unknown } }).auth_context?.actor_id)
  const bodyEmail = stringValue(body.customer_email)
  const emailMatches = !!bodyEmail && !!order.email && bodyEmail.toLowerCase() === order.email.toLowerCase()
  const ownerMatches = !!authCustomerId && !!order.customer_id && authCustomerId === order.customer_id
  if (!ownerMatches && !emailMatches) {
    res.status(403).json({ code: 40302, message: "需要客户登录态，或提供与订单一致的 customer_email" })
    return
  }

  const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : []
  const requestedAmount = stringValue(body.requested_amount)
  const reasonCode = stringValue(body.reason_code)
  const reason = stringValue(body.reason)
  const description = stringValue(body.description)
  const suppliedKey = stringValue(body.idempotency_key)
  const idempotencyKey =
    suppliedKey ||
    [
      orderId,
      type,
      requestedAmount ?? "",
      reasonCode ?? "",
      createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 24),
    ].join(":")

  let routing: Awaited<ReturnType<typeof resolveAfterSalesRouting>>
  try {
    routing = await resolveAfterSalesRouting(
      req.scope,
      orderId,
      items,
      stringValue(body.store_code) ?? stringValue(body.storeCode)
    )
  } catch (error) {
    if (error instanceof M3StoreResolutionError) {
      const status = error.code === "cross_store_after_sales" ? 400 : 400
      res.status(status).json({ code: 40002, error_code: error.code, message: error.message })
      return
    }
    throw error
  }

  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as unknown as IntegrationLike
  const { record, created } = await service.createAfterSalesCase({
    order_id: orderId,
    channel_order_id: routing.channelOrderId,
    type,
    reason_code: reasonCode,
    reason,
    description,
    items,
    requested_amount: requestedAmount,
    currency_code: stringValue(body.currency_code) ?? order.currency_code ?? "CNY",
    customer_id: ownerMatches ? authCustomerId : (order.customer_id ?? authCustomerId ?? null),
    customer_email: bodyEmail ?? order.email ?? null,
    idempotency_key: idempotencyKey,
    payload: {
      user_agent: req.headers["user-agent"] ?? null,
      store_code: routing.storeCode,
      split_channel_order_id: routing.channelOrderId,
    },
  })

  let syncError: string | null = null
  try {
    await pushAfterSalesCase(req.scope, record.id)
  } catch (error) {
    syncError = error instanceof Error ? error.message : String(error)
  }

  res.status(created ? 201 : 200).json({
    case_id: record.id,
    id: record.id,
    created,
    sync_status: syncError ? "failed" : "synced",
    sync_error: syncError,
  })
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim()
  return null
}
