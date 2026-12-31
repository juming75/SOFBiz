import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 检验汇总检查表代理：GET /admin/qc/stats/check-sheet?inspectionType=&facilityId=&dateFrom=&dateTo=
 * → OFBiz /carpai/qc/v1/analysis/check-sheet（汇总 订单数/检验数/不合格数 + 状态分布 + 行表）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).getQcCheckSheet({
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
