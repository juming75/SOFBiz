import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 方案启用代理：POST /admin/qc/plans/{planId}/activate
 * → OFBiz /carpai/qc/v1/plans/{planId}/activate（DRAFT/DISABLED → ACTIVE）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const planId = queryScalar(req.params?.planId)
  if (!planId) {
    res.status(422).json({ code: 42263, message: "planId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).activateQcPlan(planId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
