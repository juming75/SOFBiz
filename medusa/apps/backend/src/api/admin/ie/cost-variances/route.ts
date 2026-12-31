import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * IE 标准成本差异代理：GET 透传 OFBiz /carpai/ie/v1/cost-variances 列表
 * （carpaiIec2ListCostVariances，totalAmount 正=净超支）；
 * POST 透传 carpaiIec2CalculateCostVariance（5 类型，UPSERT 重算）。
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
    const result = await resolveOrgAdapter(req).listIeCostVariances(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const key of [
    "productId",
    "workEffortId",
    "varianceType",
    "stdAmount",
    "actualAmount",
    "stdHours",
    "actualHours",
    "rateStd",
    "rateActual",
    "asOfDate",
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
    const result = await resolveOrgAdapter(req).saveIeCostVariance(payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
