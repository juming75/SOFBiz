import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 检验单开检代理：POST /admin/qc/orders/{inspectionId}/start
 * → OFBiz /carpai/qc/v1/orders/{inspectionId}/start（QC_CREATED → QC_IN_PROGRESS）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).startQcOrder(inspectionId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
