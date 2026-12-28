export interface ErpVariantLike {
  id?: string
  sku?: string | null
  metadata?: Record<string, unknown> | null
}

export interface ErpProductLike {
  id?: string
  metadata?: Record<string, unknown> | null
  variants?: ErpVariantLike[] | null
}

const OFBIZ_PRODUCT_CODE_PATTERN = /^[A-Z]{2,5}-\d{2,}$/

function metadataProductId(metadata: Record<string, unknown> | null | undefined): string | null {
  const value = metadata?.ofbiz_product_id
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/**
 * 解析单个 Medusa 变体对应的 OFBiz productId。
 * 优先级：变体 metadata > 变体 SKU（形如 CTN-001/CBL-001）> 商品级 metadata。
 */
export function resolveErpProductIdForVariant(
  product: ErpProductLike,
  variant?: ErpVariantLike | null
): string | null {
  const variantMetadataId = metadataProductId(variant?.metadata)
  if (variantMetadataId) return variantMetadataId

  const sku = variant?.sku?.trim()
  if (sku && OFBIZ_PRODUCT_CODE_PATTERN.test(sku.toUpperCase())) {
    return sku.toUpperCase()
  }

  return metadataProductId(product.metadata)
}

export interface ErpVariantTarget {
  variantId: string
  ofbizProductId: string
}

/**
 * 返回所有可同步到 OFBiz 价格/成本/库存的变体；无映射的变体被跳过。
 * 旧数据只有商品级 ofbiz_product_id 时，所有变体共用该 OFBiz 商品，保持向后兼容。
 */
export function listErpVariantTargets(product: ErpProductLike): ErpVariantTarget[] {
  const variants = Array.isArray(product.variants) ? product.variants : []
  const targets: ErpVariantTarget[] = []
  const seen = new Set<string>()

  for (const variant of variants) {
    if (!variant?.id) continue
    const ofbizProductId = resolveErpProductIdForVariant(product, variant)
    if (!ofbizProductId) continue
    const key = `${variant.id}:${ofbizProductId}`
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ variantId: variant.id, ofbizProductId })
  }

  // 兼容异常数据：商品已挂接但 variants 关系未加载时，不虚构 variantId。
  return targets
}

export function toMinorUnit(amount: number | string | null | undefined): number | null {
  if (amount === null || amount === undefined || amount === "") return null
  const numeric = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(numeric)) return null
  return Math.round(numeric * 100)
}
