import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import type { LiveProductDto } from "../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../lib/live-admin"
import { requireLiveResourceInSession, type LiveAdminGuardAdapter } from "../../../../../lib/live-admin-guard"

interface AdapterLike {
  updateLiveProduct(liveProductId: string, payload: Record<string, unknown>): Promise<LiveProductDto>
  removeLiveProduct(liveProductId: string): Promise<{ deleted: string }>
}

/**
 * PATCH /admin/live/products/{liveProductId}
 * 修改直播价/配额/排序/上架状态；livePrice 高于原价时 OFBiz 返回 400/40002。
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveProductId = pathParam(req, "liveProductId")
  if (!liveProductId) {
    res.status(400).json({ code: 40001, message: "缺少 liveProductId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "product", liveProductId))) return
    const product = await adapter.updateLiveProduct(liveProductId, body)
    res.json({ product })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/** DELETE /admin/live/products/{liveProductId} — 移出小黄车 */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveProductId = pathParam(req, "liveProductId")
  if (!liveProductId) {
    res.status(400).json({ code: 40001, message: "缺少 liveProductId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "product", liveProductId))) return
    const result = await adapter.removeLiveProduct(liveProductId)
    res.json(result)
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
