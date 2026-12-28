import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryString } from "../../../../../lib/live-admin"
import { resolveSellerComplianceAdapter, sendComplianceError } from "../../../../../lib/seller/compliance-proxy"

/** GET /admin/growth/compliance/lookup — 品类×市场合规清单（代理 OFBiz C9，未复核不视为通过）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const params: Record<string, string | number | undefined> = {
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    productId: queryString(req.query.productId),
    asOf: queryString(req.query.asOf),
  }
  try {
    res.json(await adapter.lookupCompliance(params))
  } catch (error) {
    sendComplianceError(res, error)
  }
}
