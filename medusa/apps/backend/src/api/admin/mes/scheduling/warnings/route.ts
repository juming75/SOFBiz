import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 排产预警清单代理：GET /admin/mes/scheduling/warnings
 *   → OFBiz /carpai/mes/v1/scheduling/warnings（carpaiSchedulingWarnings）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const data = await resolveOrgAdapter(req).getSchedulingWarnings({
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}