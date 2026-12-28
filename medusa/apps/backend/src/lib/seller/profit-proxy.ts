import type { MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type {
  CostRateListResult,
  FxRateListResult,
  MarginComputeResult,
  MarginGapsResult,
  MarginSummaryData,
  MarginWaterfallResult,
} from "../../modules/ofbiz-adapter/seller-profit-types"

export interface SellerProfitAdapterLike {
  listCostRates(params?: Record<string, string | number | undefined>): Promise<CostRateListResult>
  createCostRate(payload: Record<string, unknown>): Promise<{ rate: Record<string, unknown>; replayed: boolean }>
  disableCostRate(rateId: string, payload?: { note?: string }): Promise<{ rateId: string; statusId: string; replayed: boolean }>
  listFxRates(params?: Record<string, string | number | undefined>): Promise<FxRateListResult>
  createFxRate(payload: Record<string, unknown>): Promise<{ fxRate: Record<string, unknown>; replayed: boolean }>
  computeMarginWaterfall(payload: {
    orderId?: string
    orderIds?: string[]
    recalculate?: boolean
  }): Promise<MarginComputeResult>
  queryMarginWaterfall(params?: Record<string, string | number | undefined>): Promise<MarginWaterfallResult>
  getMarginSummary(params: {
    from: string
    to: string
    storeId?: string
    groupBy?: string
    currencyUomId?: string
  }): Promise<MarginSummaryData>
  listMarginGaps(params?: Record<string, string | number | undefined>): Promise<MarginGapsResult>
}

export function resolveSellerProfitAdapter(req: { scope: { resolve(name: string): unknown } }): SellerProfitAdapterLike {
  return req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SellerProfitAdapterLike
}

export function sendProfitError(res: MedusaResponse, error: unknown): void {
  if (error instanceof OfbizApiError) {
    const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
    res.status(status).json({ code: error.code, message: error.message })
    return
  }
  res.status(502).json({ code: 50202, message: error instanceof Error ? error.message : String(error) })
}
