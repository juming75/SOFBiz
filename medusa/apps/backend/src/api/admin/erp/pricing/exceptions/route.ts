import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { PricingGuardError, buildPriceExceptionRequest } from "../../../../../lib/pricing-guard"
import type { ErpPriceException, ErpPriceExceptionRequest } from "../../../../../modules/ofbiz-adapter/types"

interface AdapterLike {
  requestPriceException(payload: ErpPriceExceptionRequest): Promise<ErpPriceException>
}

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/** 申请低于进货价的例外审批（促销/清仓/其他）；提交后需审批人 APPROVED 才可用于价格守卫。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const productId = bodyString(body, "productId", "product_id", "ofbizProductId")

  let payload: ReturnType<typeof buildPriceExceptionRequest>
  try {
    payload = buildPriceExceptionRequest({
      productId,
      floorPrice: body.floorPrice as number | string,
      reasonTypeId: bodyString(body, "reasonTypeId", "reason_type_id"),
      validTo: bodyString(body, "validTo", "valid_to"),
      validFrom: bodyString(body, "validFrom", "valid_from") || null,
      channelType: bodyString(body, "channelType", "channel_type") || null,
      note: bodyString(body, "note") || null,
    })
  } catch (error) {
    if (error instanceof PricingGuardError) {
      res.status(error.httpStatus).json({ code: error.code, message: error.message })
      return
    }
    throw error
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as AdapterLike
  try {
    const exception = await adapter.requestPriceException(payload as ErpPriceExceptionRequest)
    await recordErpAdminAudit(req, {
      action: "pricing.exception.request",
      targetType: "carpai_price_exception",
      targetId: typeof exception.exceptionId === "string" ? exception.exceptionId : null,
      statusCode: 201,
      detail: { productId, floorPrice: payload.floorPrice, reasonTypeId: payload.reasonTypeId },
    })
    res.status(201).json({ exception })
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "pricing.exception.request",
        targetType: "carpai_price_exception",
        targetId: null,
        result: "failure",
        statusCode: status,
        detail: { productId, code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    res.status(502).json({ code: 50202, message })
  }
}
