import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import type { SaveApplicationRequest } from "../../../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/**
 * POST /store/onboarding/applications/:applicationNo/supplement
 * 补正后重新提交（SUPPLEMENT→SUBMITTED），可携带修改后的主体字段（可为空对象）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  const body = (req.body ?? {}) as SaveApplicationRequest
  try {
    const result = await getMerchantOnboardingClient("applicant").resubmitSupplement(
      applicationNo,
      body
    )
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
