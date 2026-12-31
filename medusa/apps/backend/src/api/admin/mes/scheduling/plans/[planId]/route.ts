import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { resolveOrgAdapter, sendOrgError } from "../../../../../../lib/org-admin"

/**
 * APS 排程方案详情代理：GET /admin/mes/scheduling/plans/:planId
 *   → OFBiz /carpai/mes/v1/scheduling/plans/{id}（carpaiSchedulePlanDetail）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const planId = (req.params as Record<string, string>).planId
  try {
    const data = await resolveOrgAdapter(req).getSchedulePlanDetail(planId)
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}