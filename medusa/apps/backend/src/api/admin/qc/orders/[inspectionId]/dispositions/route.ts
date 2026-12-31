import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 处置单提出代理：POST /admin/qc/orders/{inspectionId}/dispositions
 * 体：{ dispositionType, qtyConceded?, qtyToRework?, qtyToReturn?, qtyScrapped?, reason?, remarks? }
 * → OFBiz /carpai/qc/v1/orders/{inspectionId}/dispositions（QC_FAILED 单发起 → QC_DISP_PROPOSED）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const dispositionType = bodyString(body, "dispositionType")
  if (!dispositionType) {
    res.status(422).json({ code: 42263, message: "dispositionType 必填" })
    return
  }
  const payload: Record<string, unknown> = {
    dispositionType,
    qtyConceded: bodyString(body, "qtyConceded") || undefined,
    qtyToRework: bodyString(body, "qtyToRework") || undefined,
    qtyToReturn: bodyString(body, "qtyToReturn") || undefined,
    qtyScrapped: bodyString(body, "qtyScrapped") || undefined,
    reason: bodyString(body, "reason") || undefined,
    remarks: bodyString(body, "remarks") || undefined,
  }
  try {
    const result = await resolveOrgAdapter(req).createQcDisposition(inspectionId, payload as never)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
