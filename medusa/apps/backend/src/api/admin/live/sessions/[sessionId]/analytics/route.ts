import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveSessionAnalytics } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  getLiveSessionAnalytics(liveSessionId: string): Promise<LiveSessionAnalytics>
}

/** GET /admin/live/sessions/{liveSessionId}/analytics — 单场转化漏斗与复盘统计（T12/T22） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const analytics = await adapter.getLiveSessionAnalytics(sessionId)
    res.json({ analytics })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
