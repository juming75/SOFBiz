import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 高级报表·成本模板代理：GET /admin/mes/reports/cost?dateFrom=&dateTo=&facilityId=
 * 转发 OFBiz GET /carpai/mes/v1/reports/cost（材料消耗台账按产品汇总）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await resolveOrgAdapter(req).getReportCost({
      dateFrom: queryScalar(req.query?.dateFrom),
      dateTo: queryScalar(req.query?.dateTo),
      facilityId: queryScalar(req.query?.facilityId),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
