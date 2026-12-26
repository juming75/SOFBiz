import type { HttpTypes } from "@medusajs/types"

export interface StoreGroup<T = HttpTypes.StoreCartLineItem | HttpTypes.StoreOrderLineItem> {
  code: string
  name: string
  items: T[]
}

const STORE_NAMES: Record<string, string> = {
  default: "CarpAI 渠道默认店",
  carton: "纸箱包装店",
  cable: "工业线缆店",
  sensor: "传感器店",
  steel: "钢材供应链店",
}

export function storeDisplayName(code: string | null | undefined): string {
  if (!code) return STORE_NAMES.default
  return STORE_NAMES[code] ?? code
}

type LineWithProductMetadata = {
  metadata?: Record<string, unknown> | null
  variant?: {
    metadata?: Record<string, unknown> | null
    product?: { metadata?: Record<string, unknown> | null } | null
  } | null
  product?: { metadata?: Record<string, unknown> | null } | null
}

export function resolveLineStoreCode(line: LineWithProductMetadata): string {
  const candidates = [
    line.metadata?.store_code,
    line.variant?.metadata?.store_code,
    line.variant?.product?.metadata?.store_code,
    line.product?.metadata?.store_code,
  ]
  const found = candidates.find((value): value is string => typeof value === "string" && value.trim().length > 0)
  return found?.trim() || "default"
}

export function groupLineItemsByStore<T extends LineWithProductMetadata>(items: T[] | null | undefined): StoreGroup<T>[] {
  const groups = new Map<string, StoreGroup<T>>()
  for (const item of items ?? []) {
    const code = resolveLineStoreCode(item)
    if (!groups.has(code)) {
      groups.set(code, { code, name: storeDisplayName(code), items: [] })
    }
    groups.get(code)!.items.push(item)
  }
  return [...groups.values()].sort((a, b) => a.code.localeCompare(b.code))
}

export interface OrderStoreSplitView {
  id: string
  store_code: string
  store_name?: string
  currency_code?: string
  item_ids?: string[] | null
  payable_amount?: string | number | null
  fulfillment_status?: string
  ofbiz_order_id?: string | null
}

export interface OrderItemGroup<T> {
  split?: OrderStoreSplitView
  code: string
  name: string
  items: T[]
}

export function groupOrderItemsBySplits<T extends { id: string } & LineWithProductMetadata>(
  items: T[] | null | undefined,
  splits: OrderStoreSplitView[]
): OrderItemGroup<T>[] {
  if (!splits.length) {
    return groupLineItemsByStore(items).map((group) => ({ ...group }))
  }

  const itemsById = new Map((items ?? []).map((item) => [item.id, item]))
  const used = new Set<string>()
  const groups: OrderItemGroup<T>[] = splits.map((split) => {
    const groupItems = (split.item_ids ?? [])
      .map((id) => {
        const item = itemsById.get(id)
        if (item) used.add(id)
        return item
      })
      .filter((item): item is T => !!item)
    return {
      split,
      code: split.store_code,
      name: split.store_name || storeDisplayName(split.store_code),
      items: groupItems,
    }
  })

  const remaining = (items ?? []).filter((item) => !used.has(item.id))
  for (const group of groupLineItemsByStore(remaining)) {
    groups.push({ code: group.code, name: group.name, items: group.items })
  }
  return groups
}
