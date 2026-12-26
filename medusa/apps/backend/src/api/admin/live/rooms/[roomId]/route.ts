import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import type { LiveRoomDto } from "../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../lib/live-admin"
import { requireLiveRoomAccess, type LiveAdminGuardAdapter } from "../../../../../lib/live-admin-guard"

interface AdapterLike {
  updateLiveRoom(liveRoomId: string, payload: Record<string, unknown>): Promise<LiveRoomDto>
}

/**
 * PATCH /admin/live/rooms/{liveRoomId}
 * 更新直播间设置：roomName/hostType/robotConfigId/coverUrl/intro/moderationMode/statusId。
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveRoomId = pathParam(req, "roomId")
  if (!liveRoomId) {
    res.status(400).json({ code: 40001, message: "缺少 liveRoomId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveRoomAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, liveRoomId))) return
    const room = await adapter.updateLiveRoom(liveRoomId, body)
    res.json({ room })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
