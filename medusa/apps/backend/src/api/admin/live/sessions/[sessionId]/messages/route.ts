import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type { LiveMessageDto } from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, queryInt, queryString, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveSessionAccess, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveMessages(
    liveSessionId: string,
    params: { auditStatusId?: string; limit?: number }
  ): Promise<{ items: LiveMessageDto[]; count: number }>
}

/**
 * GET /admin/live/sessions/{liveSessionId}/messages?auditStatusId=ALL&limit=100
 * 弹幕与合规审计查看（默认 ALL：运营可见待审/拦截消息）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const sessionId = pathParam(req, "sessionId")
  if (!sessionId) {
    res.status(400).json({ code: 40001, message: "缺少 sessionId" })
    return
  }
  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveSessionAccess(req, res, adapter as unknown as LiveAdminGuardAdapter, sessionId))) return
    const data = await adapter.listLiveMessages(sessionId, {
      auditStatusId: queryString(req.query.auditStatusId) ?? "ALL",
      limit: queryInt(req.query.limit, 100, 1, 500),
    })
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
