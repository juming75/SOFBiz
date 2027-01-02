import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../../lib/seller/compliance-proxy"

/**
 * GET /store/onboarding/applications/mine — 当前经办人名下申请列表（OFBiz 返回掩码 PII）。
 * 必须先于 applications/[applicationNo] 注册（文件路由静态段优先于动态段）。
 * ONB-1 本地演示身份为共享申请人账号 carpai_applicant；ONB-2 接客户会话/SSO 委托。
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await getMerchantOnboardingClient("applicant").listMyApplications()
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
