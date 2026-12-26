import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { SETTLEMENT_MODULE } from "../modules/settlement"
import {
  buildOrderStoreSplitDrafts,
  resolveAfterSalesStoreCode,
  type M3OrderItemLike,
  type M3OrderLike,
  type StoreMetadataContext,
} from "./m3-multi-store"

export interface OrderStoreSplitRecord {
  id: string
  split_key: string
  order_id: string
  store_code: string
  currency_code: string
  item_ids?: string[] | null
  gross_amount?: unknown
  items_amount?: unknown
  shipping_amount?: unknown
  tax_amount?: unknown
  discount_amount?: unknown
  commission_amount?: unknown
  payable_amount?: unknown
  status: string
  sync_status: string
  channel_order_id?: string | null
  ofbiz_order_id?: string | null
  sync_error?: string | null
  attempts?: number
  synced_at?: Date | string | null
  metadata?: Record<string, unknown> | null
  created_at?: Date | string | null
  updated_at?: Date | string | null
}

interface SettlementServiceLike {
  listOrderStoreSplits(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<OrderStoreSplitRecord[]>
  createOrderStoreSplits(input: Record<string, unknown>): Promise<OrderStoreSplitRecord>
  updateOrderStoreSplits(input: Record<string, unknown>): Promise<OrderStoreSplitRecord>
}

interface ProductLike {
  id: string
  metadata?: Record<string, unknown> | null
  variants?: Array<{ id: string; metadata?: Record<string, unknown> | null }> | null
}

export async function listOrderStoreSplits(
  container: MedusaContainer,
  orderId: string
): Promise<OrderStoreSplitRecord[]> {
  const settlement = container.resolve(SETTLEMENT_MODULE) as SettlementServiceLike
  return settlement.listOrderStoreSplits({ order_id: orderId }, { order: { created_at: "ASC" }, take: 200 })
}

/**
 * 幂等生成订单店铺拆单。重复 order.placed、订阅器并发和管理端 retry 都只能得到同一组 split。
 * 已存在记录不覆盖 OFBiz 订单号和同步终态。
 */
export async function ensureOrderStoreSplits(
  container: MedusaContainer,
  order: M3OrderLike,
  context: StoreMetadataContext = {}
): Promise<OrderStoreSplitRecord[]> {
  const settlement = container.resolve(SETTLEMENT_MODULE) as SettlementServiceLike
  const drafts = buildOrderStoreSplitDrafts(order, context)
  const existing = await settlement.listOrderStoreSplits(
    { order_id: order.id },
    { order: { created_at: "ASC" }, take: 200 }
  )
  const byStore = new Map(existing.map((split) => [split.store_code, split]))

  for (const draft of drafts) {
    const current = byStore.get(draft.store_code)
    if (current) {
      if (!current.channel_order_id || !current.item_ids?.length) {
        const updated = await settlement.updateOrderStoreSplits({
          id: current.id,
          split_key: current.split_key || draft.split_key,
          item_ids: draft.item_ids,
          items_amount: draft.items_amount,
          shipping_amount: draft.shipping_amount,
          tax_amount: draft.tax_amount,
          discount_amount: draft.discount_amount,
          channel_order_id: draft.channel_order_id,
          currency_code: draft.currency_code,
        })
        byStore.set(draft.store_code, updated)
      }
      continue
    }

    try {
      const created = await settlement.createOrderStoreSplits({ ...draft })
      byStore.set(draft.store_code, created)
    } catch (error) {
      const raced = (await settlement.listOrderStoreSplits(
        { split_key: draft.split_key },
        { take: 1 }
      ))[0]
      if (raced) {
        byStore.set(draft.store_code, raced)
      } else {
        throw error
      }
    }
  }

  return drafts
    .map((draft) => byStore.get(draft.store_code))
    .filter((split): split is OrderStoreSplitRecord => !!split)
}

/** 查询完整订单和商品 metadata，生成/获取拆单；售后路由和 API 可复用。 */
export async function ensureOrderStoreSplitsForOrder(
  container: MedusaContainer,
  orderId: string
): Promise<{ order: M3OrderLike; splits: OrderStoreSplitRecord[]; context: StoreMetadataContext }> {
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
    ],
    filters: { id: orderId },
  })
  const order = (data?.[0] ?? null) as M3OrderLike | null
  if (!order) throw new Error(`Medusa 订单不存在: ${orderId}`)

  const productModule = container.resolve(Modules.PRODUCT)
  const products = (await productModule.listProducts(
    {},
    { relations: ["variants"], take: 1000 }
  )) as ProductLike[]

  const storeCodeByVariant = new Map<string, string>()
  const storeCodeByProduct = new Map<string, string>()
  for (const product of products) {
    const productStoreCode = metadataStoreCode(product.metadata)
    if (productStoreCode) storeCodeByProduct.set(product.id, productStoreCode)
    for (const variant of product.variants ?? []) {
      const variantStoreCode = metadataStoreCode(variant.metadata) || productStoreCode
      if (variantStoreCode) storeCodeByVariant.set(variant.id, variantStoreCode)
    }
  }

  const context: StoreMetadataContext = { storeCodeByVariant, storeCodeByProduct }
  const splits = await ensureOrderStoreSplits(container, order, context)
  return { order, splits, context }
}

export interface AfterSalesRouting {
  storeCode: string
  channelOrderId: string
  split: OrderStoreSplitRecord
  orderLineIds: string[]
}

/** 售后创建前解析唯一店铺和对应渠道订单键；跨店请求 fail closed。 */
export async function resolveAfterSalesRouting(
  container: MedusaContainer,
  orderId: string,
  items: Array<Record<string, unknown>>,
  explicitStoreCode?: string | null
): Promise<AfterSalesRouting> {
  const { splits } = await ensureOrderStoreSplitsForOrder(container, orderId)
  const lineStoreMap = new Map<string, string>()
  for (const split of splits) {
    for (const lineId of split.item_ids ?? []) {
      lineStoreMap.set(lineId, split.store_code)
    }
  }

  const orderLineIds = items
    .map((item) => {
      const value = item.orderLineId ?? item.order_line_id ?? item.id
      return typeof value === "string" ? value : ""
    })
    .filter(Boolean)

  const resolved = resolveAfterSalesStoreCode({
    itemOrderLineIds: orderLineIds,
    lineStoreMap,
    splitStoreCodes: splits.map((split) => split.store_code),
    explicitStoreCode,
  })

  const split = splits.find((item) => item.store_code === resolved.storeCode)
  if (!split?.channel_order_id) {
    throw new Error(`店铺拆单渠道键尚未生成: ${orderId}/${resolved.storeCode}`)
  }

  return {
    storeCode: resolved.storeCode,
    channelOrderId: split.channel_order_id,
    split,
    orderLineIds: resolved.orderLineIds,
  }
}

export function buildLineStoreMap(splits: OrderStoreSplitRecord[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const split of splits) {
    for (const lineId of split.item_ids ?? []) map.set(lineId, split.store_code)
  }
  return map
}

function metadataStoreCode(metadata: Record<string, unknown> | null | undefined): string | null {
  const value = metadata?.store_code
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export type { M3OrderItemLike }
