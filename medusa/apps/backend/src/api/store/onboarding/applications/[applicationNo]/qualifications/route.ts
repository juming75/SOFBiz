import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/** GET /store/onboarding/applications/:applicationNo/qualifications — 申请下资质件元数据列表。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  try {
    const result = await getMerchantOnboardingClient("applicant").listQualifications(applicationNo)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
