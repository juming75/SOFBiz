import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMerchantOnboardingClient } from "../../../../modules/ofbiz-adapter/merchant-client"
import type { ReviewQueueQuery } from "../../../../modules/ofbiz-adapter/merchant-onboarding-types"
import { sendComplianceError } from "../../../../lib/seller/compliance-proxy"
import { queryInt, queryString } from "../../../../lib/live-admin"

/**
 * GET /admin/onboarding/applications — 审核队列（仅 CARPAI_ONB_REVIEWER/FULLADMIN，
 * OFBiz 侧基于 reviewer 凭据换得的 JWT 做强鉴权；非审核员返回 403/40311）。
 * query: status/storeType/keyword/page/pageSize。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: ReviewQueueQuery = {
    status: queryString(req.query.status),
    storeType: queryString(req.query.storeType),
    keyword: queryString(req.query.keyword),
    page: queryInt(req.query.page, 1, 1, 100000),
    pageSize: queryInt(req.query.pageSize, 20, 1, 100),
  }
  try {
    const result = await getMerchantOnboardingClient("reviewer").listReviewQueue(query)
    res.status(result.httpStatus).json(result.envelope)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
