import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 检验模板库版本化代理：
 *   GET  /admin/qc/plans/{planId}/revisions  → OFBiz /carpai/qc/v1/plans/{planId}/revisions（版本历史）
 *   POST 同路径                              → 发布不可变版本快照（body.changeRemarks）
 * planId 由 URL 段透传，Medusa 只做会话代理与入参裁剪。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const planId = queryScalar(req.params?.planId)
  if (!planId) {
    res.status(422).json({ code: 42263, message: "planId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcPlanRevisions(planId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const planId = queryScalar(req.params?.planId)
  if (!planId) {
    res.status(422).json({ code: 42263, message: "planId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: { changeRemarks?: string } = {}
  const remarks = bodyString(body, "changeRemarks", "remarks")
  if (remarks) {
    payload.changeRemarks = remarks
  }
  try {
    const result = await resolveOrgAdapter(req).publishQcPlanRevision(planId, payload)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}