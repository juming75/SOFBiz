import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import type { LiveCueDto } from "../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../lib/live-admin"
import { requireLiveResourceInSession, type LiveAdminGuardAdapter } from "../../../../../lib/live-admin-guard"

interface AdapterLike {
  updateLiveCue(scriptCueId: string, payload: Record<string, unknown>): Promise<LiveCueDto>
  deleteLiveCue(scriptCueId: string): Promise<{ deleted: string }>
}

/**
 * PATCH /admin/live/cues/{scriptCueId}
 * 编辑 cue 或排序（cueSeq）；支持 cueText/cueType/productId/productPromoId/actionPayload/
 * triggerOffsetSec/durationSec/cueStatusId。
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const scriptCueId = pathParam(req, "scriptCueId")
  if (!scriptCueId) {
    res.status(400).json({ code: 40001, message: "缺少 scriptCueId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "cue", scriptCueId))) return
    const cue = await adapter.updateLiveCue(scriptCueId, body)
    res.json({ cue })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/** DELETE /admin/live/cues/{scriptCueId} — 删除 cue */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  const scriptCueId = pathParam(req, "scriptCueId")
  if (!scriptCueId) {
    res.status(400).json({ code: 40001, message: "缺少 scriptCueId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "cue", scriptCueId))) return
    const result = await adapter.deleteLiveCue(scriptCueId)
    res.json(result)
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
