import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryString } from "../../../../../lib/live-admin"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

/** GET /admin/growth/margin/summary — 聚合真实毛利与覆盖率（代理 OFBiz P8）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  try {
    const result = await adapter.getMarginSummary({
      from: queryString(req.query.from) ?? "",
      to: queryString(req.query.to) ?? "",
      ...(queryString(req.query.storeId) ? { storeId: queryString(req.query.storeId) } : {}),
      ...(queryString(req.query.groupBy) ? { groupBy: queryString(req.query.groupBy) } : {}),
      ...(queryString(req.query.currencyUomId) ? { currencyUomId: queryString(req.query.currencyUomId) } : {}),
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
