import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveCouponGrantDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveCouponGrants(liveSessionId: string): Promise<{ items: LiveCouponGrantDto[]; count: number }>
}

/** GET /admin/live/sessions/{liveSessionId}/coupons — 直播发券记录（复盘/审计导出） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const data = await adapter.listLiveCouponGrants(sessionId)
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
