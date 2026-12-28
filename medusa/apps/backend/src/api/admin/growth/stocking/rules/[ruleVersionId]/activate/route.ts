import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import { resolveSellerStockingAdapter, sendStockingError } from "../../../../../../../lib/seller/stocking-proxy"

/** POST /admin/growth/stocking/rules/[ruleVersionId]/activate — 激活规则并自动 RETIRED 旧版本（代理 OFBiz S9）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const ruleVersionId = pathParam(req, "ruleVersionId")
  if (!ruleVersionId) {
    res.status(400).json({ code: 40003, message: "缺少 ruleVersionId" })
    return
  }
  const adapter = resolveSellerStockingAdapter(req)
  try {
    const result = await adapter.activateStockingRule(ruleVersionId)
    await recordErpAdminAudit(req, {
      action: "growth.stocking_rule.activate",
      targetType: "carpai_stocking_rule",
      targetId: ruleVersionId,
      statusCode: 200,
      detail: {
        statusId: result.statusId,
        retiredRuleVersionId: result.retiredRuleVersionId ?? null,
      },
    })
    res.json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
