import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * IE 人机工效评估代理：GET 透传 OFBiz /carpai/ie/v1/ergo-assessments 列表
 * （carpaiIec4ListErgoAssessments，riskSummary 分级聚合 + 窗口/分页）；
 * POST 透传 carpaiIec4SaveErgoAssessment（登记/更新，riskLevel 服务端推导）。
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
    const result = await resolveOrgAdapter(req).listIeErgoAssessments(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const key of [
    "assessmentId",
    "facilityId",
    "lineId",
    "opSeqId",
    "workerUserLogin",
    "method",
    "score",
    "bodyRegions",
    "statusId",
    "correctiveAction",
    "assessmentDate",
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
    const result = await resolveOrgAdapter(req).saveIeErgoAssessment(payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
