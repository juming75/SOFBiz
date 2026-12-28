import type { MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type {
  ComplianceEvidenceCreateResult,
  ComplianceEvidenceListResult,
  ComplianceGateCheckListResult,
  ComplianceGateCheckResult,
  ComplianceLookupResult,
  ComplianceRuleCreateResult,
  ComplianceRuleDetailResult,
  ComplianceRuleListResult,
  ComplianceRuleTransitionResult,
} from "../../modules/ofbiz-adapter/seller-compliance-types"

export interface SellerComplianceAdapterLike {
  listComplianceRules(params?: Record<string, string | number | undefined>): Promise<ComplianceRuleListResult>
  getComplianceRule(ruleId: string): Promise<ComplianceRuleDetailResult>
  createComplianceRule(payload: Record<string, unknown>): Promise<ComplianceRuleCreateResult>
  submitComplianceRule(ruleId: string): Promise<ComplianceRuleTransitionResult>
  reviewComplianceRule(ruleId: string, payload: Record<string, unknown>): Promise<ComplianceRuleTransitionResult>
  expireComplianceRule(ruleId: string, payload?: Record<string, unknown>): Promise<ComplianceRuleTransitionResult>
  listComplianceEvidence(params?: Record<string, string | number | undefined>): Promise<ComplianceEvidenceListResult>
  createComplianceEvidence(payload: Record<string, unknown>): Promise<ComplianceEvidenceCreateResult>
  lookupCompliance(params?: Record<string, string | number | undefined>): Promise<ComplianceLookupResult>
  checkComplianceGate(payload: Record<string, unknown>): Promise<ComplianceGateCheckResult>
  listComplianceGateChecks(params?: Record<string, string | number | undefined>): Promise<ComplianceGateCheckListResult>
}

export function resolveSellerComplianceAdapter(req: {
  scope: { resolve(name: string): unknown }
}): SellerComplianceAdapterLike {
  return req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SellerComplianceAdapterLike
}

export function sendComplianceError(res: MedusaResponse, error: unknown): void {
  if (error instanceof OfbizApiError) {
    const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
    res.status(status).json({ code: error.code, message: error.message })
    return
  }
  res.status(502).json({ code: 50202, message: error instanceof Error ? error.message : String(error) })
}

/** 从请求体中挑出白名单字段（忽略空字符串与 null）。 */
export function pickComplianceFields(body: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const field of fields) {
    const value = body[field]
    if (value !== undefined && value !== null && value !== "") {
      payload[field] = value
    }
  }
  return payload
}
