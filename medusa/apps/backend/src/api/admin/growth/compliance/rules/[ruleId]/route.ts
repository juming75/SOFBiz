import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../lib/live-admin"
import { resolveSellerComplianceAdapter, sendComplianceError } from "../../../../../../lib/seller/compliance-proxy"

/** GET /admin/growth/compliance/rules/:ruleId — 规则详情与同编码全部版本（代理 OFBiz C2）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  try {
    res.json(await adapter.getComplianceRule(pathParam(req, "ruleId")))
  } catch (error) {
    sendComplianceError(res, error)
  }
}
