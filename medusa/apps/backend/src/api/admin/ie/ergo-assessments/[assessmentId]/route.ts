import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * IE 人机工效评估单查代理：GET 透传 OFBiz /carpai/ie/v1/ergo-assessments/{assessmentId}
 * （carpaiIec4ListErgoAssessments 以 assessmentId 单查，不存在 40453）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const assessmentId = req.params.assessmentId
  const query: Record<string, string> = { assessmentId }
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
