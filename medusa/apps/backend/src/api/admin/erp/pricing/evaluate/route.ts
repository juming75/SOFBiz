import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import type {
  ErpPriceGuardRequest,
  ErpPriceGuardResult,
  ErpProductCost,
} from "../../../../../modules/ofbiz-adapter/types"

interface AdapterLike {
  getProductCost(productId: string): Promise<ErpProductCost>
  evaluatePrice(payload: ErpPriceGuardRequest): Promise<ErpPriceGuardResult>
}

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/**
 * 价格守卫预检（管理端）：返回成本构成与 PASS / ALLOWED_BY_EXCEPTION / 阻断原因。
 * 权威判定在 OFBiz `carpaiEvaluatePrice`；本端点用于运营台在调价前预检并留痕。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const productId = bodyString(body, "productId", "product_id", "ofbizProductId")
  const unitPrice = Number(body.unitPrice ?? body.unit_price)

  if (!productId || !Number.isFinite(unitPrice)) {
    res.status(422).json({ code: 42201, message: "缺少 productId/unitPrice" })
    return
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as AdapterLike
  try {
    const [cost, evaluation] = await Promise.all([
      adapter.getProductCost(productId),
      adapter.evaluatePrice({
        productId,
        unitPrice,
        channelType: (bodyString(body, "channelType", "channel_type") || "ALL").toUpperCase() as
          | "LIVE"
          | "ONLINE"
          | "ALL",
        ...(bodyString(body, "exceptionId", "exception_id")
          ? { exceptionId: bodyString(body, "exceptionId", "exception_id") }
          : {}),
      }),
    ])
    await recordErpAdminAudit(req, {
      action: "pricing.evaluate",
      targetType: "ofbiz_product_cost",
      targetId: productId,
      statusCode: 200,
      detail: { unitPrice, decision: evaluation.decision ?? null, landedCost: cost.landedCost ?? null },
    })
    res.json({ cost, evaluation })
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "pricing.evaluate",
        targetType: "ofbiz_product_cost",
        targetId: productId,
        result: "failure",
        statusCode: status,
        detail: { unitPrice, code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    res.status(502).json({ code: 50202, message })
  }
}
