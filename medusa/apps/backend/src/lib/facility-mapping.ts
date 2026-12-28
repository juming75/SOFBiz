import { ALLOCATION_FACILITIES, InventoryAllocationError } from "./inventory-allocation"
import { M3_DEFAULT_STORE_CODE } from "./m3-multi-store"

/**
 * D2 主体-店铺-商品-仓库角色映射的 Medusa 侧纯函数。
 *
 * OFBiz（CarpaiFacilityMapping + carpaiResolveFacilityMapping）是映射权威，
 * 本模块只对 OFBiz 返回/StoreProfile 投影的快照做本地评分解析，评分口径与
 * `CarpaiFacilityMappingServices.groovy` 保持一致：
 * 精确商品 1000、商品前缀 500、品类 100、店铺 50、主体 20，再加 priority。
 */

export type FacilityMappingRole =
  | "RAW"
  | "WIP"
  | "FG"
  | "GW"
  | "AS"
  | "BATCH"
  | "IN_TRANSIT"
  | "OVERSEAS"
  | string

export interface FacilityMappingSnapshot {
  mappingId?: string | null
  partyId?: string | null
  storeId?: string | null
  storeCode?: string | null
  productId?: string | null
  productPrefix?: string | null
  categoryId?: string | null
  facilityRole?: FacilityMappingRole | null
  facilityId: string
  priority?: number | null
  statusId?: string | null
  validFrom?: string | Date | null
  validTo?: string | Date | null
  sourceType?: string | null
  note?: string | null
  createdByUserLogin?: string | null
  createdDate?: string | null
  updatedByUserLogin?: string | null
  updatedDate?: string | null
}

export interface FacilityMappingCriteria {
  productId?: string | null
  categoryId?: string | null
  storeCode?: string | null
  partyId?: string | null
  facilityRole?: FacilityMappingRole | null
  /** 解析时点（默认当前时间），便于单测固定有效期窗口。 */
  asOf?: Date | string | number | null
}

export type FacilityAllocationSource = "MAPPING" | "EXPLICIT" | "STATIC_FALLBACK"

export interface ResolvedAllocationFacilities {
  fromFacilityId: string
  toFacilityId: string
  source: FacilityAllocationSource
}

export interface ResolveAllocationFacilitiesExplicit {
  fromFacilityId?: string | null
  toFacilityId?: string | null
  productId?: string | null
  categoryId?: string | null
  partyId?: string | null
  asOf?: Date | string | number | null
}

function trimOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function upperOrNull(value: unknown): string | null {
  const trimmed = trimOrNull(value)
  return trimmed ? trimmed.toUpperCase() : null
}

function toTime(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  if (value instanceof Date) {
    const time = value.getTime()
    return Number.isNaN(time) ? null : time
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null
  }
  const raw = value.trim()
  if (!raw) return null
  // OFBiz Timestamp.toString() 形如 "2026-12-28 14:30:00.0"，转成 ISO 风格再解析。
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(raw)
    ? raw.replace(" ", "T")
    : raw
  const time = Date.parse(normalized)
  return Number.isNaN(time) ? null : time
}

/**
 * 商品前缀匹配，口径同 OFBiz `matchesProductPrefix`：
 * 商品 ID 等于前缀，或以前缀 + "-" 开头（`CTN` 命中 `CTN`、`CTN-001`，不命中 `CTNX-1`）。
 */
export function matchesFacilityProductPrefix(
  productId: string | null | undefined,
  productPrefix: string | null | undefined
): boolean {
  const product = trimOrNull(productId)
  const prefix = trimOrNull(productPrefix)
  if (!product || !prefix) return false
  return product === prefix || product.startsWith(`${prefix}-`)
}

/**
 * 按 OFBiz 同口径从映射快照中评分选择一条最合适的 ACTIVE 且在有效期内的映射。
 * 无命中返回 null；同分时保留数组中靠前的映射（与 Groovy `max` 行为一致）。
 */
export function selectFacilityMapping(
  mappings: Array<FacilityMappingSnapshot | null | undefined> | null | undefined,
  criteria: FacilityMappingCriteria = {}
): FacilityMappingSnapshot | null {
  if (!Array.isArray(mappings)) return null

  const asOf = toTime(criteria.asOf ?? null) ?? Date.now()
  const role = upperOrNull(criteria.facilityRole)
  const productId = trimOrNull(criteria.productId)
  const categoryId = trimOrNull(criteria.categoryId)
  const storeCode = trimOrNull(criteria.storeCode)
  const partyId = trimOrNull(criteria.partyId)

  let selected: FacilityMappingSnapshot | null = null
  let bestScore: number | null = null

  for (const candidate of mappings) {
    if (!candidate) continue
    const facilityId = trimOrNull(candidate.facilityId)
    if (!facilityId) continue

    // OFBiz resolve 仅查询 statusId=ACTIVE 的记录。
    if (upperOrNull(candidate.statusId) !== "ACTIVE") continue
    if (role && upperOrNull(candidate.facilityRole) !== role) continue

    const validFrom = toTime(candidate.validFrom ?? null)
    const validTo = toTime(candidate.validTo ?? null)
    if (validFrom !== null && asOf < validFrom) continue
    if (validTo !== null && asOf > validTo) continue

    const mappingProductId = trimOrNull(candidate.productId)
    const mappingPrefix = trimOrNull(candidate.productPrefix)
    const mappingCategoryId = trimOrNull(candidate.categoryId)
    const mappingStoreCode = trimOrNull(candidate.storeCode)
    const mappingPartyId = trimOrNull(candidate.partyId)

    // 映射上配置了某维度，则候选入参必须匹配；未配置表示该维度通配。
    if (mappingProductId && mappingProductId !== productId) continue
    if (mappingPrefix && !matchesFacilityProductPrefix(productId, mappingPrefix)) continue
    if (mappingCategoryId && mappingCategoryId !== categoryId) continue
    if (mappingStoreCode && mappingStoreCode !== storeCode) continue
    if (mappingPartyId && mappingPartyId !== partyId) continue

    let score = 0
    if (mappingProductId) score += 1000
    if (mappingPrefix) score += 500
    if (mappingCategoryId) score += 100
    if (mappingStoreCode) score += 50
    if (mappingPartyId) score += 20
    const priority = Number(candidate.priority ?? 0)
    score += Number.isFinite(priority) ? priority : 0

    if (bestScore === null || score > bestScore) {
      bestScore = score
      selected = candidate
    }
  }

  return selected
}

/**
 * 解析一次成品仓 -> 商品仓划拨所需的源/目标仓。
 *
 * - GW（商品仓镜像仓）必填：优先显式 toFacilityId，其次 GW 角色映射；
 * - FG（成品仓）可由 explicit.fromFacilityId 或 FG 角色映射提供；
 * - 映射缺失时回退到旧的静态 ALLOCATION_FACILITIES，并标记 source=STATIC_FALLBACK；
 * - 源仓与目标仓相同直接拒绝（与 inventory-allocation 既有口径一致）。
 */
export function resolveAllocationFacilitiesFromMappings(
  storeCode: string | null | undefined,
  mappings: Array<FacilityMappingSnapshot | null | undefined> | null | undefined,
  explicit: ResolveAllocationFacilitiesExplicit = {}
): ResolvedAllocationFacilities {
  const code =
    typeof storeCode === "string" && storeCode.trim() ? storeCode.trim() : M3_DEFAULT_STORE_CODE

  const criteria: FacilityMappingCriteria = {
    storeCode: code,
    productId: explicit.productId ?? null,
    categoryId: explicit.categoryId ?? null,
    partyId: explicit.partyId ?? null,
    asOf: explicit.asOf ?? null,
  }

  const gwMapping = selectFacilityMapping(mappings, { ...criteria, facilityRole: "GW" })
  const fgMapping = selectFacilityMapping(mappings, { ...criteria, facilityRole: "FG" })

  const explicitFrom = trimOrNull(explicit.fromFacilityId)
  const explicitTo = trimOrNull(explicit.toFacilityId)

  let fromFacilityId = explicitFrom ?? trimOrNull(fgMapping?.facilityId) ?? ""
  let toFacilityId = explicitTo ?? trimOrNull(gwMapping?.facilityId) ?? ""
  let source: FacilityAllocationSource = explicitFrom || explicitTo ? "EXPLICIT" : "MAPPING"

  if (!toFacilityId) {
    // 兼容旧静态店铺仓表；静态表也没有该店铺时按未知店铺 fail-closed。
    const legacy = ALLOCATION_FACILITIES[code]
    if (!legacy) {
      throw new InventoryAllocationError(`未知店铺 code: ${code}`, "unknown_store")
    }
    toFacilityId = legacy.goods
    if (!fromFacilityId) {
      fromFacilityId = legacy.fg ?? ""
    }
    source = "STATIC_FALLBACK"
  }

  if (!fromFacilityId) {
    throw new InventoryAllocationError(
      `店铺 ${code} 未配置成品仓（FG），请显式传入 fromFacilityId`,
      "missing_from_facility"
    )
  }
  if (!toFacilityId) {
    throw new InventoryAllocationError(`店铺 ${code} 未配置商品仓（GW）`, "missing_to_facility")
  }
  if (fromFacilityId === toFacilityId) {
    throw new InventoryAllocationError("源仓与目标仓不能相同", "same_facility")
  }

  return { fromFacilityId, toFacilityId, source }
}
