import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../../../modules/ofbiz-adapter"
import { pathParam, sendLiveAdminError } from "../../../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../../../lib/live-admin-guard"

interface AdapterLike {
  runLiveCue(
    liveSessionId: string,
    scriptCueId: string,
    payload?: Record<string, unknown>
  ): Promise<Record<string, unknown>>
}

/**
 * POST /admin/live/sessions/{liveSessionId}/cues/{scriptCueId}/run
 * 运营手动触发 cue 讲解（TALK 发 ROBOT 消息 / PRODUCT_CARD 置顶小黄车 / COUPON 发券），幂等防重播。
 * body: force=Y 可强制重播。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  const scriptCueId = pathParam(req, "scriptCueId")
  if (!sessionId || !scriptCueId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId 或 scriptCueId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const result = await adapter.runLiveCue(sessionId, scriptCueId, body)
    res.json({ result })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
