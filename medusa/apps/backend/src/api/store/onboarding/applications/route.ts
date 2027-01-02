import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../modules/ofbiz-adapter/merchant-client"
import type { SaveApplicationRequest } from "../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../lib/seller/compliance-proxy"

/**
 * POST /store/onboarding/applications — 创建入驻申请（默认 DRAFT，submit=true 直接提交）。
 *
 * ONB-1 本地演示阶段：/store 自定义路由沿用本仓默认认证强度（customer 会话可匿名，
 * 见 framework applyAuthMiddleware allowUnauthenticated），BFF 使用申请人演示账号
 * 换票调用 OFBiz，申请单 owner 为 carpai_applicant。ONB-2 接客户会话/SSO 委托后，
 * 需按当前登录经办人换票或透传用户 JWT，不能继续共享申请人凭据。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as SaveApplicationRequest
  try {
    const result = await getMerchantOnboardingClient("applicant").createApplication(body)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
