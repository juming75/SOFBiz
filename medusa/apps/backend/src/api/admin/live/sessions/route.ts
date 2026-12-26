import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import type { LiveSessionDto } from "../../../../modules/ofbiz-adapter/live-types"
import { sendLiveAdminError } from "../../../../lib/live-admin"
import { requireLiveRoomAccess, type LiveAdminGuardAdapter } from "../../../../lib/live-admin-guard"

interface AdapterLike {
  createLiveSession(payload: Record<string, unknown>): Promise<LiveSessionDto>
}

/**
 * POST /admin/live/sessions — 为直播间创建场次（默认 LS_SCHEDULED）。
 * body: liveRoomId(必填), scheduledStartDate, statusId, liveSessionId(可选)
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const liveRoomId = typeof body.liveRoomId === "string" ? body.liveRoomId.trim() : ""
  if (!liveRoomId) {
    res.status(400).json({ code: 40001, message: "缺少 liveRoomId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveRoomAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, liveRoomId))) return
    const session = await adapter.createLiveSession({ ...body, liveRoomId })
    res.status(201).json({ session })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
