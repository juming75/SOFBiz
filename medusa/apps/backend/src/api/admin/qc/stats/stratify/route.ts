import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 层别分析代理：GET /admin/qc/stats/stratify?inspectionType=&facilityId=&dateFrom=&dateTo=&strataBy=
 * → OFBiz /carpai/qc/v1/analysis/stratify（按 检验项/缺陷代码/产品/车间 层别汇总）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).getQcStratify({
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      strataBy: queryScalar(query.strataBy),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
