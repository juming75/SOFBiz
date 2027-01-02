import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../lib/seller/compliance-proxy"

/**
 * GET /admin/onboarding/config — 招商配置（审核台复用同一份公开配置）。
 * /admin/* 由 Medusa 框架默认 user 认证（session/bearer/api-key），
 * 并经 middlewares.ts 的 sofbizAdminRoleGuard（/admin/*）做统一角色守卫。
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await getMerchantOnboardingClient("reviewer").getConfig()
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
