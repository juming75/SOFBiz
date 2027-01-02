import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/**
 * POST /store/onboarding/applications/:applicationNo/submit
 * 草稿正式提交（DRAFT→SUBMITTED）；OFBiz 执行必填/USCC 校验位/营业执照/在途 USCC 冲突检查。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  try {
    const result = await getMerchantOnboardingClient("applicant").submitApplication(applicationNo)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
