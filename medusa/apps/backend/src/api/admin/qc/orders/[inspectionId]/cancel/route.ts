import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 检验单取消代理：POST /admin/qc/orders/{inspectionId}/cancel
 * 体：{ remarks? } → OFBiz /carpai/qc/v1/orders/{inspectionId}/cancel（→ QC_CANCELLED）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).cancelQcOrder(
      inspectionId,
      bodyString(body, "remarks") || undefined
    )
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
