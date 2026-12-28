import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { bodyObject, pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import { validateConversionInput } from "../../../../../../lib/growth/attribution"
import {
  AdapterCallError,
  AdapterNotConfiguredError,
  getTrafficAdapter,
} from "../../../../../../lib/seller/adapters"

/** POST /admin/growth/adapters/[provider]/conversions — 服务端转化回传（未配置 422 42246，不伪造成功） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const provider = pathParam(req, "provider")
  const adapter = getTrafficAdapter(provider)
  if (!adapter) {
    sendGrowthError(res, 400, 40003, "未知的流量适配器")
    return
  }
  const validation = validateConversionInput(bodyObject(req))
  if (!validation.ok) {
    sendGrowthError(res, 400, 40003, validation.message)
    return
  }
  if (!adapter.isConfigured()) {
    sendGrowthError(res, 422, 42246, `外部流量适配器 ${provider} 未配置（not_configured）`)
    return
  }
  try {
    const result = await adapter.pushConversion({
      order_id: validation.value.order_id,
      amount: validation.value.amount,
      currency_code: validation.value.currency_code,
      occurred_at: validation.value.occurred_at.toISOString(),
    })
    if (result.status === "not_configured") {
      sendGrowthError(res, 422, 42246, result.message ?? `${provider} 未配置`)
      return
    }
    res.json(result)
  } catch (error) {
    if (error instanceof AdapterNotConfiguredError) {
      sendGrowthError(res, 422, 42246, error.message)
      return
    }
    if (error instanceof AdapterCallError) {
      sendGrowthError(res, 502, 50204, error.message)
      return
    }
    sendGrowthUnexpected(res, "admin.adapters.conversions", error)
  }
}
