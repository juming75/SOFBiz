import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import type { ReviewActionRequest } from "../../../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"
import { projectStoreProfile } from "../../../../../../lib/merchant-onboarding/store-profile-projection"

/**
 * POST /admin/onboarding/applications/:applicationNo/approve
 * 审核通过并执行幂等开店编排（REVIEWING/PROV_FAILED→APPROVED→ACTIVE/PROV_FAILED）。
 * 开店失败时 OFBiz 返回 500/50001 且申请落 PROV_FAILED，可用 provision-retry 重试。
 * 成功后同步 Medusa store_profile 投影（验收 §11.2）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  const body = (req.body ?? {}) as ReviewActionRequest
  try {
    const result = await getMerchantOnboardingClient("reviewer").approve(applicationNo, body)
    res.status(result.httpStatus).json(result.envelope)
    const application = (result.envelope.data as { application?: { provisionRef?: string } } | null)?.application
    if (result.envelope.code === 0 && application?.provisionRef) {
      await projectStoreProfile(req.scope, application.provisionRef)
    }
  } catch (error) {
    sendComplianceError(res, error)
  }
}
