import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../modules/ofbiz-adapter/merchant-client"
import type { SaveApplicationRequest } from "../../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../../lib/seller/compliance-proxy"

/**
 * GET /store/onboarding/applications/:applicationNo — 申请详情（申请人视角掩码）。
 * 越权/不存在由 OFBiz 统一收敛为 404/40433，BFF 原样透传。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  try {
    const result = await getMerchantOnboardingClient("applicant").getApplication(applicationNo)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}

/** PUT /store/onboarding/applications/:applicationNo — 修改草稿/待补正申请（仅申请人本人）。 */
export async function PUT(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  const body = (req.body ?? {}) as SaveApplicationRequest
  try {
    const result = await getMerchantOnboardingClient("applicant").updateApplication(
      applicationNo,
      body
    )
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
