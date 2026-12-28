export interface OfbizCostSnapshotLike {
  snapshotId?: string | null
  productId?: string | null
  facilityId?: string | null
  costDomain?: string | null
  sourceType?: string | null
  sourceId?: string | null
  unitCost?: number | string | null
  weightedAvgUnitCost?: number | string | null
  cumulativeQuantity?: number | string | null
  cumulativeCost?: number | string | null
  currencyUomId?: string | null
  detail?: string | Record<string, unknown> | null
  createdDate?: string | null
}

export interface CostSnapshotUpsertInput {
  ofbiz_snapshot_id: string | null
  product_id: string
  variant_id: string | null
  ofbiz_product_id: string
  facility_id: string | null
  cost_domain: string
  source_type: string
  source_id: string | null
  currency_code: string
  unit_cost: number | null
  weighted_avg_unit_cost: number | null
  landed_cost: number | null
  quantity: number | null
  cumulative_quantity: number | null
  cumulative_cost: number | null
  detail: Record<string, unknown> | null
  synced_at: string | null
}

function numberOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function parseDetail(detail: OfbizCostSnapshotLike["detail"]): Record<string, unknown> | null {
  if (!detail) return null
  if (typeof detail === "object") return detail
  try {
    const parsed = JSON.parse(detail) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null
  } catch {
    return { raw: detail }
  }
}

/**
 * 将 OFBiz 敏感成本快照转换为 Medusa admin-only 模块输入。
 * variantId 由调用方按 SKU/metadata 解析；商品级成本可用于所有已映射变体，
 * 但不会写入公开 product metadata。
 */
export function mapOfbizCostSnapshot(
  snapshot: OfbizCostSnapshotLike,
  context: { medusaProductId: string; variantId?: string | null }
): CostSnapshotUpsertInput | null {
  const ofbizProductId = snapshot.productId?.trim()
  if (!ofbizProductId || !context.medusaProductId) return null
  const unitCost = numberOrNull(snapshot.unitCost)
  const weightedAvg = numberOrNull(snapshot.weightedAvgUnitCost)
  const cumulativeCost = numberOrNull(snapshot.cumulativeCost)

  return {
    ofbiz_snapshot_id: snapshot.snapshotId?.trim() || null,
    product_id: context.medusaProductId,
    variant_id: context.variantId ?? null,
    ofbiz_product_id: ofbizProductId,
    facility_id: snapshot.facilityId?.trim() || null,
    cost_domain: snapshot.costDomain?.trim() || "PURCHASE",
    source_type: snapshot.sourceType?.trim() || "OFBIZ_SYNC",
    source_id: snapshot.sourceId?.trim() || null,
    currency_code: snapshot.currencyUomId?.trim() || "CNY",
    unit_cost: unitCost,
    weighted_avg_unit_cost: weightedAvg,
    // CarpaiProductCost.landedCost 同步由 adapter 单独补齐；快照本身有累计成本时作为回退。
    landed_cost: weightedAvg ?? unitCost ?? cumulativeCost,
    quantity: numberOrNull(snapshot.cumulativeQuantity),
    cumulative_quantity: numberOrNull(snapshot.cumulativeQuantity),
    cumulative_cost: cumulativeCost,
    detail: parseDetail(snapshot.detail),
    synced_at: snapshot.createdDate || null,
  }
}
