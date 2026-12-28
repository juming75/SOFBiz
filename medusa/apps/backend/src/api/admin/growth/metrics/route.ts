import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { isValidScopeId } from "../../../../lib/growth/attribution"
import { computeSellerMetrics, METRIC_DICT_VERSION } from "../../../../lib/seller/metrics"
import { loadSellerMetricsInput } from "../../../../lib/seller/load-input"
import { enforceGrowthScope } from "../../../../lib/seller/scope-guard"

/** GET /admin/growth/metrics?days=30&scope_id=default — 10 个卖家决策指标（阈值默认值+卖家覆盖） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const days = queryInt(req.query.days, 30, 1, 90)
  const scopeId = queryString(req.query.scope_id) ?? "default"
  if (!isValidScopeId(scopeId)) {
    sendGrowthError(res, 400, 40003, "scope_id 需为 1-64 位字母/数字/下划线/连字符")
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }
  try {
    const now = new Date()
    const input = await loadSellerMetricsInput(req.scope, { days, scopeId, now })
    const metrics = computeSellerMetrics(input)
    res.json({
      range: {
        days,
        from: new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString(),
        to: now.toISOString(),
      },
      dict_version: METRIC_DICT_VERSION,
      scope_id: scopeId,
      metrics,
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.metrics", error)
  }
}
