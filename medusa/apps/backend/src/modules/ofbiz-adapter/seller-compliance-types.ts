export interface ComplianceRequiredEvidenceItem {
  code: string
  name: string
  mandatory: boolean
}

export interface ComplianceEvidenceChecklistItem extends ComplianceRequiredEvidenceItem {
  status: "PROVIDED" | "MISSING"
  evidenceId?: string | null
  evidenceRef?: string | null
  submittedAt?: string | null
}

export interface ComplianceRuleDocument {
  ruleId: string
  ruleKey?: string
  ruleCode: string
  version: string
  categoryCode: string
  marketCode: string
  ruleTypeId: string
  title: string
  requirement: string
  requiredEvidence: ComplianceRequiredEvidenceItem[]
  mandatory: boolean
  estimatedCost?: string | number | null
  costCurrencyUomId?: string | null
  costNote?: string | null
  effectiveFrom?: string
  effectiveTo?: string | null
  sourceUrl: string
  sourceExcerpt: string
  sourceRetrievedDate?: string
  statusId: string
  reviewedBy?: string | null
  reviewedAt?: string | null
  reviewNote?: string | null
  supersedesRuleId?: string | null
  createdByUserLogin?: string
  createdDate?: string
  lastUpdated?: string
  note?: string | null
  effectiveState?: string
  supersededBy?: string | null
  evidenceChecklist?: ComplianceEvidenceChecklistItem[]
  missingEvidence?: string[]
  missingMandatoryEvidence?: string[]
}

export interface ComplianceRuleListResult {
  rules: ComplianceRuleDocument[]
  count: number
}

export interface ComplianceRuleCreateResult {
  rule: ComplianceRuleDocument
  replayed: boolean
}

export interface ComplianceRuleDetailResult {
  rule: ComplianceRuleDocument
  versions: ComplianceRuleDocument[]
  versionCount: number
}

export interface ComplianceRuleTransitionResult {
  rule: ComplianceRuleDocument
  replayed: boolean
}

export interface ComplianceEvidenceDocument {
  evidenceId: string
  evidenceKey?: string
  ruleId: string
  ruleCode?: string
  productId?: string | null
  categoryCode?: string
  marketCode?: string
  evidenceType: string
  evidenceRef: string
  statusId: string
  submittedBy?: string
  submittedAt?: string
  note?: string | null
  createdDate?: string
  lastUpdated?: string
}

export interface ComplianceEvidenceListResult {
  evidences: ComplianceEvidenceDocument[]
  count: number
}

export interface ComplianceEvidenceCreateResult {
  evidence: ComplianceEvidenceDocument
  replayed: boolean
}

export interface ComplianceCostCurrencySummary {
  currencyUomId: string
  amount: string | number
}

export interface ComplianceLookupResult {
  lookupVersion?: string
  categoryCode: string
  marketCode: string
  productId?: string | null
  asOf?: string | null
  status: string
  rules: ComplianceRuleDocument[]
  gaps: Array<Record<string, unknown>>
  warnings: Array<{ code: string; message: string }>
  costSummary: {
    verified: ComplianceCostCurrencySummary[]
    reference: ComplianceCostCurrencySummary[]
    verifiedRulesMissingCost: string[]
  }
  counts: Record<string, number>
  disclaimer?: string
}

export interface ComplianceGateCheckDocument {
  checkId: string
  checkKey?: string
  channelId?: string | null
  listingId?: string | null
  productId?: string | null
  categoryCode?: string
  marketCode?: string
  channelCode?: string | null
  result: "PASS" | "WARN" | "BLOCK"
  summary: string
  details?: Record<string, unknown>
  checkedBy?: string
  checkedAt?: string
  createdDate?: string
}

export interface ComplianceGateCheckResult {
  gateCheck: ComplianceGateCheckDocument
  lookup: ComplianceLookupResult | Record<string, unknown>
  replayed: boolean
}

export interface ComplianceGateCheckListResult {
  checks: ComplianceGateCheckDocument[]
  count: number
}
