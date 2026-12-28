import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import {
  pickComplianceFields,
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../lib/seller/compliance-proxy"

const EVIDENCE_FIELDS = [
  "ruleId",
  "productId",
  "categoryCode",
  "marketCode",
  "evidenceType",
  "evidenceRef",
  "statusId",
  "note",
] as const

/** GET /admin/growth/compliance/evidence — 查询合规证据（代理 OFBiz C8）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const params: Record<string, string | number | undefined> = {
    ruleId: queryString(req.query.ruleId),
    productId: queryString(req.query.productId),
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    evidenceType: queryString(req.query.evidenceType),
    statusId: queryString(req.query.statusId),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listComplianceEvidence(params))
  } catch (error) {
    sendComplianceError(res, error)
  }
}

/** POST /admin/growth/compliance/evidence — 登记合规证据（evidenceKey 幂等，代理 OFBiz C7）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickComplianceFields(body, EVIDENCE_FIELDS)
  try {
    const result = await adapter.createComplianceEvidence(payload)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_evidence.create",
      targetType: "carpai_compliance_evidence",
      targetId: typeof result.evidence?.evidenceId === "string" ? result.evidence.evidenceId : null,
      statusCode: result.replayed ? 200 : 201,
      detail: {
        ruleId: payload.ruleId ?? null,
        productId: payload.productId ?? null,
        evidenceType: payload.evidenceType ?? null,
        replayed: result.replayed,
      },
    })
    res.status(result.replayed ? 200 : 201).json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
