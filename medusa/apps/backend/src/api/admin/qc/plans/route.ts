import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * QC 检验方案库代理：GET/POST /admin/qc/plans
 *   GET  → OFBiz /carpai/qc/v1/plans（inspectionType/productId/statusId/planName/limit 过滤）
 *   POST → 新建/更新方案（inspectionType, planName, samplingType?, sampleQty?, planVersion?, productId?,
 *          facilityId?, aqlCode?, planId?, remarks?, items[]）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).listQcPlans({
      inspectionType: queryScalar(query.inspectionType),
      productId: queryScalar(query.productId),
      statusId: queryScalar(query.statusId),
      planName: queryScalar(query.planName),
      limit: queryScalar(query.limit),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const inspectionType = bodyString(body, "inspectionType")
  if (!inspectionType) {
    res.status(422).json({ code: 42263, message: "inspectionType 必填" })
    return
  }
  const planName = bodyString(body, "planName")
  if (!planName) {
    res.status(422).json({ code: 42263, message: "planName 必填" })
    return
  }
  const payload: Record<string, unknown> = {
    inspectionType,
    planName,
    samplingType: bodyString(body, "samplingType") || undefined,
    sampleQty: bodyString(body, "sampleQty") || undefined,
    planVersion: bodyString(body, "planVersion") || undefined,
    productId: bodyString(body, "productId") || undefined,
    facilityId: bodyString(body, "facilityId", "facilityId") || undefined,
    aqlCode: bodyString(body, "aqLCode", "aqlCode") || undefined,
    planId: bodyString(body, "planId") || undefined,
    remarks: bodyString(body, "remarks") || undefined,
  }
  if (Array.isArray(body.items)) {
    payload.items = body.items
  }
  try {
    const result = await resolveOrgAdapter(req).saveQcPlan(payload as never)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
