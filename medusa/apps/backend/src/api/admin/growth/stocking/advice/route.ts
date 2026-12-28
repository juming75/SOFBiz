import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { resolveSellerStockingAdapter, sendStockingError } from "../../../../../lib/seller/stocking-proxy"

/** GET /admin/growth/stocking/advice — 查询备货建议（代理 OFBiz S11，默认每仓×商品最新）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const params: Record<string, string | number | undefined> = {
    warehouseId: queryString(req.query.warehouseId),
    productId: queryString(req.query.productId),
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    adviceType: queryString(req.query.adviceType),
    batchId: queryString(req.query.batchId),
    asOfDate: queryString(req.query.asOfDate),
    latestOnly: queryString(req.query.latestOnly),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.queryStockingAdvice(params))
  } catch (error) {
    sendStockingError(res, error)
  }
}
