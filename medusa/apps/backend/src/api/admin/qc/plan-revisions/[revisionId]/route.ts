import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 方案版本快照详情代理：GET /admin/qc/plan-revisions/{revisionId}
 * → OFBiz /carpai/qc/v1/plan-revisions/{revisionId}（含快照检验项明细 items）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const revisionId = queryScalar(req.params?.revisionId)
  if (!revisionId) {
    res.status(422).json({ code: 42263, message: "revisionId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcPlanRevision(revisionId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}