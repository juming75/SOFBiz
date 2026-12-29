import type { HttpTypes } from "@medusajs/types"

export type StockTone = "ok" | "low" | "make" | "unknown"

export interface StockState {
  tone: StockTone
  /** OFBiz 可承诺量快照；未同步时为 null。 */
  atp: number | null
  label: string
}

/**
 * 把 OFBiz 同步到 product.metadata.ofbiz_atp 的可承诺量翻译成卡片/详情可用的
 * 真实供货状态。没有库存快照时不臆造“现货”，统一显示“库存待同步”。
 */
export function getStockState(product: HttpTypes.StoreProduct): StockState {
  const metadata = (product.metadata ?? {}) as Record<string, unknown>
  const rawAtp = metadata.ofbiz_atp
  const atp =
    typeof rawAtp === "number" && Number.isFinite(rawAtp)
      ? rawAtp
      : typeof rawAtp === "string" && rawAtp.trim() !== "" && Number.isFinite(Number(rawAtp))
        ? Number(rawAtp)
        : null

  if (atp === null) {
    return { tone: "unknown", atp: null, label: "库存待同步" }
  }
  if (atp <= 0) {
    return { tone: "make", atp, label: "按需排产" }
  }
  if (atp < 100) {
    return { tone: "low", atp, label: `仅剩 ${atp}` }
  }
  return { tone: "ok", atp, label: `现货 ${atp.toLocaleString("zh-CN")}` }
}

/** 从 metadata 读取分仓可承诺量（ofbiz_atp_by_facility），用于详情页履约表。 */
export function getFacilityStock(product: HttpTypes.StoreProduct): Array<{ facilityId: string; atp: number }> {
  const metadata = (product.metadata ?? {}) as Record<string, unknown>
  const byFacility = metadata.ofbiz_atp_by_facility
  if (!byFacility || typeof byFacility !== "object") return []
  return Object.entries(byFacility as Record<string, unknown>)
    .map(([facilityId, value]) => ({
      facilityId,
      atp: Number(value),
    }))
    .filter((row) => Number.isFinite(row.atp))
    .sort((left, right) => right.atp - left.atp)
}
