import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../modules/ofbiz-adapter/merchant-client"
import type { QualificationRegisterRequest } from "../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../lib/seller/compliance-proxy"

/**
 * POST /store/onboarding/qualifications — 登记资质件元数据（ONB-1 不接收文件流）。
 * 成功时 OFBiz 返回 201；元数据校验（mime/≤10MB/qualType）失败返回 422/42259。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as QualificationRegisterRequest
  try {
    const result = await getMerchantOnboardingClient("applicant").registerQualification(body)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
