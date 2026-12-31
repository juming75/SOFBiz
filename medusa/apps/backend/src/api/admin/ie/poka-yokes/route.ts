import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * IE 防错检查点代理：GET 透传 OFBiz /carpai/ie/v1/poka-yokes 列表
 * （carpaiIec2ListPokaYokes：lineId/statusId/checkType 过滤）；
 * POST 透传 carpaiIec2SavePokaYoke（创建/更新/执行留痕，FAIL 累加 failCount）。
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
    const result = await resolveOrgAdapter(req).listIePokaYokes(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const key of [
    "checkpointId",
    "lineId",
    "opSeqId",
    "checkType",
    "checkItemName",
    "failureAction",
    "statusId",
    "lastCheckResult",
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
    const result = await resolveOrgAdapter(req).saveIePokaYoke(payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
