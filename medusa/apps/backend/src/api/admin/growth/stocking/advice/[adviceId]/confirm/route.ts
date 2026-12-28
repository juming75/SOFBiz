import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import { pickStockingFields, resolveSellerStockingAdapter, sendStockingError } from "../../../../../../../lib/seller/stocking-proxy"

const CONFIRM_FIELDS = ["decision", "confirmedQtyMin", "confirmedQtyMax", "note"] as const

/** POST /admin/growth/stocking/advice/[adviceId]/confirm — 人工确认（代理 OFBiz S12，只写决策表+审计）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adviceId = pathParam(req, "adviceId")
  if (!adviceId) {
    res.status(400).json({ code: 40003, message: "缺少 adviceId" })
    return
  }
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickStockingFields(body, CONFIRM_FIELDS)
  try {
    const result = await adapter.confirmStockingAdvice(adviceId, payload)
    const status = result.replayed ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "growth.stocking_advice.confirm",
      targetType: "carpai_stocking_confirmation",
      targetId: typeof result.confirmation?.confirmationId === "string" ? result.confirmation.confirmationId : null,
      statusCode: status,
      detail: {
        adviceId,
        decision: payload.decision ?? null,
        replayed: result.replayed,
      },
    })
    res.status(status).json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
