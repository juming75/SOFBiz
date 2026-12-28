import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../../../lib/seller/profit-proxy"

/** POST /admin/growth/costs/rates/[rateId]/disable — 停用成本费率（代理 OFBiz P3）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const rateId = pathParam(req, "rateId")
  const body = (req.body ?? {}) as Record<string, unknown>
  if (!rateId) {
    res.status(400).json({ code: 40003, message: "缺少 rateId" })
    return
  }
  const adapter = resolveSellerProfitAdapter(req)
  try {
    const result = await adapter.disableCostRate(rateId, {
      ...(typeof body.note === "string" && body.note.trim() ? { note: body.note.trim() } : {}),
    })
    await recordErpAdminAudit(req, {
      action: "growth.cost_rate.disable",
      targetType: "carpai_cost_rate",
      targetId: rateId,
      statusCode: 200,
      detail: { replayed: result.replayed },
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
