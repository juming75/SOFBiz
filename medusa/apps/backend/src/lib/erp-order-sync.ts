import { createHash } from "crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import type { ErpOrderCreateRequest, ErpOrderCreateResponse } from "../modules/ofbiz-adapter/types"

interface OrderItemLike {
  id: string
  title?: string | null
  variant_id?: string | null
  product_id?: string | null
  quantity?: number | null
  unit_price?: number | string | null
  metadata?: Record<string, unknown> | null
}

interface OrderAddressLike {
  first_name?: string | null
  last_name?: string | null
  address_1?: string | null
  address_2?: string | null
  city?: string | null
  province?: string | null
  postal_code?: string | null
  country_code?: string | null
  phone?: string | null
}

interface OrderLike {
  id: string
  email?: string | null
  customer_id?: string | null
  currency_code?: string | null
  created_at?: string | Date | null
  metadata?: Record<string, unknown> | null
  subtotal?: number | string | null
  discount_total?: number | string | null
  shipping_total?: number | string | null
  tax_total?: number | string | null
  total?: number | string | null
  items?: OrderItemLike[] | null
  shipping_address?: OrderAddressLike | null
}

interface ProductLike {
  id: string
  metadata?: Record<string, unknown> | null
  variants?: Array<{ id: string }> | null
}

interface OrderSyncRecord {
  id: string
  order_id: string
  channel_order_id: string
  ofbiz_order_id?: string | null
  status: "pending" | "synced" | "failed"
  attempts: number
  idempotency_key: string
}

interface ErpIntegrationServiceLike {
  recordOrderSync(input: {
    order_id: string
    channel_order_id: string
    idempotency_key?: string
  }): Promise<{ record: OrderSyncRecord; created: boolean }>
  updateErpOrderSyncs(input: Record<string, unknown>): Promise<unknown>
}

interface AdapterLike {
  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse>
}

export interface EnsureOrderResult {
  orderId: string
  reused: boolean
  syncRecordId?: string
}

/** OFBiz externalId 列宽 varchar(20)：Medusa 长 ID 使用确定性短键。 */
export function toOfbizChannelOrderId(orderId: string): string {
  return toOfbizExternalId("M", orderId)
}

export function toOfbizLineExternalId(lineId: string): string {
  return toOfbizExternalId("L", lineId)
}

function toOfbizExternalId(prefix: string, value: string): string {
  if (value.length <= 20) return value
  const digest = createHash("sha256").update(value).digest("hex")
  return `${prefix}${digest.slice(0, 19)}`
}

export function money(value: unknown): string {
  const num = Number(value ?? 0)
  return Number.isFinite(num) ? num.toFixed(2) : "0.00"
}

/**
 * 组装 Medusa 订单 → OFBiz /orders 请求。
 * 普通订单订阅器、直播归因桥和管理端重试必须共用此映射，避免两套金额/短键口径。
 */
export async function buildOfbizOrderRequest(
  container: MedusaContainer,
  orderId: string
): Promise<ErpOrderCreateRequest> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "email",
      "customer_id",
      "currency_code",
      "created_at",
      "metadata",
      "subtotal",
      "discount_total",
      "shipping_total",
      "tax_total",
      "total",
      "items.id",
      "items.title",
      "items.variant_id",
      "items.product_id",
      "items.quantity",
      "items.unit_price",
      "items.metadata",
      "shipping_address.first_name",
      "shipping_address.last_name",
      "shipping_address.address_1",
      "shipping_address.address_2",
      "shipping_address.city",
      "shipping_address.province",
      "shipping_address.postal_code",
      "shipping_address.country_code",
      "shipping_address.phone",
    ],
    filters: { id: orderId },
  })
  const order = (data?.[0] ?? null) as OrderLike | null
  if (!order) {
    throw new Error(`Medusa 订单不存在: ${orderId}`)
  }

  const productModule = container.resolve(Modules.PRODUCT)
  const products = (await productModule.listProducts(
    {},
    { relations: ["variants"], take: 1000 }
  )) as ProductLike[]
  const ofbizProductByVariant = new Map<string, string>()
  const ofbizProductByProduct = new Map<string, string>()
  for (const product of products) {
    const ofbizId = product.metadata?.ofbiz_product_id
    if (typeof ofbizId !== "string" || !ofbizId) continue
    ofbizProductByProduct.set(product.id, ofbizId)
    for (const variant of product.variants ?? []) {
      ofbizProductByVariant.set(variant.id, ofbizId)
    }
  }

  const items = order.items ?? []
  if (items.length === 0) {
    throw new Error(`Medusa 订单没有商品行，无法创建 OFBiz 订单: ${orderId}`)
  }

  const lines: NonNullable<ErpOrderCreateRequest["lines"]> = items.map((item) => {
    const metaOfbiz = item.metadata?.ofbiz_product_id
    const productId =
      (typeof metaOfbiz === "string" && metaOfbiz) ||
      (item.variant_id ? ofbizProductByVariant.get(item.variant_id) : undefined) ||
      (item.product_id ? ofbizProductByProduct.get(item.product_id) : undefined)
    if (!productId) {
      throw new Error(`订单行未映射 OFBiz 商品: ${item.title ?? item.id}`)
    }
    return {
      lineId: toOfbizLineExternalId(item.id),
      productId,
      quantity: Number(item.quantity ?? 1),
      unitPrice: money(item.unit_price),
      uomId: "UOM_PIECE",
      discountAmount: "0.00",
    }
  })

  const address = order.shipping_address ?? {}
  const contactName = [address.first_name, address.last_name].filter(Boolean).join(" ").trim()
  const customerName = contactName || order.email || "Medusa Customer"
  const partyId = process.env.OFBIZ_DEFAULT_CUSTOMER_PARTY_ID || process.env.OFBIZ_LIVE_CUSTOMER_PARTY_ID || "DemoCustCompany"

  return {
    channelOrderId: toOfbizChannelOrderId(orderId),
    storeId: process.env.OFBIZ_DEFAULT_STORE_ID || "9000",
    customer: {
      partyId,
      email: order.email || undefined,
      name: customerName,
    },
    currencyUomId: (order.currency_code || "cny").toUpperCase(),
    lines,
    totals: {
      subtotal: money(order.subtotal),
      discount: money(order.discount_total),
      shipping: money(order.shipping_total),
      tax: money(order.tax_total),
      grandTotal: money(order.total),
    },
    shippingAddress: {
      contactName: customerName,
      address1: address.address_1 || "-",
      address2: address.address_2 || undefined,
      city: address.city || "-",
      province: address.province || undefined,
      postalCode: address.postal_code || "",
      country: (address.country_code || "CN").toUpperCase(),
      phone: address.phone || undefined,
    },
    placedAt: new Date(order.created_at ?? Date.now()).toISOString(),
    note: `Medusa order ${orderId}`,
  }
}

const inflightOrderSyncs = new Map<string, Promise<EnsureOrderResult>>()

/**
 * 确保 Medusa 订单已在 OFBiz 创建销售订单。
 * 同步记录表提供 Medusa 侧重试/审计；OFBiz 侧 channelOrderId + Idempotency-Key 提供幂等。
 *
 * 同一 Medusa 进程内 order.placed 可能同时触发全局订单订阅器和直播归因订阅器；
 * 用 in-flight Promise 合并并发请求，避免在同步记录落库前穿透到 OFBiz 造成重复建单。
 */
export function ensureOfbizOrderExists(
  container: MedusaContainer,
  orderId: string
): Promise<EnsureOrderResult> {
  const existing = inflightOrderSyncs.get(orderId)
  if (existing) {
    return existing
  }

  const promise = ensureOfbizOrderExistsInternal(container, orderId).finally(() => {
    inflightOrderSyncs.delete(orderId)
  })
  inflightOrderSyncs.set(orderId, promise)
  return promise
}

async function ensureOfbizOrderExistsInternal(
  container: MedusaContainer,
  orderId: string
): Promise<EnsureOrderResult> {
  const integration = container.resolve(ERP_INTEGRATION_MODULE) as ErpIntegrationServiceLike
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const channelOrderId = toOfbizChannelOrderId(orderId)

  const { record } = await integration.recordOrderSync({
    order_id: orderId,
    channel_order_id: channelOrderId,
    idempotency_key: channelOrderId,
  })

  if (record.status === "synced" && record.ofbiz_order_id) {
    return { orderId: record.ofbiz_order_id, reused: true, syncRecordId: record.id }
  }

  try {
    const request = await buildOfbizOrderRequest(container, orderId)
    const response = await adapter.createOrder(request)
    const ofbizOrderId = response?.ofbizOrderId
    if (!ofbizOrderId) {
      throw new Error("OFBiz 创建订单响应缺少 orderId")
    }
    await integration.updateErpOrderSyncs({
      id: record.id,
      status: "synced",
      ofbiz_order_id: ofbizOrderId,
      attempts: record.attempts + 1,
      last_error: null,
      response: response as unknown as Record<string, unknown>,
      synced_at: new Date(),
      next_retry_at: null,
    })
    return { orderId: ofbizOrderId, reused: false, syncRecordId: record.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await integration.updateErpOrderSyncs({
      id: record.id,
      status: "failed",
      attempts: record.attempts + 1,
      last_error: message.slice(0, 1000),
      next_retry_at: new Date(Date.now() + 5 * 60_000),
    })
    throw error
  }
}
