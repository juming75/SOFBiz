import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import {
  pickComplianceFields,
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../../lib/seller/compliance-proxy"

const GATE_FIELDS = ["channelId", "listingId", "productId", "categoryCode", "marketCode", "channelCode", "requestId"] as const

/** POST /admin/growth/compliance/gate/check — 合规门禁检查（代理 OFBiz C10，记录审计）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickComplianceFields(body, GATE_FIELDS)
  try {
    const result = await adapter.checkComplianceGate(payload)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_gate.check",
      targetType: "carpai_compliance_gate_check",
      targetId: typeof result.gateCheck?.checkId === "string" ? result.gateCheck.checkId : null,
      statusCode: result.replayed ? 200 : 201,
      detail: {
        result: result.gateCheck?.result ?? null,
        listingId: payload.listingId ?? null,
        productId: payload.productId ?? null,
        categoryCode: payload.categoryCode ?? null,
        marketCode: payload.marketCode ?? null,
        replayed: result.replayed,
      },
    })
    res.status(result.replayed ? 200 : 201).json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
