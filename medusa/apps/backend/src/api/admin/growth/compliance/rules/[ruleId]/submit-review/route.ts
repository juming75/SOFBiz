import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import {
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../../../lib/seller/compliance-proxy"

/** POST /admin/growth/compliance/rules/:ruleId/submit-review — 提交商家财务复核（DRAFT → PENDING_REVIEW）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const ruleId = pathParam(req, "ruleId")
  try {
    const result = await adapter.submitComplianceRule(ruleId)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_rule.submit_review",
      targetType: "carpai_compliance_rule",
      targetId: ruleId,
      statusCode: 200,
      detail: { statusId: result.rule?.statusId ?? null, replayed: result.replayed },
    })
    res.json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
