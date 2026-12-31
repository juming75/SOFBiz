import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 检验单提交结果代理：POST /admin/qc/orders/{inspectionId}/result
 * 体：{ records: [{ seqId?, planItemId?, itemName, itemType?, measuredValue?, verdict, defecQty?, defecCode?, remark? }],
 *        completed?: boolean, remarks? }
 * → OFBiz /carpai/qc/v1/orders/{inspectionId}/result（幂等合并 + 定稿 QC_PASSED/QC_FAILED）
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  if (!Array.isArray(body.records)) {
    res.status(422).json({ code: 42263, message: "records 必须为数组" })
    return
  }
  const payload: Record<string, unknown> = {
    records: body.records,
    remarks: bodyString(body, "remarks") || undefined,
  }
  if (typeof body.completed === "boolean") {
    payload.completed = body.completed
  } else {
    const completed = bodyString(body, "completed")
    if (completed) payload.completed = completed
  }
  try {
    const result = await resolveOrgAdapter(req).submitQcOrderResult(inspectionId, payload as never)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
