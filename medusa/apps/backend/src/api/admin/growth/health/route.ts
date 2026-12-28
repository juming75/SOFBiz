import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { isValidScopeId } from "../../../../lib/growth/attribution"
import { loadSellerHealthInput } from "../../../../lib/seller/load-health-input"
import {
  buildHealthReport,
  computeSellerHealth,
  parseHealthAsOf,
} from "../../../../lib/seller/health"
import { enforceGrowthScope } from "../../../../lib/seller/scope-guard"

/**
 * GET /admin/growth/health?days=7&scope_id=default&as_of=2026-12-27T12:00:00Z
 * 卖家健康度只读查询（seller_health 契约）：七维评分、风险信号、激活清单、行动清单与 blocked 标注。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const days = queryInt(req.query.days, 7, 1, 90)
  const scopeId = queryString(req.query.scope_id) ?? "default"
  if (!isValidScopeId(scopeId)) {
    sendGrowthError(res, 400, 40003, "scope_id 需为 1-64 位字母/数字/下划线/连字符")
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }
  const asOf = parseHealthAsOf(req.query.as_of)
  if (asOf === undefined) {
    sendGrowthError(res, 400, 40003, "as_of 需为合法的 ISO 时间")
    return
  }
  try {
    const now = asOf ?? new Date()
    const input = await loadSellerHealthInput(req.scope, { days, scopeId, now })
    const snapshot = computeSellerHealth(input)
    res.json(buildHealthReport(snapshot, { generatedAt: now }))
  } catch (error) {
    sendGrowthUnexpected(res, "admin.health", error)
  }
}
