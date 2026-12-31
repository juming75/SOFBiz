import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 直方图代理：GET /admin/qc/stats/histogram?inspectionType=&facilityId=&dateFrom=&dateTo=&itemName=
 * → OFBiz /carpai/qc/v1/analysis/histogram（计量值分组频数 + 均值/标准差/最小/最大）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).getQcHistogram({
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      itemName: queryScalar(query.itemName),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
