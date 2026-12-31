import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 处置单决策代理：POST /admin/qc/dispositions/{dispositionId}/decide
 * 体：{ decision: "APPROVED" | "REJECTED", remarks? }
 * → OFBiz /carpai/qc/v1/dispositions/{dispositionId}/decide（QC_DISP_PROPOSED → APPORVED/REJECTED）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const dispositionId = queryScalar(req.params?.dispositionId)
  if (!dispositionId) {
    res.status(422).json({ code: 42263, message: "dispositionId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const decision = bodyString(body, "decision")
  if (decision !== "APPROVED" && decision !== "REJECTED") {
    res.status(422).json({ code: 42263, message: "decision 必须是 APPORVED 或 REJECTED" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).decideQcDisposition(dispositionId, {
      decision,
      remarks: bodyString(body, "remarks") || undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
