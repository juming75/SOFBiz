import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * IE 产品级人效代理：GET 透传 OFBiz /carpai/ie/v1/products/{productId}/labor-efficiency
 * （carpaiIec2GetLaborEfficiency：标准小时 vs 实际小时、efficiencyPct、人工成本）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = queryScalar(req.params?.productId)
  if (!productId) {
    res.status(422).json({ code: 42267, message: "productId 必填" })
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
    const result = await resolveOrgAdapter(req).getIeLaborEfficiency(productId, query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
