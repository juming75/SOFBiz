import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const SPC_METRICS = ["MEASURE", "LABOR_HOURS"]
const INSPECTION_TYPES = ["IQC", "IPQC", "OQC", "FCT"]

/**
 * MES SPC 控制图代理：GET 透传 OFBiz /carpai/mes/v1/spc 参数。
 * X-bar/R 控制限 + Westgard 简化判异规则 1/2/5/8；OFBiz 侧为只读计算（auth=true JWT 会话），
 * 本路由仅做会话代理与入参校验（metric/inspectionType 枚举 42260，subgroupSize 2-10）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  if (query.metric) {
    const normalized = query.metric.toUpperCase()
    if (!SPC_METRICS.includes(normalized)) {
      res.status(422).json({
        code: 42260,
        message: "metric 必须是 MEASURE/LABOR_HOURS",
      })
      return
    }
    query.metric = normalized
  }
  if (query.inspectionType) {
    const normalized = query.inspectionType.toUpperCase()
    if (!INSPECTION_TYPES.includes(normalized)) {
      res.status(422).json({
        code: 42260,
        message: "inspectionType 必须是 IQC/IPQC/OQC/FCT",
      })
      return
    }
    query.inspectionType = normalized
  }
  if (query.subgroupSize) {
    const size = Number.parseInt(query.subgroupSize, 10)
    if (!Number.isFinite(size) || size < 2 || size > 10) {
      res.status(422).json({
        code: 42260,
        message: "subgroupSize 必须是 2-10 的整数",
      })
      return
    }
  }
  try {
    const result = await resolveOrgAdapter(req).getMesSpc(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}