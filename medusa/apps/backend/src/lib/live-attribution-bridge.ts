import { createHash } from "crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import type { ErpOrderCreateRequest, ErpOrderCreateResponse } from "../modules/ofbiz-adapter/types"
import type { LiveOrderAttributionResult } from "../modules/ofbiz-adapter/live-types"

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

interface AdapterLike {
  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: { channelOrderId?: string; liveRoomId?: string; anchorType?: string }
  ): Promise<LiveOrderAttributionResult>
  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse>
}

export interface LiveAttributionInput {
  orderId: string
  liveSessionId: string
  liveRoomId?: string | null
  anchorType?: string | null
}

/**
 * 方案 B（Medusa 下单）→ OFBiz 归因桥接（T8/T17）。
 *
 * 1) 先直接回写 OFBiz 归因（OFBiz 已有对应 OrderHeader 时一次成功）；
 * 2) 若 OFBiz 尚无该外部订单（40401 订单不存在），按 Medusa 订单快照创建 OFBiz 销售订单
 *    （externalId = Medusa order.id，幂等键同值，重试安全），再回写归因；
 * 3) 任何异常向上抛出，由调用方标记 failed / 供管理端重试，不影响已成立的 Medusa 订单。
 */
export async function ensureOfbizOrderAndAttribution(
  container: MedusaContainer,
  input: LiveAttributionInput
): Promise<LiveOrderAttributionResult> {
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const payload = {
    channelOrderId: toOfbizChannelOrderId(input.orderId),
    ...(input.liveRoomId ? { liveRoomId: input.liveRoomId } : {}),
    anchorType: (input.anchorType || "ROBOT").toUpperCase(),
  }

  try {
    return await adapter.recordLiveOrderAttribution(input.liveSessionId, payload)
  } catch (error) {
    if (!isOrderNotFoundError(error)) {
      throw error
    }
  }

  const request = await buildOfbizOrderRequest(container, input.orderId)
  await adapter.createOrder(request)
  return adapter.recordLiveOrderAttribution(input.liveSessionId, payload)
}

/**
 * OFBiz 核心 OrderHeader.externalId 为 varchar(20)，而 Medusa 订单 ID 形如 order_01...（32 位）。
 * 超过 20 位时用确定性短键（M + sha256 前 19 位），保证创建与后续重试/归因始终可定位同一外部订单。
 */
export function toOfbizChannelOrderId(orderId: string): string {
  return toOfbizExternalId("M", orderId)
}

/** OrderItem.externalId 同为 varchar(20)：Medusa 订单行 ID（ordli_01...）超长时同样用短键 */
function toOfbizLineExternalId(lineId: string): string {
  return toOfbizExternalId("L", lineId)
}

function toOfbizExternalId(prefix: string, value: string): string {
  if (value.length <= 20) return value
  const digest = createHash("sha256").update(value).digest("hex")
  return `${prefix}${digest.slice(0, 19)}`
}

function isOrderNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const err = error as { code?: unknown; message?: unknown }
  if (Number(err.code) === 40401) return true
  const message = typeof err.message === "string" ? err.message : ""
  return message.includes("订单不存在")
}

function money(value: unknown): string {
  const num = Number(value ?? 0)
  return Number.isFinite(num) ? num.toFixed(2) : "0.00"
}

async function buildOfbizOrderRequest(
  container: MedusaContainer,
  orderId: string
): Promise<ErpOrderCreateRequest> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "email",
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

  // 与小黄车路由同口径：用商品 metadata.ofbiz_product_id 建立 variant/product → OFBiz 商品映射
  const productModule = container.resolve(Modules.PRODUCT)
  const products = (await productModule.listProducts(
    {},
    { relations: ["variants"], take: 500 }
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
  const lines: ErpOrderCreateRequest["lines"] = items.map((item, index) => {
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
  const partyId = process.env.OFBIZ_LIVE_CUSTOMER_PARTY_ID || "DemoCustCompany"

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
