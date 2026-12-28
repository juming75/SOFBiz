import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import {
  bodyObject,
  pathParam,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../../lib/growth/http"
import { isRfqStatus } from "../../../../../lib/growth/validation"
import type { GrowthRfqRecord, GrowthServiceLike } from "../../../../../lib/growth/types"
import { resolveAdminScopeId, SCOPE_ID_HEADER } from "../../../../../lib/seller/scope-runtime"
import { enforceGrowthScope } from "../../../../../lib/seller/scope-guard"

function adminActor(req: MedusaRequest): string {
  const authContext = (req as unknown as { auth_context?: { actor_id?: unknown } }).auth_context
  return typeof authContext?.actor_id === "string" ? authContext.actor_id : "admin"
}

/** GET /admin/growth/rfq/[id] — 线索详情（管理员可见完整联系方式；跨 scope 按 404 处理不泄漏存在性） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const scopeResolution = resolveAdminScopeId({
    queryScope: req.query.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, 400, 40003, scopeResolution.message)
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeResolution.scopeId))) {
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const [rfq] = await service.listGrowthRfqs({ id }, { take: 1 })
    if (!rfq || (rfq as GrowthRfqRecord).scope_id !== scopeResolution.scopeId) {
      sendGrowthError(res, 404, 40415, "RFQ 线索不存在")
      return
    }
    res.json({ rfq })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.rfq.detail", error)
  }
}

/** PATCH /admin/growth/rfq/[id] — 状态流转与备注追加（原子更新单行） */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const body = bodyObject(req)
  const hasStatus = body.status !== undefined
  const hasNote = body.note !== undefined

  if (!hasStatus && !hasNote) {
    sendGrowthError(res, 400, 40003, "需提供 status 或 note")
    return
  }
  if (hasStatus && !isRfqStatus(body.status)) {
    sendGrowthError(res, 400, 40003, "status 必须为 NEW/CONTACTED/QUALIFIED/CLOSED")
    return
  }
  let noteText: string | null = null
  if (hasNote) {
    if (typeof body.note !== "string" || !body.note.trim() || body.note.trim().length > 2000) {
      sendGrowthError(res, 400, 40003, "note 必须为 1-2000 字符字符串")
      return
    }
    noteText = body.note.trim()
  }
  const scopeResolution = resolveAdminScopeId({
    queryScope: req.query.scope_id,
    bodyScope: body.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, 400, 40003, scopeResolution.message)
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeResolution.scopeId))) {
    return
  }

  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const [existing] = await service.listGrowthRfqs({ id }, { take: 1 })
    if (!existing || (existing as GrowthRfqRecord).scope_id !== scopeResolution.scopeId) {
      sendGrowthError(res, 404, 40415, "RFQ 线索不存在")
      return
    }
    const actor = adminActor(req)
    if (hasStatus) {
      const result = await service.transitionRfq(
        id,
        body.status as Parameters<GrowthServiceLike["transitionRfq"]>[1],
        noteText ? { text: noteText, by: actor } : null
      )
      if (!result.ok) {
        if (result.reason === "not_found") {
          sendGrowthError(res, 404, 40415, "RFQ 线索不存在")
        } else {
          sendGrowthError(res, 409, 40906, "RFQ 状态迁移非法")
        }
        return
      }
      res.json({ rfq: result.rfq, transitioned: result.transitioned })
      return
    }
    const rfq = await service.appendRfqNote(id, { text: noteText as string, by: actor })
    if (!rfq) {
      sendGrowthError(res, 404, 40415, "RFQ 线索不存在")
      return
    }
    res.json({ rfq, transitioned: false })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.rfq.update", error)
  }
}
