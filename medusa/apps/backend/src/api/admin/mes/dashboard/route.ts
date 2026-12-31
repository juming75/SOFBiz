import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const REPORT_TYPES = ["COMPLETION", "TIME", "QUALITY", "CONSUMPTION"]

/**
 * MES 车间看板代理：GET 透传 OFBiz /carpai/mes/v1/dashboard 过滤参数（facilityId/reportType）。
 * OFBiz 侧为只读聚合（auth=true JWT 会话），本路由仅做会话代理与入参校验。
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
  try {
    const result = await resolveOrgAdapter(req).getMesDashboard(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
