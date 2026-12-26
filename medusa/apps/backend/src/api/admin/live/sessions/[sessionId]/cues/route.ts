import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveCueDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveCues(liveSessionId: string): Promise<{ items: LiveCueDto[]; count: number }>
  createLiveCue(liveSessionId: string, payload: Record<string, unknown>): Promise<LiveCueDto>
}

/** GET /admin/live/sessions/{liveSessionId}/cues — 场次讲解脚本（按 cueSeq 升序） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const data = await adapter.listLiveCues(sessionId)
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/**
 * POST /admin/live/sessions/{liveSessionId}/cues — 新增 cue。
 * body: cueType(必填 TALK|PRODUCT_CARD|COUPON), cueText, productId(PRODUCT_CARD 必填),
 *       productPromoId, cueSeq(缺省追加末尾), triggerOffsetSec, durationSec, cueStatusId
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const cueType = typeof body.cueType === "string" ? body.cueType.trim() : ""
  if (!cueType) {
    res.status(400).json({ code: 40001, message: "缺少 cueType" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const cue = await adapter.createLiveCue(sessionId, body)
    res.status(201).json({ cue })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
