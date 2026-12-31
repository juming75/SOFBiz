import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * APS 排程方案列表代理：GET /admin/mes/scheduling/plans
 *   → OFBiz /carpai/mes/v1/scheduling/plans（carpaiSchedulePlanList）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const data = await resolveOrgAdapter(req).listSchedulePlans({
      facilityId: queryScalar(query.facilityId),
      statusId: queryScalar(query.statusId),
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}