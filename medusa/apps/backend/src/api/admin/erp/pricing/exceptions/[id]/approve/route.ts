import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../../../modules/ofbiz-adapter/client"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import type { ErpPriceException } from "../../../../../../../modules/ofbiz-adapter/types"

interface AdapterLike {
  approvePriceException(
    exceptionId: string,
    payload: { decision: "APPROVED" | "REJECTED"; validFrom?: string; validTo?: string; note?: string }
  ): Promise<ErpPriceException>
}

/**
 * 价格例外审批（人工确认）：仅具备 CARPAI_PRICE_APPROVER 的 OFBiz 账号可通过；
 * 审批结果与操作人写 OFBiz CarpaiPriceAudit，Medusa 侧写管理端审计日志。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const exceptionId = pathParam(req, "id")
  const body = (req.body ?? {}) as Record<string, unknown>
  const decision = (typeof body.decision === "string" ? body.decision : "").trim().toUpperCase()
  if (!exceptionId || (decision !== "APPROVED" && decision !== "REJECTED")) {
    res.status(422).json({ code: 42201, message: "缺少 exceptionId/decision（APPROVED|REJECTED）" })
    return
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as AdapterLike
  try {
    const exception = await adapter.approvePriceException(exceptionId, {
      decision,
      ...(typeof body.validFrom === "string" && body.validFrom.trim() ? { validFrom: body.validFrom.trim() } : {}),
      ...(typeof body.validTo === "string" && body.validTo.trim() ? { validTo: body.validTo.trim() } : {}),
      ...(typeof body.note === "string" && body.note.trim() ? { note: body.note.trim() } : {}),
    })
    await recordErpAdminAudit(req, {
      action: "pricing.exception.approve",
      targetType: "carpai_price_exception",
      targetId: exceptionId,
      statusCode: 200,
      detail: { decision },
    })
    res.json({ exception })
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "pricing.exception.approve",
        targetType: "carpai_price_exception",
        targetId: exceptionId,
        result: "failure",
        statusCode: status,
        detail: { decision, code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    res.status(502).json({ code: 50202, message })
  }
}
