import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../../modules/growth"
import { bodyObject, pathParam, queryInt, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import {
  AdapterCallError,
  AdapterNotConfiguredError,
  getTrafficAdapter,
  type TrafficObservationInput,
} from "../../../../../../lib/seller/adapters"
import type { SellerDataServiceLike } from "../../../../../../lib/seller/types"
import { resolveAdminScopeId, SCOPE_ID_HEADER } from "../../../../../../lib/seller/scope-runtime"
import { enforceGrowthScope } from "../../../../../../lib/seller/scope-guard"

/** POST /admin/growth/adapters/[provider]/sync — 拉取流量/花费写入 growth_traffic_observation */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const provider = pathParam(req, "provider")
  const adapter = getTrafficAdapter(provider)
  if (!adapter) {
    sendGrowthError(res, 400, 40003, "未知的流量适配器")
    return
  }
  if (!adapter.isConfigured()) {
    sendGrowthError(res, 422, 42246, `外部流量适配器 ${provider} 未配置（not_configured）`)
    return
  }
  const body = bodyObject(req)
  const days = queryInt(body.days ?? 7, 7, 1, 90)
  const scopeResolution = resolveAdminScopeId({
    queryScope: req.query.scope_id,
    bodyScope: body.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, 400, 40003, scopeResolution.message)
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeResolution.scopeId))) {
    return
  }
  const scopeId = scopeResolution.scopeId
  const now = new Date()
  try {
    const [traffic, spend] = await Promise.all([
      adapter.pullTraffic({ days, now }),
      adapter.pullSpend({ days, now }),
    ])
    const byKey = new Map<string, TrafficObservationInput>()
    for (const row of [...traffic.observations, ...spend.observations]) {
      byKey.set(row.dedupe_key, { ...row, scope_id: scopeId })
    }
    const observations = [...byKey.values()]
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    const result = await service.upsertTrafficObservations(observations)
    const dataOrigin = traffic.data_origin
    res.json({
      provider,
      days,
      data_origin: dataOrigin,
      observations_total: observations.length,
      observations_created: result.created,
      observations_updated: result.updated,
      note:
        dataOrigin === "fixture"
          ? "fixture 演示数据：仅用于验证链路，不代表真实广告/流量平台数据"
          : "live 数据已同步",
    })
  } catch (error) {
    if (error instanceof AdapterNotConfiguredError) {
      sendGrowthError(res, 422, 42246, error.message)
      return
    }
    if (error instanceof AdapterCallError) {
      sendGrowthError(res, 502, 50204, error.message)
      return
    }
    sendGrowthUnexpected(res, "admin.adapters.sync", error)
  }
}
