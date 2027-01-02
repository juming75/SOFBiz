import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../lib/seller/compliance-proxy"

/**
 * GET /store/onboarding/config — 招商配置（公开只读：店型/资质/类目/协议/步骤）。
 * 走申请人作用域客户端；OFBiz 该端点本身匿名可访问。
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await getMerchantOnboardingClient("applicant").getConfig()
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
