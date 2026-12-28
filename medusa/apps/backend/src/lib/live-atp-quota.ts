export type LiveStockSource = "INDEPENDENT" | "FACILITY_ATP"

export interface LiveAtpQuotaInput {
  stockSourceTypeId?: string | null
  independentQuota?: number | string | null
  atpAvailable?: number | string | null
  safetyStock?: number | string | null
  /** 已在直播购物车/未完成订单中预占的软数量；OF Biz 硬扣减前仅作运营提示。 */
  softReserved?: number | string | null
  atpAvailableOnHand?: number | string | null
  atpDegradedReason?: string | null
}

export interface LiveEffectiveQuota {
  source: LiveStockSource
  effectiveQuota: number | null
  independentQuota: number | null
  atpAvailable: number | null
  safetyStock: number
  softReserved: number
  degraded: boolean
  reason: string | null
  hardDeductionAuthority: "OFBIZ_ORDER_TRANSACTION"
}

function toNonNegativeInt(value: number | string | null | undefined, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback
  const numeric = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(0, Math.floor(numeric))
}

/**
 * 直播配额解析：
 * - INDEPENDENT：沿用直播间手工 stockQuota/stockSold，不读 ATP；
 * - FACILITY_ATP：以 OFBiz 可售 ATP - 安全库存 - 软预占作为软上限，并与手工配额取 min。
 *
 * 这不是强库存预留；最终一致性由 OFBiz carpaiCreateOrder 同事务硬扣减、短缺登记和禁止负库存保证。
 */
export function resolveLiveEffectiveQuota(input: LiveAtpQuotaInput): LiveEffectiveQuota {
  const independentQuota = input.independentQuota === null || input.independentQuota === undefined || input.independentQuota === ""
    ? null
    : toNonNegativeInt(input.independentQuota)
  const safetyStock = toNonNegativeInt(input.safetyStock)
  const softReserved = toNonNegativeInt(input.softReserved)
  const source: LiveStockSource = input.stockSourceTypeId === "FACILITY_ATP" ? "FACILITY_ATP" : "INDEPENDENT"

  if (source === "INDEPENDENT") {
    return {
      source,
      effectiveQuota: independentQuota,
      independentQuota,
      atpAvailable: null,
      safetyStock,
      softReserved,
      degraded: false,
      reason: null,
      hardDeductionAuthority: "OFBIZ_ORDER_TRANSACTION",
    }
  }

  if (input.atpAvailable === null || input.atpAvailable === undefined || input.atpAvailable === "") {
    return {
      source,
      effectiveQuota: independentQuota,
      independentQuota,
      atpAvailable: null,
      safetyStock,
      softReserved,
      degraded: true,
      reason: input.atpDegradedReason || "OFBIZ_ATP_UNAVAILABLE_FALLBACK_INDEPENDENT",
      hardDeductionAuthority: "OFBIZ_ORDER_TRANSACTION",
    }
  }

  const atpAvailable = toNonNegativeInt(input.atpAvailable)
  const atpSellable = Math.max(0, atpAvailable - safetyStock - softReserved)
  const effectiveQuota = independentQuota === null ? atpSellable : Math.min(independentQuota, atpSellable)
  return {
    source,
    effectiveQuota,
    independentQuota,
    atpAvailable,
    safetyStock,
    softReserved,
    degraded: Boolean(input.atpDegradedReason),
    reason: input.atpDegradedReason || null,
    hardDeductionAuthority: "OFBIZ_ORDER_TRANSACTION",
  }
}

export function validateLiveQuotaRequest(
  quota: LiveEffectiveQuota,
  requestedQuantity: number | string | null | undefined
): { ok: boolean; code?: "LIVE_QUOTA_NOT_CONFIGURED" | "LIVE_QUOTA_EXCEEDED"; message?: string } {
  const quantity = toNonNegativeInt(requestedQuantity, 0)
  if (quantity <= 0) {
    return { ok: false, code: "LIVE_QUOTA_EXCEEDED", message: "购买数量必须大于 0" }
  }
  if (quota.effectiveQuota === null) {
    return { ok: false, code: "LIVE_QUOTA_NOT_CONFIGURED", message: "直播库存配额未配置" }
  }
  if (quantity > quota.effectiveQuota) {
    return {
      ok: false,
      code: "LIVE_QUOTA_EXCEEDED",
      message: `请求数量 ${quantity} 超过直播软配额 ${quota.effectiveQuota}；最终库存以 OFBiz 订单硬扣减为准`,
    }
  }
  return { ok: true }
}
