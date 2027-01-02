import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import type { ReviewActionRequest } from "../../../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/** POST /admin/onboarding/applications/:applicationNo/accept — 受理（SUBMITTED→REVIEWING）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  const body = (req.body ?? {}) as ReviewActionRequest
  try {
    const result = await getMerchantOnboardingClient("reviewer").accept(applicationNo, body)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
