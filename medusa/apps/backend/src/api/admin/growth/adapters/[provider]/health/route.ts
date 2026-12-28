import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import { getTrafficAdapter } from "../../../../../../lib/seller/adapters"

/** POST /admin/growth/adapters/[provider]/health — 适配器健康检查（未配置 422 42246） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const provider = pathParam(req, "provider")
  const adapter = getTrafficAdapter(provider)
  if (!adapter) {
    sendGrowthError(res, 400, 40003, "未知的流量适配器")
    return
  }
  try {
    const health = await adapter.healthCheck()
    if (health.status === "not_configured") {
      sendGrowthError(res, 422, 42246, health.message ?? `${provider} 未配置`)
      return
    }
    res.json(health)
  } catch (error) {
    sendGrowthUnexpected(res, "admin.adapters.health", error)
  }
}
