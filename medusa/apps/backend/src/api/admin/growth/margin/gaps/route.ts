import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryString } from "../../../../../lib/live-admin"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

/** GET /admin/growth/margin/gaps — 检查必需成本要素配置缺口（代理 OFBiz P9）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  try {
    const result = await adapter.listMarginGaps({
      productId: queryString(req.query.productId),
      marketCode: queryString(req.query.marketCode),
      channelCode: queryString(req.query.channelCode),
      asOf: queryString(req.query.asOf),
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
