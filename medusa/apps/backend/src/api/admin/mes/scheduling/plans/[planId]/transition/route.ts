import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { resolveOrgAdapter, sendOrgError } from "../../../../../../../lib/org-admin"

/**
 * APS 排程方案状态流转代理：POST /admin/mes/scheduling/plans/:planId/transition
 *   → OFBiz /carpai/mes/v1/scheduling/plans/{id}/transition（carpaiSchedulePlanTransition）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const planId = (req.params as Record<string, string>).planId
  const body = (req.body ?? {}) as Record<string, unknown>
  const targetStatus = typeof body.targetStatus === "string" ? body.targetStatus : ""
  if (!targetStatus) {
    res.status(422).json({ message: "targetStatus 必填" })
    return
  }
  try {
    const data = await resolveOrgAdapter(req).transitionSchedulePlan(planId, targetStatus)
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}