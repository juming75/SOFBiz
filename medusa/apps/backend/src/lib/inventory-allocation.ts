import { M3_STORES, M3_DEFAULT_STORE_CODE } from "./m3-multi-store"

export class InventoryAllocationError extends Error {
  readonly code: string
  constructor(message: string, code = "allocation_invalid") {
    super(message)
    this.name = "InventoryAllocationError"
    this.code = code
  }
}

/**
 * 店铺 -> (成品仓, 商品仓镜像仓) 映射。
 * 业务规则：成品仓划拨到商品仓时，成品仓 -1、商品仓 +1；
 * 商品仓在 OFBiz 侧用 `_GW` 镜像仓承载，并由 Medusa 商品仓库存水平同步增减。
 */
export const ALLOCATION_FACILITIES: Record<string, { fg: string | null; goods: string }> = {
  [M3_DEFAULT_STORE_CODE]: { fg: null, goods: "CARPAI_FAC_GOODS" },
  carton: { fg: "CARPAI_FAC_CTN_FG", goods: "CARPAI_FAC_CTN_GW" },
  cable: { fg: "CARPAI_FAC_CBL_FG", goods: "CARPAI_FAC_CBL_GW" },
  sensor: { fg: "CARPAI_FAC_SEN_FG", goods: "CARPAI_FAC_SEN_GW" },
  steel: { fg: "CARPAI_FAC_STL_01", goods: "CARPAI_FAC_STL_GW" },
}

/** 可售库存统计口径：仅成品仓与商品仓镜像仓；原料/半成品/售后仓不计入可售 ATP。 */
export function isSellableFacility(facilityId: string): boolean {
  if (!facilityId) return false
  if (facilityId.endsWith("_RM") || facilityId.endsWith("_WIP") || facilityId.endsWith("_AS")) {
    return false
  }
  if (facilityId === "CARPAI_FAC_STL_02") return false
  return (
    facilityId.endsWith("_FG") ||
    facilityId.endsWith("_GW") ||
    facilityId === "CARPAI_FAC_STL_01" ||
    facilityId === "CARPAI_FAC_GOODS"
  )
}

export function resolveGoodsFacilityId(storeCode?: string | null): string {
  const code = typeof storeCode === "string" && storeCode.trim() ? storeCode.trim() : M3_DEFAULT_STORE_CODE
  const mapping = ALLOCATION_FACILITIES[code]
  if (!mapping) {
    throw new InventoryAllocationError(`未知店铺 code: ${code}`, "unknown_store")
  }
  return mapping.goods
}

export function resolveAllocationFacilities(
  storeCode: string | null | undefined,
  explicit?: { fromFacilityId?: string | null; toFacilityId?: string | null }
): { storeCode: string; fromFacilityId: string; toFacilityId: string } {
  const code = typeof storeCode === "string" && storeCode.trim() ? storeCode.trim() : M3_DEFAULT_STORE_CODE
  const mapping = ALLOCATION_FACILITIES[code]
  if (!mapping) {
    throw new InventoryAllocationError(`未知店铺 code: ${code}`, "unknown_store")
  }
  const fromFacilityId = explicit?.fromFacilityId?.trim() || mapping.fg
  if (!fromFacilityId) {
    throw new InventoryAllocationError(
      `店铺 ${code} 未配置成品仓，请显式传入 fromFacilityId`,
      "missing_from_facility"
    )
  }
  const toFacilityId = explicit?.toFacilityId?.trim() || mapping.goods
  if (!toFacilityId) {
    throw new InventoryAllocationError(`店铺 ${code} 未配置商品仓`, "missing_to_facility")
  }
  if (fromFacilityId === toFacilityId) {
    throw new InventoryAllocationError("源仓与目标仓不能相同", "same_facility")
  }
  return { storeCode: code, fromFacilityId, toFacilityId }
}

export interface AllocationPlanInput {
  productId: string
  storeCode?: string | null
  quantity: number | string
  fromFacilityId?: string | null
  toFacilityId?: string | null
  requestId: string
  note?: string | null
}

export interface AllocationPlan {
  productId: string
  storeCode: string
  fromFacilityId: string
  toFacilityId: string
  quantity: number
  requestId: string
  note?: string
}

/** 纯函数校验并生成调拨请求，供路由/单测复用。 */
export function buildAllocationPlan(input: AllocationPlanInput): AllocationPlan {
  const productId = typeof input.productId === "string" ? input.productId.trim() : ""
  if (!productId) {
    throw new InventoryAllocationError("缺少 productId", "missing_product")
  }
  const quantity = Number(input.quantity)
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity <= 0) {
    throw new InventoryAllocationError("quantity 必须为正整数", "invalid_quantity")
  }
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : ""
  if (!requestId) {
    throw new InventoryAllocationError("缺少 requestId（幂等键）", "missing_request_id")
  }
  const facilities = resolveAllocationFacilities(input.storeCode, {
    fromFacilityId: input.fromFacilityId,
    toFacilityId: input.toFacilityId,
  })
  return {
    productId,
    storeCode: facilities.storeCode,
    fromFacilityId: facilities.fromFacilityId,
    toFacilityId: facilities.toFacilityId,
    quantity,
    requestId,
    ...(input.note ? { note: input.note } : {}),
  }
}
