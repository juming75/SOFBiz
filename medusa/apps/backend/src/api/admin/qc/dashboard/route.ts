import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const INSPECTION_TYPES = ["IQC", "IPQC", "OQC", "FCT"]

/**
 * QC 检验看板代理：GET 透传 OFBiz /carpai/qc/v1/dashboard 过滤参数
 * （facilityId/inspectionType/dateFrom/dateTo）。OFBiz 侧为只读聚合（auth=true JWT 会话）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  if (query.inspectionType) {
    const normalized = query.inspectionType.toUpperCase()
    if (!INSPECTION_TYPES.includes(normalized)) {
      res.status(422).json({
        code: 42263,
        message: "inspectionType 必须是 IQC/IPQC/OQC/FCT",
      })
      return
    }
    query.inspectionType = normalized
  }
  try {
    const result = await resolveOrgAdapter(req).getQcDashboard(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
