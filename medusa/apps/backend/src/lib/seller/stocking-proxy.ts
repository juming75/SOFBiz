import type { MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type {
  StockingAdviceComputeResult,
  StockingAdviceQueryResult,
  StockingConfirmResult,
  StockingConfirmationListResult,
  StockingInboundCreateResult,
  StockingInboundListResult,
  StockingParamCreateResult,
  StockingParamListResult,
  StockingRuleActivateResult,
  StockingRuleCreateResult,
  StockingRuleListResult,
  StockingWarehouseCreateResult,
  StockingWarehouseListResult,
} from "../../modules/ofbiz-adapter/seller-stocking-types"

export interface SellerStockingAdapterLike {
  listOverseasWarehouses(params?: Record<string, string | number | undefined>): Promise<StockingWarehouseListResult>
  createOverseasWarehouse(payload: Record<string, unknown>): Promise<StockingWarehouseCreateResult>
  listStockingParams(params?: Record<string, string | number | undefined>): Promise<StockingParamListResult>
  createStockingParam(payload: Record<string, unknown>): Promise<StockingParamCreateResult>
  listStockingInbounds(params?: Record<string, string | number | undefined>): Promise<StockingInboundListResult>
  createStockingInbound(payload: Record<string, unknown>): Promise<StockingInboundCreateResult>
  listStockingRules(params?: Record<string, string | number | undefined>): Promise<StockingRuleListResult>
  createStockingRule(payload: Record<string, unknown>): Promise<StockingRuleCreateResult>
  activateStockingRule(ruleVersionId: string): Promise<StockingRuleActivateResult>
  computeStockingAdvice(payload: Record<string, unknown>): Promise<StockingAdviceComputeResult>
  queryStockingAdvice(params?: Record<string, string | number | undefined>): Promise<StockingAdviceQueryResult>
  confirmStockingAdvice(adviceId: string, payload: Record<string, unknown>): Promise<StockingConfirmResult>
  listStockingConfirmations(adviceId: string): Promise<StockingConfirmationListResult>
}

export function resolveSellerStockingAdapter(req: { scope: { resolve(name: string): unknown } }): SellerStockingAdapterLike {
  return req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SellerStockingAdapterLike
}

export function sendStockingError(res: MedusaResponse, error: unknown): void {
  if (error instanceof OfbizApiError) {
    const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
    res.status(status).json({ code: error.code, message: error.message })
    return
  }
  res.status(502).json({ code: 50202, message: error instanceof Error ? error.message : String(error) })
}

/** 从请求体中挑出白名单字段（忽略空字符串与 null）。 */
export function pickStockingFields(body: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const field of fields) {
    const value = body[field]
    if (value !== undefined && value !== null && value !== "") {
      payload[field] = value
    }
  }
  return payload
}
