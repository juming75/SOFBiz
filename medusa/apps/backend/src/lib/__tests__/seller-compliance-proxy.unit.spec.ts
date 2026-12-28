import type { MedusaResponse } from "@medusajs/framework/http"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type { ComplianceGateCheckResult } from "../../modules/ofbiz-adapter/seller-compliance-types"
import { pickComplianceFields, sendComplianceError } from "../seller/compliance-proxy"
import {
  evaluateListingCompliance,
  resolveComplianceContext,
  type ComplianceGateAdapterLike,
} from "../channel-hub/compliance-gate"

function mockResponse() {
  const state = { statusCode: 0, body: undefined as unknown }
  const res = {
    status(code: number) {
      state.statusCode = code
      return res
    },
    json(payload: unknown) {
      state.body = payload
      return res
    },
  }
  return { res: res as unknown as MedusaResponse, state }
}

function gateResult(overrides: Partial<ComplianceGateCheckResult["gateCheck"]> = {}): ComplianceGateCheckResult {
  return {
    gateCheck: {
      checkId: "chk_1",
      result: "PASS",
      summary: "合规门禁通过：已复核规则必需证据齐全",
      details: {},
      ...overrides,
    },
    lookup: {
      categoryCode: "DRONE",
      marketCode: "US",
      status: "COMPLIANT",
      rules: [],
      gaps: [],
      warnings: [],
      costSummary: { verified: [], reference: [], verifiedRulesMissingCost: [] },
      counts: { total: 1, verifiedActive: 1 },
    },
    replayed: false,
  }
}

function adapterReturning(result: ComplianceGateCheckResult): ComplianceGateAdapterLike & { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = []
  return {
    calls,
    async checkComplianceGate(payload: Record<string, unknown>) {
      calls.push(payload)
      return result
    },
  }
}

describe("seller compliance proxy helpers", () => {
  it("picks whitelisted fields and drops empty values but keeps zero/false", () => {
    const payload = pickComplianceFields(
      {
        ruleId: "rule_1",
        estimatedCost: 0,
        mandatoryFlag: false,
        note: "",
        productId: null,
        extra: "ignored",
      },
      ["ruleId", "estimatedCost", "mandatoryFlag", "note", "productId"]
    )
    expect(payload).toEqual({ ruleId: "rule_1", estimatedCost: 0, mandatoryFlag: false })
  })

  it("maps OFBiz business errors to upstream status and code", () => {
    const { res, state } = mockResponse()
    sendComplianceError(res, new OfbizApiError(42253, "marketCode 非法", 422))
    expect(state.statusCode).toBe(422)
    expect(state.body).toEqual({ code: 42253, message: "marketCode 非法" })
  })

  it("maps unknown errors to 502/50202", () => {
    const { res, state } = mockResponse()
    sendComplianceError(res, new Error("connection refused"))
    expect(state.statusCode).toBe(502)
    expect(state.body).toEqual({ code: 50202, message: "connection refused" })
  })
})

describe("listing compliance gate integration", () => {
  it("resolves context from body, channel config and overrides with deterministic requestId", () => {
    const fromBody = resolveComplianceContext({
      channelId: "ch_1",
      listingId: "list_1",
      channelConfig: { complianceMarketCode: "EU", complianceCategoryCode: "TEXTILE" },
      attributeOverrides: { marketCode: "JP", categoryCode: "DRONE" },
      requestBody: { marketCode: "us", categoryCode: "ugv", requestId: "req-1" },
      listingVersion: 3,
    })
    expect(fromBody).toEqual({ categoryCode: "UGV", marketCode: "US", requestId: "req-1" })

    const fromConfig = resolveComplianceContext({
      channelId: "ch_1",
      listingId: "list_1",
      channelConfig: { complianceMarketCode: "EU", complianceCategoryCode: "TEXTILE" },
      attributeOverrides: { marketCode: "JP" },
      listingVersion: 3,
    })
    expect(fromConfig).toEqual({ categoryCode: "TEXTILE", marketCode: "EU", requestId: "validate-list_1-v3" })

    const fromOverrides = resolveComplianceContext({
      channelId: "ch_1",
      listingId: "list_1",
      attributeOverrides: { sellerCategoryCode: "DRONE", marketCode: "jp" },
      listingVersion: 2,
    })
    expect(fromOverrides).toEqual({ categoryCode: "DRONE", marketCode: "JP", requestId: "validate-list_1-v2" })

    const longId = "x".repeat(80)
    const truncated = resolveComplianceContext({ channelId: "ch_1", listingId: longId, listingVersion: 1 })
    expect(truncated.requestId.length).toBeLessThanOrEqual(60)
    expect(truncated.marketCode).toBeUndefined()
  })

  it("returns WARN without calling OFBiz when market context is missing", async () => {
    const adapter = adapterReturning(gateResult())
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      productId: "STL-001",
      requestBody: { categoryCode: "DRONE" },
    })
    expect(outcome.result).toBe("WARN")
    expect(outcome.warnings[0].code).toBe("COMPLIANCE_CONTEXT_MISSING")
    expect(outcome.gaps).toEqual([])
    expect(adapter.calls).toHaveLength(0)
  })

  it("passes context fields and returns PASS with warnings/gaps", async () => {
    const adapter = adapterReturning({
      ...gateResult(),
      lookup: {
        categoryCode: "DRONE",
        marketCode: "US",
        status: "COMPLIANT",
        rules: [],
        gaps: [],
        warnings: [{ code: "COST_MISSING", message: "已复核规则缺少估算成本" }],
        costSummary: { verified: [], reference: [], verifiedRulesMissingCost: ["US-FAA-REMOTE-ID"] },
        counts: { total: 1, verifiedActive: 1 },
      },
    })
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      productId: "STL-001",
      channelCode: "PARK",
      channelConfig: { complianceMarketCode: "US", complianceCategoryCode: "DRONE" },
      listingVersion: 4,
    })
    expect(outcome.result).toBe("PASS")
    expect(outcome.gateCheckId).toBe("chk_1")
    expect(outcome.lookupStatus).toBe("COMPLIANT")
    expect(outcome.warnings).toEqual([{ code: "COST_MISSING", message: "已复核规则缺少估算成本" }])
    expect(adapter.calls[0]).toEqual({
      channelId: "ch_1",
      listingId: "list_1",
      marketCode: "US",
      requestId: "validate-list_1-v4",
      productId: "STL-001",
      channelCode: "PARK",
      categoryCode: "DRONE",
    })
  })

  it("returns BLOCK with gaps from gate result", async () => {
    const gap = { ruleCode: "US-FAA-REMOTE-ID", missingEvidence: ["REMOTE_ID_DECL"] }
    const adapter = adapterReturning({
      ...gateResult({ result: "BLOCK", summary: "合规门禁阻断：1 项已复核必需合规证据缺失" }),
      lookup: {
        categoryCode: "DRONE",
        marketCode: "US",
        status: "GAPS",
        rules: [],
        gaps: [gap],
        warnings: [],
        costSummary: { verified: [], reference: [], verifiedRulesMissingCost: [] },
        counts: { total: 1, verifiedActive: 1 },
      },
    })
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      channelConfig: { complianceMarketCode: "US" },
    })
    expect(outcome.result).toBe("BLOCK")
    expect(outcome.gaps).toEqual([gap])
    expect(outcome.summary).toContain("阻断")
    expect(adapter.calls[0].categoryCode).toBeUndefined()
    expect(adapter.calls[0].productId).toBeUndefined()
  })

  it("returns WARN from gate result when rules are pending review", async () => {
    const adapter = adapterReturning({
      ...gateResult({ result: "WARN", summary: "提示性警告：PENDING_REVIEW" }),
      lookup: {
        categoryCode: "TEXTILE",
        marketCode: "GB",
        status: "PENDING_REVIEW",
        rules: [],
        gaps: [],
        warnings: [{ code: "PENDING_REVIEW", message: "存在待商家财务复核的候选规则" }],
        costSummary: { verified: [], reference: [], verifiedRulesMissingCost: [] },
        counts: { total: 2, verifiedActive: 0, pendingReview: 2 },
      },
    })
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      channelConfig: { complianceMarketCode: "GB", complianceCategoryCode: "TEXTILE" },
    })
    expect(outcome.result).toBe("WARN")
    expect(outcome.lookupStatus).toBe("PENDING_REVIEW")
    expect(outcome.warnings[0].code).toBe("PENDING_REVIEW")
  })

  it("degrades to WARN on OFBiz context error 42253 instead of blocking", async () => {
    const adapter: ComplianceGateAdapterLike = {
      async checkComplianceGate() {
        throw new OfbizApiError(42253, "缺少或非法 categoryCode", 422)
      },
    }
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      productId: "CTN-001",
      channelConfig: { complianceMarketCode: "US" },
    })
    expect(outcome.result).toBe("WARN")
    expect(outcome.warnings[0].code).toBe("COMPLIANCE_CONTEXT_INVALID")
  })

  it("isolates OFBiz outage as WARN COMPLIANCE_UNAVAILABLE", async () => {
    const adapter: ComplianceGateAdapterLike = {
      async checkComplianceGate() {
        throw new OfbizApiError(50202, "connect ECONNREFUSED", 502)
      },
    }
    const outcome = await evaluateListingCompliance(adapter, {
      channelId: "ch_1",
      listingId: "list_1",
      channelConfig: { complianceMarketCode: "US", complianceCategoryCode: "DRONE" },
    })
    expect(outcome.result).toBe("WARN")
    expect(outcome.warnings[0].code).toBe("COMPLIANCE_UNAVAILABLE")
  })
})
