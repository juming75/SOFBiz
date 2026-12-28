import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { isValidScopeId } from "../../../../lib/growth/attribution"
import {
  METRIC_BY_KEY,
  METRIC_DICT_VERSION,
  SELLER_METRICS,
  resolveThresholds,
  type ThresholdOverrideRow,
} from "../../../../lib/seller/metrics"
import type { SellerDataServiceLike } from "../../../../lib/seller/types"
import { enforceGrowthScope } from "../../../../lib/seller/scope-guard"

/** GET /admin/growth/thresholds?scope_id=default — 10 个指标生效阈值（平台默认 + 卖家覆盖） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const scopeId = queryString(req.query.scope_id) ?? "default"
  if (!isValidScopeId(scopeId)) {
    sendGrowthError(res, 400, 40003, "scope_id 需为 1-64 位字母/数字/下划线/连字符")
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    const overrides = await service.listGrowthMetricThresholds(
      { scope_type: "seller", scope_id: scopeId },
      { take: 1000 }
    )
    const resolved = resolveThresholds(overrides as unknown as ThresholdOverrideRow[], scopeId)
    res.json({
      scope_id: scopeId,
      dict_version: METRIC_DICT_VERSION,
      thresholds: SELLER_METRICS.map((def) => ({
        ...resolved[def.key],
        name: def.name,
        direction: def.direction,
        unit: def.unit,
        default_threshold: METRIC_BY_KEY[def.key].defaultThreshold,
        default_target: METRIC_BY_KEY[def.key].defaultTarget,
      })),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.thresholds", error)
  }
}
