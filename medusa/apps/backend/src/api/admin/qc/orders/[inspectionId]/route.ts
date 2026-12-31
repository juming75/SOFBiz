import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * QC 检验单详情代理：GET /admin/qc/orders/{inspectionId}
 * → OFBiz /carpai/qc/v1/orders/{inspectionId}（order + records + dispositions）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcOrder(inspectionId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
