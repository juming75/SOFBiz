import fs from "fs"
import path from "path"
import {
  buildHealthReport,
  computeSellerHealth,
  HEALTH_DIMENSIONS,
  HEALTH_VERSION,
  parseHealthAsOf,
  renderHealthReportMarkdown,
  scoreByThreshold,
  summarizeComplianceRules,
  summarizeContent,
  summarizeStockingAdvice,
  type HealthComplianceRuleRow,
  type SellerHealthInput,
} from "../seller/health"
import type { SellerMetricsInput } from "../seller/metrics"

const NOW = new Date("2026-12-27T12:00:00.000Z")
const IN_WINDOW = "2026-12-25T08:00:00.000Z"
const OUT_OF_WINDOW = "2026-11-01T08:00:00.000Z"

function baseMetrics(overrides: Partial<SellerMetricsInput> = {}): SellerMetricsInput {
  return {
    days: 7,
    now: NOW,
    scopeId: "default",
    events: [],
    rfqs: [],
    conversions: [],
    touches: [],
    afterSales: [],
    traffic: [],
    marginSummary: null,
    marginError: null,
    ...overrides,
  }
}

function healthyInput(): SellerHealthInput {
  return {
    metrics: baseMetrics({
      touches: [
        { visitor_id: "visitor_a", utm_source: "google", occurred_at: IN_WINDOW },
        { visitor_id: "visitor_b", utm_source: "google", occurred_at: IN_WINDOW },
      ],
      events: [
        { event_name: "product_view", visitor_id: "visitor_a", session_id: "s1", occurred_at: IN_WINDOW },
        { event_name: "product_view", visitor_id: "visitor_b", session_id: "s2", occurred_at: IN_WINDOW },
        { event_name: "add_to_cart", visitor_id: "visitor_a", session_id: "s1", occurred_at: IN_WINDOW },
      ],
      rfqs: [
        { id: "rfq_1", status: "NEW", source: "quote", created_at: IN_WINDOW },
        { id: "rfq_2", status: "CONTACTED", source: "quote", created_at: IN_WINDOW },
      ],
      conversions: [
        {
          order_id: "order_1",
          visitor_id: "visitor_a",
          customer_id: "customer_1",
          amount: "100",
          currency_code: "CNY",
          occurred_at: IN_WINDOW,
          attribution_source: "google",
        },
        {
          order_id: "order_2",
          visitor_id: "visitor_b",
          customer_id: "customer_2",
          amount: "200",
          currency_code: "CNY",
          occurred_at: IN_WINDOW,
          attribution_source: "google",
        },
      ],
      traffic: [
        {
          provider: "ga4",
          data_origin: "live",
          metric_date: IN_WINDOW,
          sessions: 30,
          spend_amount: "50",
          currency_code: "CNY",
        },
      ],
      marginSummary: {
        rows: [
          {
            currencyUomId: "CNY",
            netRevenue: "300",
            totalCost: "180",
            grossProfit: "120",
            grossMarginRate: "0.4",
            lineCount: 2,
            completeCount: 2,
            incompleteCount: 0,
          },
        ],
        coverage: { netRevenueCovered: "300", netRevenueTotal: "300", ratio: "1" },
      },
    }),
    contents: [
      {
        id: "content_1",
        status: "PUBLISHED",
        seo_title: "SEO 标题",
        seo_description: "SEO 描述",
        published_at: "2026-12-25T00:00:00.000Z",
      },
      {
        id: "content_2",
        status: "PUBLISHED",
        seo_title: "SEO 标题 2",
        seo_description: "SEO 描述 2",
        published_at: "2026-12-24T00:00:00.000Z",
      },
    ],
    compliance: {
      status: "ok",
      rules: [
        {
          ruleCode: "US-DRONE-01",
          statusId: "VERIFIED",
          effectiveFrom: "2026-01-01T00:00:00.000Z",
          effectiveTo: null,
          reviewedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    },
    stocking: {
      status: "ok",
      activeRuleVersionId: "2026-12-27.1",
      advice: [
        {
          adviceId: "advice_1",
          warehouseId: "wh_1",
          productId: "prod_1",
          adviceType: "STOCK",
          signalsSnapshot: { turnoverDays: 30 },
        },
      ],
    },
    site: {
      productCount: 10,
      shippingOptionCount: 2,
      paymentProviderCount: 1,
    },
  }
}

function dimensionByKey(snapshot: ReturnType<typeof computeSellerHealth>) {
  return Object.fromEntries(snapshot.dimensions.map((item) => [item.key, item]))
}

function riskCodes(snapshot: ReturnType<typeof computeSellerHealth>) {
  return snapshot.risk_signals.map((item) => item.code)
}

describe("seller health: definitions and scoring helpers", () => {
  it("defines 7 dimensions with weights summing to 1", () => {
    expect(HEALTH_DIMENSIONS.map((item) => item.key)).toEqual([
      "traffic",
      "conversion",
      "fulfillment",
      "inventory",
      "margin",
      "compliance",
      "content",
    ])
    const total = HEALTH_DIMENSIONS.reduce((sum, item) => sum + item.weight, 0)
    expect(total).toBeCloseTo(1, 6)
    expect(HEALTH_VERSION).toBe("2026-12-27.1")
  })

  it("scores min/max direction thresholds with boundaries", () => {
    expect(scoreByThreshold(0.35, 0.25, 0.35, "min")).toBe(100)
    expect(scoreByThreshold(0.25, 0.25, 0.35, "min")).toBe(60)
    expect(scoreByThreshold(0.3, 0.25, 0.35, "min")).toBe(80)
    expect(scoreByThreshold(0.1, 0.25, 0.35, "min")).toBe(24)
    expect(scoreByThreshold(0, 0.25, 0.35, "min")).toBe(0)
    expect(scoreByThreshold(-0.1, 0.25, 0.35, "min")).toBe(0)
    expect(scoreByThreshold(0.03, 0.08, 0.03, "max")).toBe(100)
    expect(scoreByThreshold(0.08, 0.08, 0.03, "max")).toBe(60)
    expect(scoreByThreshold(0.055, 0.08, 0.03, "max")).toBe(80)
    expect(scoreByThreshold(0.16, 0.08, 0.03, "max")).toBe(30)
    expect(scoreByThreshold(0, 0.08, 0.03, "max")).toBe(100)
  })
})

describe("seller health: healthy and empty scenarios", () => {
  it("scores all 7 dimensions 100 and reports ok with full coverage", () => {
    const snapshot = computeSellerHealth(healthyInput())
    expect(snapshot.overall.status).toBe("ok")
    expect(snapshot.overall.score).toBe(100)
    expect(snapshot.overall.coverage).toBe(1)
    expect(snapshot.overall.missing_dimensions).toEqual([])
    expect(snapshot.dimensions.every((item) => item.status === "ok" && item.score === 100)).toBe(true)
    expect(snapshot.risk_signals).toEqual([])
    expect(snapshot.action_plan).toEqual([])
    expect(snapshot.blocked).toEqual([])
    expect(snapshot.activation_checklist.every((item) => item.status === "done")).toBe(true)
    expect(snapshot.metrics).toHaveLength(10)
  })

  it("marks all dimensions unavailable and overall blocked on empty data without faking zeros", () => {
    const snapshot = computeSellerHealth({
      metrics: baseMetrics(),
      contents: [],
      compliance: { status: "ok", rules: [] },
      stocking: { status: "ok", advice: [], activeRuleVersionId: null },
      site: { productCount: 0, shippingOptionCount: 0, paymentProviderCount: 0 },
    })
    expect(snapshot.overall.status).toBe("blocked")
    expect(snapshot.overall.score).toBeNull()
    expect(snapshot.overall.coverage).toBe(0)
    const dims = dimensionByKey(snapshot)
    for (const key of ["traffic", "conversion", "fulfillment", "inventory", "margin", "compliance", "content"]) {
      expect(dims[key].score).toBeNull()
      expect(dims[key].missing_data).toBe(true)
    }
    expect(dims.traffic.status).toBe("unavailable")
    expect(dims.compliance.status).toBe("unavailable")
    expect(dims.content.status).toBe("unavailable")
    const codes = riskCodes(snapshot)
    expect(codes).toContain("TRAFFIC_NO_VISITS")
    expect(codes).toContain("CONVERSION_NO_ORDERS")
    expect(codes).toContain("MARGIN_DATA_MISSING")
    expect(codes).toContain("COMPLIANCE_NO_RULES")
    expect(codes).toContain("STOCKING_NO_ADVICE")
    expect(codes).toContain("CONTENT_STALE")
    expect(codes).toContain("ACTIVATION_INCOMPLETE")
    expect(snapshot.activation_checklist.every((item) => item.status === "pending")).toBe(true)
    expect(snapshot.missing_data.some((item) => item.scope === "dimension")).toBe(true)
    expect(snapshot.missing_data.some((item) => item.scope === "metric")).toBe(true)
  })

  it("excludes out-of-window facts from metrics and risk signals", () => {
    const input = healthyInput()
    input.metrics = baseMetrics({
      conversions: [
        {
          order_id: "old_order",
          customer_id: "c_old",
          amount: "500",
          currency_code: "CNY",
          occurred_at: OUT_OF_WINDOW,
        },
      ],
    })
    const snapshot = computeSellerHealth(input)
    expect(dimensionByKey(snapshot).conversion.status).toBe("unavailable")
    expect(dimensionByKey(snapshot).conversion.score).toBeNull()
    expect(riskCodes(snapshot)).toContain("CONVERSION_NO_ORDERS")
    // 激活清单的“首次订单”为累计口径，历史订单仍计为已完成
    expect(snapshot.activation_checklist.find((item) => item.key === "first_order")?.status).toBe("done")
  })

  it("does not raise continuous no-traffic risk for short windows (< 3 days)", () => {
    const input = healthyInput()
    input.metrics = baseMetrics({ days: 1 })
    const snapshot = computeSellerHealth(input)
    expect(riskCodes(snapshot)).not.toContain("TRAFFIC_NO_VISITS")
    expect(riskCodes(snapshot)).not.toContain("CONVERSION_NO_ORDERS")
    expect(dimensionByKey(snapshot).traffic.status).toBe("unavailable")
  })
})

describe("seller health: degraded and blocked branches", () => {
  it("marks OFBiz/module outages as blocked and surfaces DATA_SOURCE_BLOCKED", () => {
    const input: SellerHealthInput = {
      metrics: baseMetrics({
        events: [{ event_name: "page_view", visitor_id: "visitor_x", occurred_at: IN_WINDOW }],
        marginError: "connect ECONNREFUSED",
      }),
      contents: [],
      compliance: { status: "blocked", rules: [], reason: "connect ECONNREFUSED" },
      stocking: { status: "blocked", advice: [], activeRuleVersionId: null, reason: "connect ECONNREFUSED" },
      site: {
        productCount: null,
        productCountError: "product module unavailable",
        shippingOptionCount: null,
        shippingOptionError: "fulfillment unavailable",
        paymentProviderCount: null,
        paymentProviderError: "payment unavailable",
      },
    }
    const snapshot = computeSellerHealth(input)
    const dims = dimensionByKey(snapshot)
    expect(dims.traffic.status).toBe("degraded")
    expect(dims.traffic.score).toBeNull()
    expect(dims.conversion.status).toBe("degraded")
    expect(dims.inventory.status).toBe("blocked")
    expect(dims.margin.status).toBe("blocked")
    expect(dims.compliance.status).toBe("blocked")
    expect(snapshot.overall.status).toBe("blocked")
    expect(snapshot.overall.score).toBeNull()
    expect(snapshot.blocked.map((item) => item.source)).toEqual(
      expect.arrayContaining([
        "ofbiz.compliance",
        "ofbiz.stocking",
        "ofbiz.margin",
        "medusa.product",
        "medusa.fulfillment",
      ])
    )
    const codes = riskCodes(snapshot)
    expect(codes).toContain("ATTRIBUTION_MISSING")
    expect(codes).toContain("DATA_SOURCE_BLOCKED")
    const blockedAction = snapshot.action_plan.find((item) => item.id === "risk:DATA_SOURCE_BLOCKED")
    expect(blockedAction?.status).toBe("blocked")
    expect(snapshot.activation_checklist.find((item) => item.key === "first_products")?.status).toBe("blocked")
    expect(snapshot.activation_checklist.find((item) => item.key === "compliance_docs")?.status).toBe("blocked")
  })

  it("treats pending/expired compliance rules as degraded without giving compliance credit", () => {
    const rules: HealthComplianceRuleRow[] = [
      { ruleCode: "R-PENDING", statusId: "PENDING_REVIEW", effectiveFrom: "2026-01-01T00:00:00.000Z" },
      { ruleCode: "R-DRAFT", statusId: "DRAFT", effectiveFrom: "2026-01-01T00:00:00.000Z" },
    ]
    const input = healthyInput()
    input.compliance = { status: "ok", rules }
    const snapshot = computeSellerHealth(input)
    const compliance = dimensionByKey(snapshot).compliance
    expect(compliance.status).toBe("degraded")
    expect(compliance.score).toBeNull()
    expect(riskCodes(snapshot)).toContain("COMPLIANCE_PENDING_REVIEW")
    expect(snapshot.activation_checklist.find((item) => item.key === "compliance_docs")?.status).toBe("pending")
    expect(snapshot.overall.status).toBe("degraded")
    expect(snapshot.overall.coverage).toBeCloseTo(0.9, 4)
  })

  it("detects expired rules and version supersede", () => {
    const summary = summarizeComplianceRules(
      [
        { ruleCode: "R1", statusId: "VERIFIED", effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveTo: null },
        { ruleCode: "R1", statusId: "VERIFIED", effectiveFrom: "2026-06-01T00:00:00.000Z", effectiveTo: null },
        { ruleCode: "R2", statusId: "PENDING_REVIEW", effectiveFrom: "2026-01-01T00:00:00.000Z" },
        { ruleCode: "R3", statusId: "VERIFIED", effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveTo: "2026-06-01T00:00:00.000Z" },
        { ruleCode: "R4", statusId: "VERIFIED", effectiveFrom: "2027-01-01T00:00:00.000Z" },
        { ruleCode: "R5", statusId: "DRAFT", effectiveFrom: "2026-01-01T00:00:00.000Z" },
      ],
      NOW
    )
    expect(summary.verifiedActive).toBe(1)
    expect(summary.superseded).toBe(1)
    expect(summary.pendingReview).toBe(1)
    expect(summary.expired).toBe(1)
    expect(summary.scheduled).toBe(1)
    expect(summary.draft).toBe(1)
    expect(summary.expiredRuleCodes).toEqual(["R3"])
    expect(summary.pendingRuleCodes).toEqual(["R2"])
    expect(summary.verifiedRuleCodes).toEqual(["R1"])

    const input = healthyInput()
    input.compliance = {
      status: "ok",
      rules: [
        { ruleCode: "R1", statusId: "VERIFIED", effectiveFrom: "2026-01-01T00:00:00.000Z" },
        { ruleCode: "R2", statusId: "VERIFIED", effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveTo: "2026-06-01T00:00:00.000Z" },
      ],
    }
    const snapshot = computeSellerHealth(input)
    expect(dimensionByKey(snapshot).compliance.score).toBe(50)
    expect(riskCodes(snapshot)).toContain("COMPLIANCE_EXPIRED")
    expect(snapshot.action_plan.find((item) => item.id === "risk:COMPLIANCE_EXPIRED")?.priority).toBe("P0")
  })

  it("scores inventory from stocking advice and flags slow-moving/insufficient data", () => {
    const summary = summarizeStockingAdvice([
      { adviceId: "a1", productId: "p1", adviceType: "STOCK", signalsSnapshot: { turnoverDays: 30 } },
      { adviceId: "a2", productId: "p2", adviceType: "DO_NOT_STOCK", signalsSnapshot: { turnoverDays: 200 } },
      { adviceId: "a3", productId: "p3", adviceType: "INSUFFICIENT_DATA", gaps: [{ code: "PARAM_MISSING" }] },
    ])
    expect(summary.stock).toBe(1)
    expect(summary.doNotStock).toBe(1)
    expect(summary.insufficient).toBe(1)
    expect(summary.highTurnover).toBe(1)
    expect(summary.slowMoving).toBe(1)
    expect(summary.gapCount).toBe(1)

    const input = healthyInput()
    input.stocking = {
      status: "ok",
      activeRuleVersionId: "2026-12-27.1",
      advice: [
        { adviceId: "a1", productId: "p1", adviceType: "STOCK", signalsSnapshot: { turnoverDays: 30 } },
        { adviceId: "a2", productId: "p2", adviceType: "DO_NOT_STOCK", signalsSnapshot: { turnoverDays: 200 } },
        { adviceId: "a3", productId: "p3", adviceType: "INSUFFICIENT_DATA", gaps: [{ code: "PARAM_MISSING" }] },
      ],
    }
    const snapshot = computeSellerHealth(input)
    const inventory = dimensionByKey(snapshot).inventory
    expect(inventory.status).toBe("degraded")
    expect(inventory.score).toBe(50)
    expect(riskCodes(snapshot)).toContain("INVENTORY_SLOW_MOVING")
    expect(riskCodes(snapshot)).toContain("INVENTORY_INSUFFICIENT_DATA")

    const allInsufficient = healthyInput()
    allInsufficient.stocking = {
      status: "ok",
      activeRuleVersionId: null,
      advice: [{ adviceId: "a1", adviceType: "INSUFFICIENT_DATA", gaps: [{ code: "RATE_MISSING" }] }],
    }
    const snapshot2 = computeSellerHealth(allInsufficient)
    expect(dimensionByKey(snapshot2).inventory.status).toBe("degraded")
    expect(dimensionByKey(snapshot2).inventory.score).toBeNull()
  })

  it("flags negative margin with P0 risk and zero score", () => {
    const input = healthyInput()
    input.metrics = baseMetrics({
      conversions: [
        { order_id: "o1", customer_id: "c1", amount: "100", currency_code: "CNY", occurred_at: IN_WINDOW },
      ],
      marginSummary: {
        rows: [
          {
            currencyUomId: "CNY",
            netRevenue: "100",
            totalCost: "110",
            grossProfit: "-10",
            grossMarginRate: "-0.1",
            lineCount: 1,
            completeCount: 1,
            incompleteCount: 0,
          },
        ],
        coverage: { netRevenueCovered: "100", netRevenueTotal: "100", ratio: "1" },
      },
    })
    const snapshot = computeSellerHealth(input)
    expect(dimensionByKey(snapshot).margin.score).toBe(0)
    expect(riskCodes(snapshot)).toContain("MARGIN_NEGATIVE")
    const action = snapshot.action_plan.find((item) => item.id === "risk:MARGIN_NEGATIVE")
    expect(action?.priority).toBe("P0")
  })

  it("flags high return rate and stale content", () => {
    const input = healthyInput()
    input.metrics = baseMetrics({
      conversions: [
        { order_id: "o1", customer_id: "c1", amount: "100", currency_code: "CNY", occurred_at: IN_WINDOW },
        { order_id: "o2", customer_id: "c2", amount: "100", currency_code: "CNY", occurred_at: IN_WINDOW },
      ],
      afterSales: [{ order_id: "o1", type: "return", status: "OPEN", created_at: IN_WINDOW }],
    })
    input.contents = [
      {
        id: "c1",
        status: "PUBLISHED",
        seo_title: "标题",
        seo_description: "描述",
        published_at: "2026-10-01T00:00:00.000Z",
      },
    ]
    const snapshot = computeSellerHealth(input)
    expect(dimensionByKey(snapshot).fulfillment.score).toBeLessThan(60)
    expect(riskCodes(snapshot)).toContain("RETURN_RATE_HIGH")
    expect(riskCodes(snapshot)).toContain("CONTENT_STALE")
    const content = summarizeContent(input.contents, NOW)
    expect(content.daysSinceLatest).toBeGreaterThan(30)
    expect(content.seoScore).toBe(100)
    expect(content.freshnessScore).toBe(10)
  })

  it("handles content with only drafts as degraded without score", () => {
    const input = healthyInput()
    input.contents = [{ id: "c1", status: "DRAFT", seo_title: "t", seo_description: "d" }]
    const snapshot = computeSellerHealth(input)
    expect(dimensionByKey(snapshot).content.status).toBe("degraded")
    expect(dimensionByKey(snapshot).content.score).toBeNull()
    expect(riskCodes(snapshot)).toContain("CONTENT_STALE")
  })
})

describe("seller health: replay, privacy and drilldown", () => {
  it("builds deterministic report hash and markdown for the same as_of input", () => {
    const snapshotA = computeSellerHealth(healthyInput())
    const snapshotB = computeSellerHealth(healthyInput())
    const reportA = buildHealthReport(snapshotA, { generatedAt: NOW })
    const reportB = buildHealthReport(snapshotB, { generatedAt: NOW })
    const reportLater = buildHealthReport(snapshotB, { generatedAt: new Date("2027-01-01T00:00:00.000Z") })
    expect(reportA.report_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(reportA.report_hash).toBe(reportB.report_hash)
    expect(reportA.report_hash).toBe(reportLater.report_hash)
    expect(reportA.generated_at).not.toBe(reportLater.generated_at)
    const markdownA = renderHealthReportMarkdown(reportA)
    const markdownB = renderHealthReportMarkdown(reportB)
    expect(markdownA).toBe(markdownB)
    expect(markdownA).toContain("卖家健康度周度诊断报告")
    expect(markdownA).toContain("七维评分明细")
    expect(markdownA).toContain("风险信号")
    expect(markdownA).toContain("上线激活清单")

    const differentWindow = healthyInput()
    differentWindow.metrics = baseMetrics({ ...differentWindow.metrics, days: 30 })
    const reportC = buildHealthReport(computeSellerHealth(differentWindow), { generatedAt: NOW })
    expect(reportC.report_hash).not.toBe(reportA.report_hash)
  })

  it("keeps report free of sensitive plaintext while exposing drilldown paths", () => {
    const input = healthyInput()
    input.metrics = baseMetrics({
      ...input.metrics,
      rfqs: [
        {
          id: "rfq_1",
          status: "NEW",
          source: "quote",
          created_at: IN_WINDOW,
          name: "Buyer One",
          email: "buyer@example.com",
          phone: "13800138000",
        } as never,
      ],
      conversions: [
        {
          order_id: "o1",
          customer_id: "c1",
          amount: "100",
          currency_code: "CNY",
          occurred_at: IN_WINDOW,
          email: "buyer@example.com",
          token: "secret-token",
        } as never,
      ],
    })
    input.contents = [
      {
        id: "c1",
        status: "PUBLISHED",
        seo_title: "标题",
        seo_description: "描述",
        published_at: "2026-12-25T00:00:00.000Z",
        body: "buyer@example.com 13800138000",
        title: "secret-token",
      } as never,
    ]
    const report = buildHealthReport(computeSellerHealth(input), { generatedAt: NOW })
    const json = JSON.stringify(report)
    const markdown = renderHealthReportMarkdown(report)
    for (const secret of ["buyer@example.com", "13800138000", "secret-token", "Buyer One"]) {
      expect(json).not.toContain(secret)
      expect(markdown).not.toContain(secret)
    }
    expect(json).toContain("/admin/growth/metrics/")
    expect(json).toContain("/admin/growth/compliance/rules")
    expect(json).toContain("/admin/growth/stocking/advice")
    expect(json).toContain("/admin/growth/content")
    expect(markdown).toContain("/admin/growth/metrics/")
    expect(report.dimensions.every((item) => item.drilldown !== null)).toBe(true)
  })

  it("parses as_of strictly", () => {
    expect(parseHealthAsOf(undefined)).toBeNull()
    expect(parseHealthAsOf("")).toBeNull()
    expect(parseHealthAsOf("not-a-date")).toBeUndefined()
    expect(parseHealthAsOf("2026-12-27T12:00:00Z")?.toISOString()).toBe("2026-12-27T12:00:00.000Z")
  })
})

describe("seller health: seller_health contract alignment (TR-9.3)", () => {
  it("matches contract fields and risk/checklist codes in contracts/mappings/seller-health.md", () => {
    const docPath = path.resolve(__dirname, "../../../../../../contracts/mappings/seller-health.md")
    expect(fs.existsSync(docPath)).toBe(true)
    const doc = fs.readFileSync(docPath, "utf8")
    const report = buildHealthReport(computeSellerHealth(healthyInput()), { generatedAt: NOW })
    const topLevelKeys = [
      "report_version",
      "report_hash",
      "generated_at",
      "health_version",
      "metric_dict_version",
      "window",
      "scope_id",
      "overall",
      "dimensions",
      "risk_signals",
      "activation_checklist",
      "action_plan",
      "blocked",
      "missing_data",
      "metrics",
      "data_sources",
      "disclaimer",
    ]
    for (const key of topLevelKeys) {
      expect(Object.prototype.hasOwnProperty.call(report, key)).toBe(true)
      expect(doc).toContain(`\`${key}\``)
    }
    for (const key of Object.keys(report.overall)) {
      expect(doc).toContain(`\`${key}\``)
    }
    for (const dimension of HEALTH_DIMENSIONS) {
      expect(doc).toContain(dimension.key)
    }
    for (const code of [
      "TRAFFIC_NO_VISITS",
      "CONVERSION_NO_ORDERS",
      "COMPLIANCE_EXPIRED",
      "COMPLIANCE_PENDING_REVIEW",
      "MARGIN_NEGATIVE",
      "INVENTORY_SLOW_MOVING",
      "DATA_SOURCE_BLOCKED",
    ]) {
      expect(doc).toContain(code)
    }
    for (const key of [
      "site_basics",
      "first_products",
      "content_seo",
      "payment_logistics",
      "compliance_docs",
      "first_inquiry",
      "first_order",
    ]) {
      expect(doc).toContain(key)
    }
    expect(doc).toContain("seller_health")
    expect(doc).toContain("/admin/growth/health")
    expect(doc).toContain("/admin/growth/health/report")
  })
})
