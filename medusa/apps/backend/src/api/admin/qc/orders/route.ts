import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * QC 检验单代理：GET/POST /admin/qc/orders
 *   GET  → /carpai/qc/v1/orders（statusId/inspectionType/facilityId/productId/workEffortId/inspectionNo/dateFrom/dateTo/limit）
 *   POST → 发起检验单（inspectionType, productId, sourceQty, sourceType?, workEffortId?, opSeqId?,
 *          insp ectorPartyId?, facilityId?, plannedDate?, planId?, planRevisionId?, sampleQty?, lotId?, snId?, sourceRefId?, remarks?）
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  try {
    const result = await resolveOrgAdapter(req).listQcOrders({
      statusId: queryScalar(query.statusId),
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId),
      productId: queryScalar(query.productId),
      workEffortId: queryScalar(query.workEffortId),
      inspectionNo: queryScalar(query.inspectionNo),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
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
  const productId = bodyString(body, "productId")
  if (!productId) {
    res.status(422).json({ code: 42263, message: "productId 必填" })
    return
  }
  const payload: Record<string, unknown> = {
    inspectionType,
    productId,
    sourceQty: bodyString(body, "sourceQty") || undefined,
    sourceType: bodyString(body, "sourceType") || undefined,
    workEffortId: bodyString(body, "workEffortId") || undefined,
    opSeqId: bodyString(body, "opSeqId") || undefined,
    inspectorPartyId: bodyString(body, "inspectorPartyId") || undefined,
    facilityId: bodyString(body, "facilityId", "facilityId") || undefined,
    plannedDate: bodyString(body, "plannedDate") || undefined,
    planId: bodyString(body, "planId") || undefined,
    planRevisionId: bodyString(body, "planRevisionId") || undefined,
    sampleQty: bodyString(body, "sampleQty") || undefined,
    lotId: bodyString(body, "lotId") || undefined,
    snId: bodyString(body, "snId") || undefined,
    sourceRefId: bodyString(body, "sourceRefId") || undefined,
    remarks: bodyString(body, "remarks") || undefined,
  }
  try {
    const result = await resolveOrgAdapter(req).createQcOrder(payload as never)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
