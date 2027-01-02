import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import type { ReviewActionRequest } from "../../../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/**
 * POST /admin/onboarding/applications/:applicationNo/reject
 * 驳回申请（SUBMITTED/REVIEWING/SUPPLEMENT→REJECTED）；comment 必填。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  const body = (req.body ?? {}) as ReviewActionRequest
  try {
    const result = await getMerchantOnboardingClient("reviewer").reject(applicationNo, body)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
