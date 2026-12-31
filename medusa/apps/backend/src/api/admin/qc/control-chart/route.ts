import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const CHART_TYPES = ["XBAR_R", "XBAR_S", "I_MR", "P", "C", "U"]

/**
 * QC SPC 控制图代理：GET /admin/qc/control-chart?chartType=&inspectionType=&facilityId=&itemName=&dateFrom=&dateTo=&subgroupSize=
 * → OFBiz /carpai/qc/v1/analysis/control-chart（XBAR_R/XBAR_S 子组图、I_MR、P/C/U 计数图，含判异规则 1/2/3/5）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  const chartType = (queryScalar(query.chartType) ?? "XBAR_R").toUpperCase()
  if (!CHART_TYPES.includes(chartType)) {
    res.status(422).json({
      code: 42263,
      message: "chartType 必须是 XBAR_R/XBAR_S/I_MR/P/C/U",
    })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcControlChart({
      chartType,
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId) ?? queryScalar(query.facilityId),
      itemName: queryScalar(query.itemName),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      subgroupSize: queryScalar(query.subgroupSize),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
