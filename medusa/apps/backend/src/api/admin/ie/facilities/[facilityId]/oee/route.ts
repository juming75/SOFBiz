import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * IE OEE 三因子代理：GET 透传 OFBiz /carpai/ie/v1/facilities/{facilityId}/oee
 * （carpaiIec2GetOee：windowFrom/windowThru/lineId 过滤，窗口格式 yyyy-MM-ddTHH:mm）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const facilityId = queryScalar(req.params?.facilityId)
  if (!facilityId) {
    res.status(422).json({ code: 42267, message: "facilityId 必填" })
    return
  }
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  try {
    const result = await resolveOrgAdapter(req).getIeOee(facilityId, query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
