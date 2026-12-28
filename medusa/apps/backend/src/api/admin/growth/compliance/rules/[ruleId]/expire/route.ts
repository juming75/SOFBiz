import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import {
  pickComplianceFields,
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../../../lib/seller/compliance-proxy"

const EXPIRE_FIELDS = ["reason", "note"] as const

/** POST /admin/growth/compliance/rules/:ruleId/expire — 标记规则过期（保留版本与审计）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const ruleId = pathParam(req, "ruleId")
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickComplianceFields(body, EXPIRE_FIELDS)
  try {
    const result = await adapter.expireComplianceRule(ruleId, payload)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_rule.expire",
      targetType: "carpai_compliance_rule",
      targetId: ruleId,
      statusCode: 200,
      detail: { reason: payload.reason ?? null, statusId: result.rule?.statusId ?? null, replayed: result.replayed },
    })
    res.json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
