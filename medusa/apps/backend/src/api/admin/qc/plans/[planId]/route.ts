import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 检验方案详情代理：GET /admin/qc/plans/{planId}
 * → OFBiz /carpai/qc/v1/plans/{planId}（plan + items）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const planId = queryScalar(req.params?.planId)
  if (!planId) {
    res.status(422).json({ code: 42263, message: "planId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcPlan(planId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
