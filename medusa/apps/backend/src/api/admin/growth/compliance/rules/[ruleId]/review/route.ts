import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../lib/live-admin"
import { getErpAdminActor, recordErpAdminAudit } from "../../../../../../../lib/erp-admin-audit"
import { resolveSofbizActor } from "../../../../../../../lib/authz"
import { resolveGovernedReviewer } from "../../../../../../../lib/seller/review-governance"
import {
  pickComplianceFields,
  resolveSellerComplianceAdapter,
  sendComplianceError,
} from "../../../../../../../lib/seller/compliance-proxy"

const REVIEW_FIELDS = ["decision", "reviewer", "note"] as const

/**
 * POST /admin/growth/compliance/rules/:ruleId/review — 商家财务复核（VERIFY/REJECT）。
 * 治理（Task 10 P1-2）：reviewer 是 VERIFIED 规则的责任锚点，必须取服务端会话身份，
 * 请求体中的 reviewer 仅记录为 client_supplied 审计字段，绝不透传到 OFBiz。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerComplianceAdapter(req)
  const ruleId = pathParam(req, "ruleId")
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickComplianceFields(body, REVIEW_FIELDS)

  const actor = await resolveSofbizActor(req)
  const { actorId } = getErpAdminActor(req)
  const governed = resolveGovernedReviewer({
    sessionUserLoginId: actor?.userLoginId ?? null,
    sessionActorId: actorId === "unknown-admin" ? null : actorId,
    bodyReviewer: payload.reviewer,
  })
  if (!governed.reviewer) {
    res.status(403).json({
      code: 40303,
      message: "无法从管理员会话确定复核人身份，拒绝复核操作",
    })
    return
  }
  payload.reviewer = governed.reviewer

  try {
    const result = await adapter.reviewComplianceRule(ruleId, payload)
    await recordErpAdminAudit(req, {
      action: "growth.compliance_rule.review",
      targetType: "carpai_compliance_rule",
      targetId: ruleId,
      statusCode: 200,
      detail: {
        decision: payload.decision ?? null,
        reviewer: governed.reviewer,
        reviewer_source: governed.reviewerSource,
        reviewer_overridden: governed.overridden,
        reviewer_client_supplied: governed.clientSupplied,
        statusId: result.rule?.statusId ?? null,
        replayed: result.replayed,
      },
    })
    res.json(result)
  } catch (error) {
    sendComplianceError(res, error)
  }
}
