import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveMessageDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveResourceInSession, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  moderateLiveMessage(
    liveMessageId: string,
    payload: { action?: string; auditStatusId?: string }
  ): Promise<LiveMessageDto>
}

/**
 * POST /admin/live/messages/{liveMessageId}/moderate
 * body: action=APPROVE|BLOCK（或 auditStatusId=MSG_VISIBLE|MSG_BLOCKED）。
 * 由 OFBiz 写入审核人 auditedByUserLogin 与 auditedDate。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveMessageId = pathParam(req, "liveMessageId")
  if (!liveMessageId) {
    res.status(400).json({ code: 40001, message: "缺少 liveMessageId" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : ""
  const auditStatusId = typeof body.auditStatusId === "string" ? body.auditStatusId.trim().toUpperCase() : ""
  if (!action && !auditStatusId) {
    res.status(400).json({ code: 40001, message: "缺少 action（APPROVE|BLOCK）或 auditStatusId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "message", liveMessageId))) return
    const message = await adapter.moderateLiveMessage(
      liveMessageId,
      action ? { action } : { auditStatusId }
    )
    res.json({ message })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
