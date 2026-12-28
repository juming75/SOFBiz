import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import { bodyObject, pathParam, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { isValidScopeId } from "../../../../../lib/growth/attribution"
import {
  METRIC_BY_KEY,
  METRIC_DICT_VERSION,
  isMetricKey,
  resolveThresholds,
  validateThresholdOverride,
  type ThresholdOverrideRow,
} from "../../../../../lib/seller/metrics"
import type { SellerDataServiceLike } from "../../../../../lib/seller/types"
import { enforceGrowthScope } from "../../../../../lib/seller/scope-guard"

function effectiveFor(
  metricKey: string,
  scopeId: string,
  overrides: ThresholdOverrideRow[]
) {
  const resolved = resolveThresholds(overrides, scopeId)[metricKey]
  const def = METRIC_BY_KEY[metricKey]
  return {
    ...resolved,
    name: def.name,
    direction: def.direction,
    unit: def.unit,
    dict_version: METRIC_DICT_VERSION,
  }
}

/** PUT /admin/growth/thresholds/[metricKey] — 设置卖家阈值覆盖（平台默认值不变） */
export const PUT = async (req: MedusaRequest, res: MedusaResponse) => {
  const metricKey = pathParam(req, "metricKey")
  const validation = validateThresholdOverride(metricKey, bodyObject(req))
  if (!validation.ok) {
    sendGrowthError(res, 422, 42247, validation.message)
    return
  }
  if (!(await enforceGrowthScope(req, res, validation.value.scope_id))) {
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    const { threshold, created } = await service.setMetricThresholdOverride(validation.value)
    res.json({
      created,
      threshold: effectiveFor(metricKey, validation.value.scope_id, [
        threshold as unknown as ThresholdOverrideRow,
      ]),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.thresholds.put", error)
  }
}

/** DELETE /admin/growth/thresholds/[metricKey]?scope_id=default — 恢复平台默认（幂等） */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  const metricKey = pathParam(req, "metricKey")
  if (!isMetricKey(metricKey)) {
    sendGrowthError(res, 400, 40003, "未知的指标键")
    return
  }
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
    const result = await service.resetMetricThresholdOverride(scopeId, metricKey)
    res.json({
      reset: result.reset,
      threshold: effectiveFor(metricKey, scopeId, []),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.thresholds.delete", error)
  }
}
