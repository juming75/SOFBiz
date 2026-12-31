import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const REPORT_TYPES = ["COMPLETION", "TIME", "QUALITY", "CONSUMPTION"]
const PROCESSED_STATUSES = ["PROCESSED", "WARNING", "FAILED"]
const CONSERVATION_STATUSES = ["OK", "DEVIATION", "NA"]

/**
 * MES 报表台账下钻代理：GET 透传 OFBiz /carpai/mes/v1/reports 过滤与分页参数。
 * 看板 recentReports 的分页展开页；OFBiz 侧为只读查询（auth=true JWT 会话），
 * 本路由仅做会话代理与入参校验（reportType 等枚举 42260）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  if (query.reportType) {
    const normalized = query.reportType.toUpperCase()
    if (!REPORT_TYPES.includes(normalized)) {
      res.status(422).json({
        code: 42260,
        message: "reportType 必须是 COMPLETION/TIME/QUALITY/CONSUMPTION",
      })
      return
    }
    query.reportType = normalized
  }
  if (query.processedStatus) {
    const normalized = query.processedStatus.toUpperCase()
    if (!PROCESSED_STATUSES.includes(normalized)) {
      res.status(422).json({
        code: 42260,
        message: "processedStatus 必须是 PROCESSED/WARNING/FAILED",
      })
      return
    }
    query.processedStatus = normalized
  }
  if (query.conservationStatus) {
    const normalized = query.conservationStatus.toUpperCase()
    if (!CONSERVATION_STATUSES.includes(normalized)) {
      res.status(422).json({
        code: 42260,
        message: "conservationStatus 必须是 OK/DEVIATION/NA",
      })
      return
    }
    query.conservationStatus = normalized
  }
  try {
    const result = await resolveOrgAdapter(req).getMesReports(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}