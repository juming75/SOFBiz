import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { pickStockingFields, resolveSellerStockingAdapter, sendStockingError } from "../../../../../lib/seller/stocking-proxy"

const RULE_FIELDS = ["ruleVersionId", "name", "effectiveFrom", "effectiveTo", "configJson", "note"] as const

/** GET /admin/growth/stocking/rules — 查询规则版本与当前 ACTIVE 版本（代理 OFBiz S7）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const params: Record<string, string | number | undefined> = {
    statusId: queryString(req.query.statusId),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listStockingRules(params))
  } catch (error) {
    sendStockingError(res, error)
  }
}

/** POST /admin/growth/stocking/rules — 创建规则版本（代理 OFBiz S8，DRAFT）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickStockingFields(body, RULE_FIELDS)
  try {
    const result = await adapter.createStockingRule(payload)
    await recordErpAdminAudit(req, {
      action: "growth.stocking_rule.create",
      targetType: "carpai_stocking_rule",
      targetId: typeof result.rule?.ruleVersionId === "string" ? result.rule.ruleVersionId : null,
      statusCode: 201,
      detail: {
        ruleVersionId: payload.ruleVersionId ?? null,
        configHash: result.rule?.configHash ?? null,
      },
    })
    res.status(201).json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
