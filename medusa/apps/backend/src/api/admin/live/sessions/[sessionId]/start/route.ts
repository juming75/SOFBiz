import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveSessionDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"

interface AdapterLike {
  startLiveSession(liveSessionId: string): Promise<LiveSessionDto>
}

/** POST /admin/live/sessions/{liveSessionId}/start — 开播（幂等） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const session = await adapter.startLiveSession(sessionId)
    res.json({ session })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
