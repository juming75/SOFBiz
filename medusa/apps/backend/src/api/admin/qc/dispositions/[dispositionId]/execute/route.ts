import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 处置单执行代理：POST /admin/qc/dispositions/{dispositionId}/execute
 * 体：{ reworkWorkEffortId? } → OFBiz /carpai/qc/v1/dispositions/{dispositionId}/execute
 * （QC_DISP_APPROVED → QC_DISP_EXECUTED，检验单落 QC_DISPOSITIONED 终态）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const dispositionId = queryScalar(req.params?.dispositionId)
  if (!dispositionId) {
    res.status(422).json({ code: 42263, message: "dispositionId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).executeQcDisposition(dispositionId, {
      reworkWorkEffortId: bodyString(body, "reworkWorkEffortId") || undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
