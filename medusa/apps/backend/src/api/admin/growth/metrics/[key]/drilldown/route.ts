import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam, queryInt, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import { isValidScopeId } from "../../../../../../lib/growth/attribution"
import { computeMetricDrilldown, isMetricKey } from "../../../../../../lib/seller/metrics"
import { loadSellerMetricsInput } from "../../../../../../lib/seller/load-input"
import { enforceGrowthScope } from "../../../../../../lib/seller/scope-guard"

/** GET /admin/growth/metrics/[key]/drilldown?days=30&scope_id=default&limit=20 — 指标下钻 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const metricKey = pathParam(req, "key")
  if (!isMetricKey(metricKey)) {
    sendGrowthError(res, 400, 40003, "未知的指标键")
    return
  }
  const days = queryInt(req.query.days, 30, 1, 90)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  const scopeId = queryString(req.query.scope_id) ?? "default"
  if (!isValidScopeId(scopeId)) {
    sendGrowthError(res, 400, 40003, "scope_id 需为 1-64 位字母/数字/下划线/连字符")
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }
  try {
    const input = await loadSellerMetricsInput(req.scope, { days, scopeId })
    const result = computeMetricDrilldown(metricKey, input, limit)
    if (!result) {
      sendGrowthError(res, 400, 40003, "未知的指标键")
      return
    }
    res.json({ ...result, days, scope_id: scopeId })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.metrics.drilldown", error)
  }
}
