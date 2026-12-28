import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../../lib/live-admin"
import { resolveSellerComplianceAdapter, sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/** GET /admin/growth/compliance/gate/checks — 查询合规门禁检查记录（代理 OFBiz C11）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const params: Record<string, string | number | undefined> = {
    channelId: queryString(req.query.channelId),
    listingId: queryString(req.query.listingId),
    productId: queryString(req.query.productId),
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    result: queryString(req.query.result),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listComplianceGateChecks(params))
  } catch (error) {
    sendComplianceError(res, error)
  }
}
