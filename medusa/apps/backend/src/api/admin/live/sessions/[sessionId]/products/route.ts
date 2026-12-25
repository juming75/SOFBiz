import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveProductDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"

interface AdapterLike {
  listLiveProducts(liveSessionId: string): Promise<{ items: LiveProductDto[]; count: number }>
}

/** GET /admin/live/sessions/{liveSessionId}/products — 小黄车商品与归因计数（点击/成交/GMV/配额） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const data = await adapter.listLiveProducts(sessionId)
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
