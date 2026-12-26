import { createHash } from "crypto"

/**
 * M3-A 多店混购核心纯函数：店铺注册表、归属解析、金额分摊和 OFBiz 短键。
 * 本文件不得依赖数据库、Medusa 容器或网络，便于表驱动单测。
 */

export const M3_DEFAULT_STORE_CODE = "default"
export const M3_INDUSTRY_STORE_CODES = ["carton", "cable", "sensor", "steel"] as const
export type M3IndustryStoreCode = (typeof M3_INDUSTRY_STORE_CODES)[number]

export interface M3StoreDefinition {
  code: string
  name: string
  ofbizStoreId: string
  ofbizFacilityId?: string | null
  ofbizPartyId?: string | null
  currencyCode: string
  status: "active" | "disabled"
  industry?: string
}

/**
 * 四个行业演示店铺。默认店保留 M4 的 OFBiz 9000 口径，确保未打标的历史商品/订单不回归。
 * ProductStore 种子见 plugins/carpai-erp/data/CarpaiErpSeedData.xml。
 */
export const M3_STORES: readonly M3StoreDefinition[] = [
  {
    code: M3_DEFAULT_STORE_CODE,
    name: "CarpAI 渠道默认店",
    ofbizStoreId: process.env.OFBIZ_DEFAULT_STORE_ID || "9000",
    currencyCode: "CNY",
    status: "active",
  },
  {
    code: "carton",
    name: "纸箱包装店",
    ofbizStoreId: "M3_CTN",
    ofbizFacilityId: "CARPAI_FAC_CTN_FG",
    currencyCode: "CNY",
    status: "active",
    industry: "纸箱包装",
  },
  {
    code: "cable",
    name: "工业线缆店",
    ofbizStoreId: "M3_CBL",
    ofbizFacilityId: "CARPAI_FAC_CBL_FG",
    currencyCode: "CNY",
    status: "active",
    industry: "工业线缆",
  },
  {
    code: "sensor",
    name: "传感器店",
    ofbizStoreId: "M3_SEN",
    ofbizFacilityId: "CARPAI_FAC_SEN_FG",
    currencyCode: "CNY",
    status: "active",
    industry: "传感器",
  },
  {
    code: "steel",
    name: "钢材供应链店",
    ofbizStoreId: "M3_STL",
    ofbizFacilityId: "CARPAI_FAC_STL_01",
    currencyCode: "CNY",
    status: "active",
    industry: "钢材",
  },
]

const STORE_BY_CODE = new Map(M3_STORES.map((store) => [store.code, store]))

export function getM3StoreDefinition(code: string | null | undefined): M3StoreDefinition {
  const normalized = typeof code === "string" && code.trim() ? code.trim() : M3_DEFAULT_STORE_CODE
  const store = STORE_BY_CODE.get(normalized)
  if (!store) {
    throw new M3StoreResolutionError(`未知店铺 code: ${normalized}`, "unknown_store")
  }
  if (store.status !== "active") {
    throw new M3StoreResolutionError(`店铺已停用: ${normalized}`, "inactive_store")
  }
  if (!store.ofbizStoreId) {
    throw new M3StoreResolutionError(`店铺缺少 OFBiz ProductStore 映射: ${normalized}`, "missing_ofbiz_store")
  }
  return store
}

export class M3StoreResolutionError extends Error {
  code: string
  constructor(message: string, code = "store_resolution_failed") {
    super(message)
    this.name = "M3StoreResolutionError"
    this.code = code
  }
}

export interface M3OrderItemLike {
  id: string
  quantity?: number | string | null
  unit_price?: number | string | null
  subtotal?: number | string | null
  total?: number | string | null
  metadata?: Record<string, unknown> | null
  variant_id?: string | null
  product_id?: string | null
}

export interface M3OrderLike {
  id: string
  currency_code?: string | null
  subtotal?: number | string | null
  discount_total?: number | string | null
  shipping_total?: number | string | null
  tax_total?: number | string | null
  total?: number | string | null
  items?: M3OrderItemLike[] | null
}

export interface StoreMetadataContext {
  storeCodeByVariant?: Map<string, string>
  storeCodeByProduct?: Map<string, string>
}

export interface ResolvedItemStore {
  code: string
  source: "line_metadata" | "variant_metadata" | "product_metadata" | "default"
}

export function resolveItemStoreCode(
  item: M3OrderItemLike,
  context: StoreMetadataContext = {}
): ResolvedItemStore {
  const lineCode = metadataStoreCode(item.metadata)
  if (lineCode) return { code: lineCode, source: "line_metadata" }

  if (item.variant_id) {
    const variantCode = context.storeCodeByVariant?.get(item.variant_id)
    if (variantCode) return { code: variantCode, source: "variant_metadata" }
  }

  if (item.product_id) {
    const productCode = context.storeCodeByProduct?.get(item.product_id)
    if (productCode) return { code: productCode, source: "product_metadata" }
  }

  return { code: M3_DEFAULT_STORE_CODE, source: "default" }
}

function metadataStoreCode(metadata: Record<string, unknown> | null | undefined): string | null {
  const value = metadata?.store_code
  if (typeof value === "string" && value.trim()) return value.trim()
  return null
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
])

export function currencyDecimals(currencyCode?: string | null): number {
  const currency = (currencyCode || "CNY").toUpperCase()
  return ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2
}

const NUMBER_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?$/

/** 将金额安全转换为最小货币单位整数；多余小数位按四舍五入处理。 */
export function amountToMinor(value: unknown, currencyCode?: string | null): bigint {
  const decimals = currencyDecimals(currencyCode)
  if (typeof value === "bigint") return value
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0n
    return amountToMinor(value.toFixed(decimals + 2), currencyCode)
  }

  const raw = String(value ?? 0).trim().replace(/,/g, "")
  const match = NUMBER_PATTERN.exec(raw)
  if (!match) return 0n

  const negative = match[1] === "-"
  const integerPart = match[2] || "0"
  let fraction = match[3] || ""
  if (fraction.length < decimals) fraction = fraction.padEnd(decimals, "0")

  let rounded = 0n
  if (fraction.length > decimals) {
    const retained = fraction.slice(0, decimals)
    const firstDropped = Number(fraction.charAt(decimals) || "0")
    rounded = BigInt(retained || "0")
    if (firstDropped >= 5) rounded += 1n
  } else {
    rounded = BigInt(fraction || "0")
  }

  const scale = 10n ** BigInt(decimals)
  const whole = BigInt(integerPart) * scale
  const result = whole + rounded
  return negative ? -result : result
}

export function minorToAmount(minor: bigint, currencyCode?: string | null): string {
  const decimals = currencyDecimals(currencyCode)
  const negative = minor < 0n
  const absolute = negative ? -minor : minor
  const scale = 10n ** BigInt(decimals)
  const whole = absolute / scale
  const fraction = (absolute % scale).toString().padStart(decimals, "0")
  return `${negative ? "-" : ""}${whole.toString()}${decimals ? `.${fraction}` : ""}`
}

/**
 * 按权重把总额分摊为整数份；floor 后的余数按最大小数余数依次分配。
 * 权重全为 0 时退化为平均分配，保证每份合计严格等于 total。
 */
export function allocateMinor(total: bigint, weights: bigint[]): bigint[] {
  if (weights.length === 0) return []
  if (weights.length === 1) return [total]

  const normalizedWeights = weights.map((weight) => (weight < 0n ? 0n : weight))
  const weightSum = normalizedWeights.reduce((sum, weight) => sum + weight, 0n)
  const base: bigint[] = []
  const remainders: Array<{ index: number; remainder: bigint }> = []

  if (weightSum === 0n) {
    const count = BigInt(weights.length)
    const each = total / count
    let remainder = total - each * count
    for (let index = 0; index < weights.length; index += 1) {
      let value = each
      if (remainder > 0n) {
        value += 1n
        remainder -= 1n
      } else if (remainder < 0n) {
        value -= 1n
        remainder += 1n
      }
      base.push(value)
    }
    return base
  }

  let allocated = 0n
  normalizedWeights.forEach((weight, index) => {
    const quotient = (total * weight) / weightSum
    const remainder = (total * weight) % weightSum
    base.push(quotient)
    remainders.push({ index, remainder: remainder < 0n ? -remainder : remainder })
    allocated += quotient
  })

  let leftover = total - allocated
  remainders
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1))
    .forEach(({ index }) => {
      if (leftover === 0n) return
      if (leftover > 0n) {
        base[index] += 1n
        leftover -= 1n
      } else {
        base[index] -= 1n
        leftover += 1n
      }
    })

  return base
}

/** OFBiz externalId varchar(20)：单店保持 M4 的 M + sha256(Medusa orderId)[:19]。 */
export function toM3ChannelOrderId(orderId: string, storeCode: string, storeCount: number): string {
  if (storeCount <= 1) return toShortExternalId("M", orderId)
  return toShortExternalId("S", `${orderId}:${storeCode}`)
}

function toShortExternalId(prefix: string, value: string): string {
  if (value.length <= 20) return value
  const digest = createHash("sha256").update(value).digest("hex")
  return `${prefix}${digest.slice(0, 19)}`
}

export interface M3OrderStoreSplitDraft {
  split_key: string
  order_id: string
  store_code: string
  currency_code: string
  item_ids: string[]
  gross_amount: string
  items_amount: string
  shipping_amount: string
  tax_amount: string
  discount_amount: string
  commission_amount: string
  platform_funded_discount: string
  supplier_funded_discount: string
  refund_amount: string
  payable_amount: string
  status: "pending"
  sync_status: "pending"
  channel_order_id: string
  metadata: Record<string, unknown>
}

interface GroupAccumulator {
  storeCode: string
  itemIds: string[]
  itemMinor: bigint
  weight: bigint
  sources: Record<string, string>
}

/**
 * 把一个 Medusa 订单快照拆为店铺草稿。
 * 订单级运费/税/折扣按商品原价权重分摊；订单 total 与分摊合计的残余（舍入或其他订单级调整）
 * 吸收到最大权重店铺，确保各店 payable 之和严格等于订单 total。
 */
export function buildOrderStoreSplitDrafts(
  order: M3OrderLike,
  context: StoreMetadataContext = {}
): M3OrderStoreSplitDraft[] {
  const items = Array.isArray(order.items) ? order.items : []
  if (!order.id) throw new M3StoreResolutionError("订单缺少 id", "invalid_order")
  if (items.length === 0) throw new M3StoreResolutionError("订单没有商品行，无法按店拆单", "empty_items")

  const currency = order.currency_code || "CNY"
  const groups = new Map<string, GroupAccumulator>()

  for (const item of items) {
    if (!item?.id) throw new M3StoreResolutionError("订单行缺少 id", "invalid_item")
    const resolved = resolveItemStoreCode(item, context)
    // 立即校验未知/停用/缺映射，避免生成错误归属的半成品草稿。
    getM3StoreDefinition(resolved.code)

    const quantity = Math.max(1, Math.trunc(Number(item.quantity ?? 1) || 1))
    const lineAmount = item.unit_price === null || item.unit_price === undefined
      ? amountToMinor(item.subtotal ?? item.total ?? 0, currency)
      : amountToMinor(item.unit_price, currency) * BigInt(quantity)

    let group = groups.get(resolved.code)
    if (!group) {
      group = {
        storeCode: resolved.code,
        itemIds: [],
        itemMinor: 0n,
        weight: 0n,
        sources: {},
      }
      groups.set(resolved.code, group)
    }
    group.itemIds.push(item.id)
    group.itemMinor += lineAmount
    group.weight += lineAmount > 0n ? lineAmount : 1n
    group.sources[item.id] = resolved.source
  }

  const groupList = [...groups.values()].sort((a, b) => a.storeCode.localeCompare(b.storeCode))
  const weights = groupList.map((group) => group.weight)
  const discountTotal = absMinor(order.discount_total, currency)
  const shippingTotal = amountToMinor(order.shipping_total, currency)
  const taxTotal = amountToMinor(order.tax_total, currency)
  const orderTotal = amountToMinor(order.total, currency)

  const discountParts = allocateMinor(discountTotal, weights)
  const shippingParts = allocateMinor(shippingTotal, weights)
  const taxParts = allocateMinor(taxTotal, weights)

  const drafts: M3OrderStoreSplitDraft[] = groupList.map((group, index) => {
    const itemsAmount = group.itemMinor
    const discountAmount = discountParts[index] ?? 0n
    const shippingAmount = shippingParts[index] ?? 0n
    const taxAmount = taxParts[index] ?? 0n
    const payableBeforeResidual = itemsAmount - discountAmount + shippingAmount + taxAmount

    return {
      split_key: `${order.id}:${group.storeCode}`,
      order_id: order.id,
      store_code: group.storeCode,
      currency_code: currency,
      item_ids: group.itemIds,
      gross_amount: minorToAmount(itemsAmount, currency),
      items_amount: minorToAmount(itemsAmount, currency),
      shipping_amount: minorToAmount(shippingAmount, currency),
      tax_amount: minorToAmount(taxAmount, currency),
      discount_amount: minorToAmount(discountAmount, currency),
      commission_amount: "0.00",
      platform_funded_discount: "0.00",
      supplier_funded_discount: "0.00",
      refund_amount: "0.00",
      payable_amount: minorToAmount(payableBeforeResidual, currency),
      status: "pending",
      sync_status: "pending",
      channel_order_id: toM3ChannelOrderId(order.id, group.storeCode, groupList.length),
      metadata: {
        resolution_sources: group.sources,
        allocation_weights: weights.map((weight) => weight.toString()),
        payable_before_residual_minor: payableBeforeResidual.toString(),
      },
    }
  })

  const allocatedTotal = drafts.reduce((sum, draft) => sum + amountToMinor(draft.payable_amount, currency), 0n)
  const residual = orderTotal - allocatedTotal
  if (residual !== 0n && drafts.length > 0) {
    const targetIndex = groupList
      .map((group, index) => ({ index, weight: group.weight }))
      .sort((a, b) => b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : a.index - b.index)[0].index
    const target = drafts[targetIndex]
    const corrected = amountToMinor(target.payable_amount, currency) + residual
    target.payable_amount = minorToAmount(corrected, currency)
    target.metadata = {
      ...target.metadata,
      residual_minor: residual.toString(),
      residual_applied_to: target.store_code,
    }
  }

  const finalTotal = drafts.reduce((sum, draft) => sum + amountToMinor(draft.payable_amount, currency), 0n)
  if (finalTotal !== orderTotal) {
    throw new M3StoreResolutionError(
      `店铺拆单金额合计 ${finalTotal} 与订单总额 ${orderTotal} 不一致`,
      "allocation_unbalanced"
    )
  }

  return drafts
}

function absMinor(value: unknown, currency: string): bigint {
  const minor = amountToMinor(value, currency)
  return minor < 0n ? -minor : minor
}

/** 售后行只能属于一个店铺；无行项时仅允许单店订单或显式指定店铺。 */
export function resolveAfterSalesStoreCode(input: {
  itemOrderLineIds: string[]
  lineStoreMap: Map<string, string>
  splitStoreCodes: string[]
  explicitStoreCode?: string | null
}): { storeCode: string; orderLineIds: string[] } {
  const explicit = input.explicitStoreCode?.trim() || null
  const stores = new Set<string>()
  for (const lineId of input.itemOrderLineIds) {
    const storeCode = input.lineStoreMap.get(lineId)
    if (!storeCode) {
      throw new M3StoreResolutionError(`售后商品行缺少店铺归属: ${lineId}`, "after_sales_store_missing")
    }
    stores.add(storeCode)
  }

  if (explicit) {
    getM3StoreDefinition(explicit)
    if (stores.size > 1) {
      throw new M3StoreResolutionError("一张售后申请只能包含同一店铺商品，请按店铺拆分售后申请", "cross_store_after_sales")
    }
    if (stores.size === 1 && [...stores][0] !== explicit) {
      throw new M3StoreResolutionError("显式 store_code 与售后商品行所属店铺不一致", "cross_store_after_sales")
    }
    return { storeCode: explicit, orderLineIds: input.itemOrderLineIds }
  }

  if (stores.size > 1) {
    throw new M3StoreResolutionError("一张售后申请只能包含同一店铺商品，请按店铺拆分售后申请", "cross_store_after_sales")
  }
  if (stores.size === 1) {
    return { storeCode: [...stores][0], orderLineIds: input.itemOrderLineIds }
  }
  if (input.splitStoreCodes.length === 1) {
    return { storeCode: input.splitStoreCodes[0], orderLineIds: [] }
  }
  throw new M3StoreResolutionError("多店订单的无商品行售后必须显式提供 store_code 或 split_id", "after_sales_store_required")
}
