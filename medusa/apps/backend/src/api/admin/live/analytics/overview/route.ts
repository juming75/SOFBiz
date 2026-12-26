import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import type { LiveOverviewAnalytics } from "../../../../../modules/ofbiz-adapter/live-types"
import { queryString, sendLiveAdminError } from "../../../../../lib/live-admin"
import { getAllowedLiveStores, requireLiveStoreAccess } from "../../../../../lib/live-admin-guard"

interface AdapterLike {
  getLiveOverviewAnalytics(params: { storeId?: string; liveRoomId?: string }): Promise<LiveOverviewAnalytics>
}

/** GET /admin/live/analytics/overview?storeId=&liveRoomId= — 多场次复盘汇总（T12/T22 看板） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  try {
    const storeId = queryString(req.query.storeId)
    const allowedStores = await getAllowedLiveStores(req)
    if (allowedStores !== null) {
      if (!storeId) {
        res.status(400).json({ code: 40001, message: "多店隔离下需指定 storeId" })
        return
      }
      if (!(await requireLiveStoreAccess(req, res, storeId))) return
    }
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const analytics = await adapter.getLiveOverviewAnalytics({
      storeId,
      liveRoomId: queryString(req.query.liveRoomId),
    })
    res.json({ analytics })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
