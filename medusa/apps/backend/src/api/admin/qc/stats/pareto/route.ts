import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 不良帕累托图代理：GET /admin/qc/stats/pareto?inspectionType=&facilityId=&dateFrom=&dateTo=&strataBy=&topN=
 * → OFBiz /carpai/qc/v1/analysis/pareto（按缺陷代码/检验项聚合 + 占比累计 + 关键少数标记）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).getQcPareto({
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      strataBy: queryScalar(query.strataBy),
      topN: queryScalar(query.topN),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
