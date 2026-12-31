import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * IE 设施利用率代理（IE-COST-1）：GET 透传 OFBiz /carpai/ie/v1/facilities/{facilityId}/utilization
 * （carpaiIecGetFacilityUtilization：utilizationPct = 1 − 停机并集/窗口自然分钟）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const facilityId = queryScalar(req.params?.facilityId)
  if (!facilityId) {
    res.status(422).json({ code: 42267, message: "facilityId 必填" })
    return
  }
  const query: { windowFrom?: string; windowThru?: string } = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (key === "windowFrom" && scalar !== undefined) {
      query.windowFrom = scalar
    } else if (key === "windowThru" && scalar !== undefined) {
      query.windowThru = scalar
    }
  }
  try {
    const result = await resolveOrgAdapter(req).getIeUtilization(facilityId, query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
