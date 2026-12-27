import { createHash } from "crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { SETTLEMENT_MODULE } from "../modules/settlement"
import type { ErpOrderCreateRequest, ErpOrderCreateResponse } from "../modules/ofbiz-adapter/types"
import {
  ensureOrderStoreSplitsForOrder,
  type OrderStoreSplitRecord,
} from "./order-store-splits"
import { getM3StoreDefinition } from "./m3-multi-store"

interface OrderItemLike {
  id: string
  title?: string | null
  variant_id?: string | null
  product_id?: string | null
  quantity?: number | string | null
  unit_price?: number | string | null
  subtotal?: number | string | null
  total?: number | string | null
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
  variants?: Array<{ id: string; metadata?: Record<string, unknown> | null }> | null
}

interface OrderSyncRecord {
  id: string
  order_id: string
  channel_order_id: string
  ofbiz_order_id?: string | null
  status: "pending" | "synced" | "failed"
  attempts: number
  idempotency_key: string
  synced_at?: Date | string | null
}

interface ErpIntegrationServiceLike {
  recordOrderSync(input: {
    order_id: string
    channel_order_id: string
    idempotency_key?: string
  }): Promise<{ record: OrderSyncRecord; created: boolean }>
  updateErpOrderSyncs(input: Record<string, unknown>): Promise<unknown>
}

interface SettlementServiceLike {
  updateOrderStoreSplits(input: Record<string, unknown>): Promise<OrderStoreSplitRecord>
}

interface AdapterLike {
  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse>
}

interface ProductCatalog {
  ofbizProductByVariant: Map<string, string>
  ofbizProductByProduct: Map<string, string>
}

export interface EnsureOrderResult {
  orderId: string
  reused: boolean
  syncRecordId?: string
  splitCount?: number
  ofbizOrderIds?: string[]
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

async function loadOrderForErp(container: MedusaContainer, orderId: string): Promise<OrderLike> {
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
      "items.subtotal",
      "items.total",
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
  return order
}

async function loadProductCatalog(container: MedusaContainer): Promise<ProductCatalog> {
  const productModule = container.resolve(Modules.PRODUCT)
  const products = (await productModule.listProducts(
    {},
    { relations: ["variants"], take: 1000 }
  )) as ProductLike[]
  const ofbizProductByVariant = new Map<string, string>()
  const ofbizProductByProduct = new Map<string, string>()
  for (const product of products) {
    const ofbizId = product.metadata?.ofbiz_product_id
    if (typeof ofbizId === "string" && ofbizId) {
      ofbizProductByProduct.set(product.id, ofbizId)
      for (const variant of product.variants ?? []) {
        ofbizProductByVariant.set(variant.id, ofbizId)
      }
    }
  }
  return { ofbizProductByVariant, ofbizProductByProduct }
}

/**
 * 组装 Medusa 订单 → OFBiz /orders 请求。
 * 普通订单订阅器、直播归因桥和管理端重试必须共用此映射，避免两套金额/短键口径。
 */
export async function buildOfbizOrderRequest(
  container: MedusaContainer,
  orderId: string
): Promise<ErpOrderCreateRequest> {
  const [order, catalog] = await Promise.all([
    loadOrderForErp(container, orderId),
    loadProductCatalog(container),
  ])
  return buildOfbizOrderRequestFromSnapshot(order, catalog)
}

function buildOfbizOrderRequestFromSnapshot(
  order: OrderLike,
  catalog: ProductCatalog,
  split?: OrderStoreSplitRecord
): ErpOrderCreateRequest {
  const allItems = order.items ?? []
  const allowedLineIds = split?.item_ids?.length ? new Set(split.item_ids) : null
  const items = allowedLineIds ? allItems.filter((item) => allowedLineIds.has(item.id)) : allItems

  if (items.length === 0) {
    throw new Error(`Medusa 订单没有可同步商品行: ${order.id}${split ? `/${split.store_code}` : ""}`)
  }

  const lines: NonNullable<ErpOrderCreateRequest["lines"]> = items.map((item) => {
    const metaOfbiz = item.metadata?.ofbiz_product_id
    const productId =
      (typeof metaOfbiz === "string" && metaOfbiz) ||
      (item.variant_id ? catalog.ofbizProductByVariant.get(item.variant_id) : undefined) ||
      (item.product_id ? catalog.ofbizProductByProduct.get(item.product_id) : undefined)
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
  const storeId = split
    ? getM3StoreDefinition(split.store_code).ofbizStoreId
    : process.env.OFBIZ_DEFAULT_STORE_ID || "9000"

  // 多渠道透传：订单 metadata 显式提供 channel_code/channelCode 与 inventory_mode/inventoryMode 时
  // 一并传给 OFBiz，由 OFBiz 校验并写入 OrderAttribute（缺省不传，保持既有 SHARED 行为与旧哈希兼容）。
  const metadata = (order.metadata ?? {}) as Record<string, unknown>
  const rawChannelCode = metadata.channel_code ?? metadata.channelCode
  const rawInventoryMode = metadata.inventory_mode ?? metadata.inventoryMode
  const channelCode =
    typeof rawChannelCode === 'string' && rawChannelCode.trim() ? rawChannelCode.trim() : undefined
  const inventoryMode =
    typeof rawInventoryMode === 'string' && rawInventoryMode.trim()
      ? (rawInventoryMode.trim().toUpperCase() as 'SHARED' | 'DEDICATED')
      : undefined

  return {
    channelOrderId: split?.channel_order_id || toOfbizChannelOrderId(order.id),
    storeId,
    customer: {
      partyId,
      email: order.email || undefined,
      name: customerName,
    },
    currencyUomId: (order.currency_code || split?.currency_code || "cny").toUpperCase(),
    lines,
    totals: split
      ? {
          subtotal: money(split.items_amount ?? split.gross_amount),
          discount: money(split.discount_amount),
          shipping: money(split.shipping_amount),
          tax: money(split.tax_amount),
          grandTotal: money(split.payable_amount),
        }
      : {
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
    note: split
      ? `Medusa order ${order.id}; M3 store ${split.store_code}; split ${split.split_key}`
      : `Medusa order ${order.id}`,
    ...(channelCode ? { channelCode } : {}),
    ...(inventoryMode ? { inventoryMode } : {}),
  }
}

const inflightOrderSyncs = new Map<string, Promise<EnsureOrderResult>>()

/**
 * 确保 Medusa 订单已在 OFBiz 创建销售订单。
 * M3-A 多店订单按 order_store_split 逐店建单；单店订单保持 M4 单请求和 M 前缀短键。
 *
 * 同一 Medusa 进程内 order.placed 可能同时触发全局订单订阅器和直播归因订阅器；
 * 用 in-flight Promise 合并并发请求，DB 唯一约束和 OFBiz 渠道键/幂等键负责跨进程兜底。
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
  const settlement = container.resolve(SETTLEMENT_MODULE) as SettlementServiceLike
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const channelOrderId = toOfbizChannelOrderId(orderId)

  const { record } = await integration.recordOrderSync({
    order_id: orderId,
    channel_order_id: channelOrderId,
    idempotency_key: channelOrderId,
  })

  try {
    const { order, splits } = await ensureOrderStoreSplitsForOrder(container, orderId)
    const catalog = await loadProductCatalog(container)

    const alreadyComplete = splits.length > 0 && splits.every(
      (split) => split.sync_status === "synced" && !!split.ofbiz_order_id
    )
    if (record.status === "synced" && record.ofbiz_order_id && alreadyComplete) {
      return {
        orderId: record.ofbiz_order_id,
        reused: true,
        syncRecordId: record.id,
        splitCount: splits.length,
        ofbizOrderIds: splits.map((split) => split.ofbiz_order_id as string),
      }
    }

    const synced: Array<{
      split: OrderStoreSplitRecord
      ofbizOrderId: string
      response: ErpOrderCreateResponse | { ofbizOrderId: string }
    }> = []
    const failures: Array<{ split: OrderStoreSplitRecord; error: Error }> = []

    for (const split of splits) {
      if (split.sync_status === "synced" && split.ofbiz_order_id) {
        synced.push({ split, ofbizOrderId: split.ofbiz_order_id, response: { ofbizOrderId: split.ofbiz_order_id } })
        continue
      }

      // M3 上线前已由 M4 同步成功的单店订单：把既有 OFBiz 订单号回填到默认拆单，禁止重复建单。
      if (splits.length === 1 && record.status === "synced" && record.ofbiz_order_id) {
        const adopted = await settlement.updateOrderStoreSplits({
          id: split.id,
          sync_status: "synced",
          ofbiz_order_id: record.ofbiz_order_id,
          channel_order_id: split.channel_order_id ?? record.channel_order_id,
          synced_at: record.synced_at ?? new Date(),
        })
        synced.push({ split: adopted, ofbizOrderId: record.ofbiz_order_id, response: { ofbizOrderId: record.ofbiz_order_id } })
        continue
      }

      try {
        const request = buildOfbizOrderRequestFromSnapshot(order, catalog, split)
        const response = await adapter.createOrder(request)
        const ofbizOrderId = response?.ofbizOrderId
        if (!ofbizOrderId) {
          throw new Error("OFBiz 创建订单响应缺少 orderId")
        }
        const updated = await settlement.updateOrderStoreSplits({
          id: split.id,
          sync_status: "synced",
          ofbiz_order_id: ofbizOrderId,
          channel_order_id: split.channel_order_id ?? request.channelOrderId,
          attempts: (split.attempts ?? 0) + 1,
          sync_error: null,
          synced_at: new Date(),
        })
        synced.push({ split: updated, ofbizOrderId, response })
      } catch (error) {
        const normalized = error instanceof Error ? error : new Error(String(error))
        await settlement.updateOrderStoreSplits({
          id: split.id,
          sync_status: "failed",
          attempts: (split.attempts ?? 0) + 1,
          sync_error: normalized.message.slice(0, 1000),
        })
        failures.push({ split, error: normalized })
      }
    }

    const splitSummary = splits.map((split) => ({
      storeCode: split.store_code,
      channelOrderId: split.channel_order_id,
      ofbizOrderId: synced.find((item) => item.split.id === split.id)?.ofbizOrderId ?? split.ofbiz_order_id ?? null,
      status: failures.some((item) => item.split.id === split.id) ? "failed" : "synced",
    }))
    const ofbizOrderIds = splitSummary
      .map((item) => item.ofbizOrderId)
      .filter((value): value is string => !!value)
    const firstOFBizOrderId = ofbizOrderIds[0] ?? null

    if (failures.length > 0) {
      const firstMessage = failures[0].error.message
      await integration.updateErpOrderSyncs({
        id: record.id,
        status: "failed",
        attempts: record.attempts + 1,
        last_error: `M3 店铺拆单同步失败 ${failures.length}/${splits.length}: ${firstMessage}`.slice(0, 1000),
        response: { splitResults: splitSummary },
        next_retry_at: new Date(Date.now() + 5 * 60_000),
      })
      throw failures[0].error
    }

    await integration.updateErpOrderSyncs({
      id: record.id,
      status: "synced",
      ofbiz_order_id: firstOFBizOrderId,
      attempts: record.attempts + 1,
      last_error: null,
      response: {
        splitResults: splitSummary,
        orders: synced.map((item) => item.response),
      },
      synced_at: new Date(),
      next_retry_at: null,
    })

    return {
      orderId: firstOFBizOrderId || record.ofbiz_order_id || "",
      reused: false,
      syncRecordId: record.id,
      splitCount: splits.length,
      ofbizOrderIds,
    }
  } catch (error) {
    // 拆单内核/商品映射等在逐店请求前失败时，保留 M4 主记录重试入口。
    if (error instanceof Error && error.message.includes("店铺拆单同步失败")) throw error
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
