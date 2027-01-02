import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../../../modules/ofbiz-adapter/merchant-client"
import { sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"
import { projectStoreProfile } from "../../../../../../lib/merchant-onboarding/store-profile-projection"

/**
 * POST /admin/onboarding/applications/:applicationNo/provision-retry
 * 开店编排失败/卡单后的幂等重试（APPROVED/PROVISIONING/PROV_FAILED 可重入）。
 * 成功后同步 Medusa store_profile 投影（验收 §11.2）。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const applicationNo = req.params.applicationNo
  try {
    const result = await getMerchantOnboardingClient("reviewer").retryProvision(applicationNo)
    res.status(result.httpStatus).json(result.envelope)
    const application = (result.envelope.data as { application?: { provisionRef?: string } } | null)?.application
    if (result.envelope.code === 0 && application?.provisionRef) {
      await projectStoreProfile(req.scope, application.provisionRef)
    }
  } catch (error) {
    sendComplianceError(res, error)
  }
}
