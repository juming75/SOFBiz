import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 排产负荷总览代理：GET /admin/mes/scheduling/load
 *   → OFBiz /carpai/mes/v1/scheduling/load（carpaiSchedulingLoadOverview）。
 * 入参：facilityId/dateFrom/dateTo（窗口缺省由 OFBiz 侧决定）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const data = await resolveOrgAdapter(req).getSchedulingLoad({
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}