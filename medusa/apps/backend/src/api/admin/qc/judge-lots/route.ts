import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const AQL_VALUES = ["0.25", "0.4", "0.65", "1.0", "1.5", "2.5", "4.0"]

/**
 * QC AQL 批次判定记录 + 当前转移状态代理：GET /admin/qc/judge-lots?productId=&aql=&inspectionType=&facilityId=&limit=
 * → OFBiz /carpai/qc/v1/analysis/judge-lots（judments 按 judjeId 正序 + state 严格度/转移得分/窗口）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  const productId = queryScalar(query.productId)
  if (!productId) {
    res.status(422).json({ code: 42263, message: "productId 必填" })
    return
  }
  const aql = queryScalar(query.aql) ?? ""
  if (!AQL_VALUES.includes(aql)) {
    res.status(422).json({
      code: 42263,
      message: "aql 必须是 0.25/0.4/0.65/1.0/1.5/2.5/4.0",
    })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).listQcLotJudgements({
      productId,
      aql,
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId) ?? queryScalar(query.facilityId),
      limit: queryScalar(query.limit),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
