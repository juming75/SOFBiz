import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { resolveSellerStockingAdapter, sendStockingError } from "../../../../../../../lib/seller/stocking-proxy"

/** GET /admin/growth/stocking/advice/[adviceId]/confirmations — 查询确认记录（代理 OFBiz S13）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adviceId = pathParam(req, "adviceId")
  if (!adviceId) {
    res.status(400).json({ code: 40003, message: "缺少 adviceId" })
    return
  }
  const adapter = resolveSellerStockingAdapter(req)
  try {
    res.json(await adapter.listStockingConfirmations(adviceId))
  } catch (error) {
    sendStockingError(res, error)
  }
}
