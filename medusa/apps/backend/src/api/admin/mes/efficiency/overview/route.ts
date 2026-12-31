import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 工效总览代理：GET /admin/mes/efficiency/overview?dateFrom=&dateTo=&facilityId=
 * 转发 OFBiz GET /carpai/mes/v1/efficiency/overview（只读）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await resolveOrgAdapter(req).getEfficiencyOverview({
      dateFrom: queryScalar(req.query?.dateFrom),
      dateTo: queryScalar(req.query?.dateTo),
      facilityId: queryScalar(req.query?.facilityId),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
