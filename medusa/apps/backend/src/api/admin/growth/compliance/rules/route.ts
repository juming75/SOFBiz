import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import {
  pickComplianceFields,
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../lib/seller/compliance-proxy"

const RULE_FIELDS = [
  "ruleCode",
  "version",
  "categoryCode",
  "marketCode",
  "ruleTypeId",
  "title",
  "requirement",
  "requiredEvidence",
  "mandatoryFlag",
  "estimatedCost",
  "costCurrencyUomId",
  "costNote",
  "effectiveFrom",
  "effectiveTo",
  "sourceUrl",
  "sourceExcerpt",
  "sourceRetrievedDate",
  "supersedesRuleId",
  "note",
] as const

/** GET /admin/growth/compliance/rules — 查询合规规则（代理 OFBiz C1）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const params: Record<string, string | number | undefined> = {
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    ruleTypeId: queryString(req.query.ruleTypeId),
    statusId: queryString(req.query.statusId),
    ruleCode: queryString(req.query.ruleCode),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listComplianceRules(params))
  } catch (error) {
    sendComplianceError(res, error)
  }
}

/** POST /admin/growth/compliance/rules — 录入候选合规规则（DRAFT，代理 OFBiz C3）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickComplianceFields(body, RULE_FIELDS)
  if (payload.requiredEvidence !== undefined && typeof payload.requiredEvidence !== "string") {
    payload.requiredEvidence = JSON.stringify(payload.requiredEvidence)
  }
  try {
    const result = await adapter.createComplianceRule(payload)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_rule.create",
      targetType: "carpai_compliance_rule",
      targetId: typeof result.rule?.ruleId === "string" ? result.rule.ruleId : null,
      statusCode: result.replayed ? 200 : 201,
      detail: {
        ruleCode: payload.ruleCode ?? null,
        version: payload.version ?? null,
        categoryCode: payload.categoryCode ?? null,
        marketCode: payload.marketCode ?? null,
        replayed: result.replayed,
      },
    })
    res.status(result.replayed ? 200 : 201).json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
