import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const AQL_VALUES = ["0.25", "0.4", "0.65", "1.0", "1.5", "2.5", "4.0"]

/**
 * QC AQL 批次判定 + 转移规则代理：POST /admin/qc/judge-lot
 * 体：{ inspectionType?, productId, facilityId?, aql, lotSize, defectQty, lotId?, aproveReduced?, restart?, remarks? }
 * → OFBiz /carpai/qc/v1/analysis/judge-lot（判接收/不接收，应用加严/放宽转移并写判定记录）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const productId = bodyString(body, "productId")
  if (!productId) {
    res.status(422).json({ code: 42263, message: "productId 必填" })
    return
  }
  const aql = bodyString(body, "aql")
  if (!AQL_VALUES.includes(aql)) {
    res.status(422).json({
      code: 42263,
      message: "aql 必须是 0.25/0.4/0.65/1.0/1.5/2.5/4.0",
    })
    return
  }
  const lotSize = Number.parseInt(bodyString(body, "lotSize"), 10)
  if (!Number.isFinite(lotSize) || lotSize < 1) {
    res.status(422).json({ code: 42263, message: "lotSize 必须为正整数" })
    return
  }
  const defectQty = Number.parseInt(bodyString(body, "defectQty"), 10)
  if (!Number.isFinite(defectQty) || defectQty < 0) {
    res.status(422).json({ code: 42263, message: "defectQty 必须为非负整数" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).jugeQcLot({
      inspectionType: bodyString(body, "inspectionType") || undefined,
      productId,
      facilityId: bodyString(body, "facilityId", "facilityId") || undefined,
      aql,
      lotSize,
      defectQty: defectQty,
      lotId: bodyString(body, "lotId") || undefined,
      aproveReduced: bodyString(body, "aproveReduced") || undefined,
      restart: bodyString(body, "restart", "restarted") || undefined,
      remarks: bodyString(body, "remarks") || undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
