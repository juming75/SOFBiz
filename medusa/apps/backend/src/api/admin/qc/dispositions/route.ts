import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * QC 处置单代理：GET /admin/qc/dispositions
 *   → /carpai/qc/v1/dispositions（statusId/dispositionType/inspectionId/dateFrom/dateTo/limit）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).listQcDispositions({
      statusId: queryScalar(query.statusId),
      dispositionType: queryScalar(query.dispositionType),
      inspectionId: queryScalar(query.inspectionId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      limit: queryScalar(query.limit),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
