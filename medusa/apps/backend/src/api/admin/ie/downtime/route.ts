import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * IE 停机台账代理（IE-COST-1）：GET 透传 OFBiz /carpai/ie/v1/downtime 列表
 * （carpaiIecListDowntime：facilityId/原因/窗口过滤，totalMinutes 合计）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  try {
    const result = await resolveOrgAdapter(req).listIeDowntime(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
