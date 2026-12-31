import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 高级报表·效率模板代理：GET /admin/mes/reports/efficiency?dateFrom=&dateTo=&facilityId=&limit=
 * 转发 OFBiz GET /carpai/mes/v1/reports/efficiency（只读，三张固定模板之一）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const limitRaw = queryScalar(req.query?.limit)
  try {
    const result = await resolveOrgAdapter(req).getReportEfficiency({
      dateFrom: queryScalar(req.query?.dateFrom),
      dateTo: queryScalar(req.query?.dateTo),
      facilityId: queryScalar(req.query?.facilityId),
      limit: limitRaw ? Number(limitRaw) : undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
