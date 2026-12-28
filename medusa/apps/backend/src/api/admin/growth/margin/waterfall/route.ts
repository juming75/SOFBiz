import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

/** GET /admin/growth/margin/waterfall — 查询落地成本快照与要素明细（代理 OFBiz P7）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  try {
    const result = await adapter.queryMarginWaterfall({
      orderId: queryString(req.query.orderId),
      productId: queryString(req.query.productId),
      storeId: queryString(req.query.storeId),
      from: queryString(req.query.from),
      to: queryString(req.query.to),
      statusId: queryString(req.query.statusId),
      currencyUomId: queryString(req.query.currencyUomId),
      limit: queryInt(req.query.limit, 50, 1, 200),
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
