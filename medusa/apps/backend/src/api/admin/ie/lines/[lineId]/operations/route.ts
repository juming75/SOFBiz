import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * IE 线工序保存代理：POST 透传 OFBiz /carpai/ie/v1/lines/{lineId}/operations
 * （carpaiIec2SaveLineOperation；lineId 由 URL 段透传）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const lineId = queryScalar(req.params?.lineId)
  if (!lineId) {
    res.status(422).json({ code: 42267, message: "lineId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = { lineId }
  for (const key of [
    "lineOpId",
    "opSeqId",
    "operationName",
    "cycleTimeStd",
    "laborCount",
    "workstationFacilityId",
    "remarks",
  ]) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) {
      payload[key] = value.trim()
    } else if (typeof value === "number" && Number.isFinite(value)) {
      payload[key] = value
    }
  }
  try {
    const result = await resolveOrgAdapter(req).saveIeLineOperation(lineId, payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
