import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 高级报表·质量模板代理：GET /admin/mes/reports/quality?dateFrom=&dateTo=&facilityId=
 * 转发 OFBiz GET /carpai/mes/v1/reports/quality（一次合格率/缺陷帕累托/检验类型分布）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await resolveOrgAdapter(req).getReportQuality({
      dateFrom: queryScalar(req.query?.dateFrom),
      dateTo: queryScalar(req.query?.dateTo),
      facilityId: queryScalar(req.query?.facilityId),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
