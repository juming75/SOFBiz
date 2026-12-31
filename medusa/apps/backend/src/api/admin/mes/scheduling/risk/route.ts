import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 交期风险代理：GET /admin/mes/scheduling/risk
 *   → OFBiz /carpai/mes/v1/scheduling/risk（carpaiSchedulingRisk，工单交期 vs 负荷窗口）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const data = await resolveOrgAdapter(req).getSchedulingRisk({
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}