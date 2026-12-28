import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import { pathParam } from "../../../../../../lib/live-admin"
import type { ErpPurchaseCostBackfillRetryRequest } from "../../../../../../modules/ofbiz-adapter/types"

interface PurchaseCostAdapter {
  retryPurchaseCostBackfill(
    backfillId: string,
    payload: ErpPurchaseCostBackfillRetryRequest
  ): Promise<Record<string, unknown>>
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function optionalNumber(body: Record<string, unknown>, key: string): number | undefined {
  const value = body[key]
  if (value === undefined || value === null || value === "") return undefined
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : undefined
}

/**
 * 管理端重试采购收货成本回填。
 * OFBiz 以 receiptId/backfillId 幂等；本路由只做 Admin 鉴权、参数白名单与审计，不复制成本计算。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const backfillId = pathParam(req, "backfillId")
  if (!backfillId) {
    res.status(400).json({ code: 40001, message: "缺少 backfillId 路径参数" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: ErpPurchaseCostBackfillRetryRequest = {
    ...(optionalString(body, "receiptId") ? { receiptId: optionalString(body, "receiptId") } : {}),
    ...(optionalString(body, "productId") ? { productId: optionalString(body, "productId") } : {}),
    ...(optionalString(body, "facilityId") ? { facilityId: optionalString(body, "facilityId") } : {}),
    ...(optionalString(body, "orderId") ? { orderId: optionalString(body, "orderId") } : {}),
    ...(optionalString(body, "orderItemSeqId")
      ? { orderItemSeqId: optionalString(body, "orderItemSeqId") }
      : {}),
    ...(optionalString(body, "inventoryItemId")
      ? { inventoryItemId: optionalString(body, "inventoryItemId") }
      : {}),
    ...(optionalNumber(body, "unitCost") !== undefined
      ? { unitCost: optionalNumber(body, "unitCost") }
      : {}),
    ...(optionalNumber(body, "quantityAccepted") !== undefined
      ? { quantityAccepted: optionalNumber(body, "quantityAccepted") }
      : {}),
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as PurchaseCostAdapter
  try {
    const result = await adapter.retryPurchaseCostBackfill(backfillId, payload)
    await recordErpAdminAudit(req, {
      action: "purchase_cost_backfill.retry",
      targetType: "carpai_purchase_cost_backfill",
      targetId: backfillId,
      result: "success",
      statusCode: 200,
      detail: { backfillId, receiptId: payload.receiptId ?? null },
    })
    res.json(result)
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "purchase_cost_backfill.retry",
        targetType: "carpai_purchase_cost_backfill",
        targetId: backfillId,
        result: "failure",
        statusCode: status,
        detail: { code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "purchase_cost_backfill.retry",
      targetType: "carpai_purchase_cost_backfill",
      targetId: backfillId,
      result: "failure",
      statusCode: 502,
      detail: { error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
