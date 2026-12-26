import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveProductDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveProducts(liveSessionId: string): Promise<{ items: LiveProductDto[]; count: number }>
  addLiveProduct(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveProductDto>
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
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const data = await adapter.listLiveProducts(sessionId)
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/**
 * POST /admin/live/sessions/{liveSessionId}/products — 加入小黄车（幂等 upsert）。
 * body: productId(必填), livePrice, stockQuota, displaySeq, lpStatusId, currencyUomId
 * 直播价不得高于原价（OFBiz 400/40002 透传）。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const productId = typeof body.productId === "string" ? body.productId.trim() : ""
  if (!productId) {
    res.status(400).json({ code: 40001, message: "缺少 productId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const product = await adapter.addLiveProduct(sessionId, { ...body, productId })
    res.status(201).json({ product })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
