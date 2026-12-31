import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 方案停用代理：POST /admin/qc/plans/{planId}/disable
 * → OFBiz /carpai/qc/v1/plans/{planId}/disable（ACTIVE → DISABLED）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const planId = queryScalar(req.params?.planId)
  if (!planId) {
    res.status(422).json({ code: 42263, message: "planId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).disableQcPlan(planId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
