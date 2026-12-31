import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 排班表代理：GET /admin/mes/scheduling/board
 *   → OFBiz /carpai/mes/v1/scheduling/board（carpaiSchedulingBoard，日期×班次×工位矩阵）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const data = await resolveOrgAdapter(req).getSchedulingBoard({
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}