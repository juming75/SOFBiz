import {
  computeMetricDrilldown,
  computeSellerMetrics,
  isMetricKey,
  METRIC_DICT_VERSION,
  resolveThresholds,
  SELLER_METRICS,
  validateThresholdOverride,
  type SellerMetricsInput,
} from "../seller/metrics"

const NOW = new Date("2026-12-27T12:00:00.000Z")
const IN_WINDOW = "2026-12-20T08:00:00.000Z"
const OUT_OF_WINDOW = "2026-10-01T08:00:00.000Z"

function baseInput(overrides: Partial<SellerMetricsInput> = {}): SellerMetricsInput {
  return {
    days: 30,
    now: NOW,
    scopeId: "default",
    events: [],
    rfqs: [],
    conversions: [],
    touches: [],
    afterSales: [],
    traffic: [],
    ...overrides,
  }
}

function byKey(results: ReturnType<typeof computeSellerMetrics>) {
  return Object.fromEntries(results.map((item) => [item.key, item]))
}

describe("seller metrics: dictionary & thresholds", () => {
  it("returns all 10 decision metrics with dict version and default thresholds", () => {
    const results = computeSellerMetrics(baseInput())
    expect(results.length).toBe(10)
    expect(results.map((item) => item.key)).toEqual(SELLER_METRICS.map((item) => item.key))
    for (const item of results) {
      expect(item.dict_version).toBe(METRIC_DICT_VERSION)
      expect(item.threshold.source).toBe("platform_default")
      expect(item.action.length).toBeGreaterThan(0)
    }
    expect(isMetricKey("gmv")).toBe(true)
    expect(isMetricKey("unknown")).toBe(false)
  })

  it("resolves seller override over platform default with scope and enabled checks", () => {
    const resolved = resolveThresholds(
      [
        {
          metric_key: "product_view_to_cart_rate",
          scope_id: "store_a",
          threshold_value: "0.09",
          target_value: "0.12",
          enabled: true,
          updated_at: "2026-12-26T00:00:00.000Z",
          updated_by: "ops",
        },
        {
          metric_key: "gmv",
          scope_id: "store_a",
          threshold_value: "1000",
          enabled: false,
        },
        {
          metric_key: "aov",
          scope_id: "store_b",
          threshold_value: "999",
          enabled: true,
        },
      ],
      "store_a"
    )
    expect(resolved.product_view_to_cart_rate.source).toBe("seller_override")
    expect(resolved.product_view_to_cart_rate.threshold_value).toBe(0.09)
    expect(resolved.product_view_to_cart_rate.target_value).toBe(0.12)
    expect(resolved.product_view_to_cart_rate.updated_by).toBe("ops")
    expect(resolved.gmv.source).toBe("platform_default")
    expect(resolved.aov.source).toBe("platform_default")
  })

  it("validates threshold override input", () => {
    const ok = validateThresholdOverride("return_rate", {
      scope_id: "store_a",
      threshold_value: 0.05,
      target_value: "0.02",
      updated_by: "merchant",
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.threshold_value).toBe("0.050000")
      expect(ok.value.target_value).toBe("0.020000")
    }
    expect(validateThresholdOverride("unknown", { threshold_value: 1 }).ok).toBe(false)
    expect(validateThresholdOverride("gmv", { threshold_value: -1 }).ok).toBe(false)
    expect(validateThresholdOverride("gmv", { threshold_value: "abc" }).ok).toBe(false)
    expect(validateThresholdOverride("gmv", { threshold_value: 1, scope_id: "bad scope" }).ok).toBe(false)
    expect(validateThresholdOverride("gmv", null).ok).toBe(false)
    const defaultScope = validateThresholdOverride("gmv", { threshold_value: 0 })
    expect(defaultScope.ok).toBe(true)
    if (defaultScope.ok) expect(defaultScope.value.scope_id).toBe("default")
  })

  it("applies seller override to metric result threshold", () => {
    const results = byKey(
      computeSellerMetrics(
        baseInput({
          scopeId: "store_a",
          overrides: [
            {
              metric_key: "product_view_to_cart_rate",
              scope_id: "store_a",
              threshold_value: "0.09",
              target_value: "0.12",
              enabled: true,
              updated_at: "2026-12-26T00:00:00.000Z",
              updated_by: "ops",
            },
          ],
        })
      )
    )
    expect(results.product_view_to_cart_rate.threshold.source).toBe("seller_override")
    expect(results.product_view_to_cart_rate.threshold.threshold_value).toBe(0.09)
  })
})

describe("seller metrics: calculations", () => {
  it("computes product_view_to_cart_rate and handles missing events", () => {
    const withEvents = byKey(
      computeSellerMetrics(
        baseInput({
          events: [
            { event_name: "product_view", visitor_id: "v1", session_id: "s1", occurred_at: IN_WINDOW },
            { event_name: "product_view", visitor_id: "v2", session_id: "s2", occurred_at: IN_WINDOW },
            { event_name: "add_to_cart", visitor_id: "v1", session_id: "s1", occurred_at: IN_WINDOW },
            { event_name: "page_view", visitor_id: "v2", session_id: "s2", occurred_at: IN_WINDOW },
          ],
        })
      )
    ).product_view_to_cart_rate
    expect(withEvents.status).toBe("ok")
    expect(withEvents.value).toBe(0.5)

    const missing = byKey(computeSellerMetrics(baseInput())).product_view_to_cart_rate
    expect(missing.status).toBe("unavailable")
    expect(missing.value).toBeNull()
    expect(missing.reason).toContain("product_view")
  })

  it("computes inquiry_order_conversion_rate with degraded and unavailable branches", () => {
    const rfqs = Array.from({ length: 4 }, (_, index) => ({
      id: `rfq_${index}`,
      created_at: IN_WINDOW,
    }))
    const conversions = [
      { order_id: "o1", amount: "100.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o2", amount: "200.00", currency_code: "cny", occurred_at: IN_WINDOW },
    ]
    const ok = byKey(
      computeSellerMetrics(baseInput({ rfqs, conversions }))
    ).inquiry_order_conversion_rate
    expect(ok.status).toBe("ok")
    expect(ok.value).toBe(0.5)

    const degraded = byKey(computeSellerMetrics(baseInput({ conversions }))).inquiry_order_conversion_rate
    expect(degraded.status).toBe("degraded")
    expect(degraded.value).toBeNull()
    expect(degraded.reason).toContain("无询盘")

    const unavailable = byKey(computeSellerMetrics(baseInput())).inquiry_order_conversion_rate
    expect(unavailable.status).toBe("unavailable")
  })

  it("computes gmv and aov with multi-currency breakdown", () => {
    const conversions = [
      { order_id: "o1", customer_id: "c1", amount: "100.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o2", customer_id: "c2", amount: "50.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o3", customer_id: "c1", amount: "20.00", currency_code: "usd", occurred_at: IN_WINDOW },
      { order_id: "o4", amount: "999.00", currency_code: "cny", occurred_at: OUT_OF_WINDOW },
    ]
    const results = byKey(computeSellerMetrics(baseInput({ conversions })))
    expect(results.gmv.status).toBe("ok")
    expect(results.gmv.value).toBe(150)
    expect(results.gmv.currency_code).toBe("cny")
    expect(results.gmv.breakdown).toEqual([
      { currency_code: "cny", amount: 150, orders: 2 },
      { currency_code: "usd", amount: 20, orders: 1 },
    ])
    expect(results.aov.status).toBe("ok")
    expect(results.aov.value).toBe(75)
    expect(results.aov.currency_code).toBe("cny")
    expect(results.aov.breakdown[0]).toEqual({ currency_code: "cny", aov: 75, orders: 2 })
  })

  it("returns unavailable for gmv/aov/return/repeat when there are no orders", () => {
    const results = byKey(computeSellerMetrics(baseInput()))
    expect(results.gmv.status).toBe("unavailable")
    expect(results.aov.status).toBe("unavailable")
    expect(results.return_rate.status).toBe("unavailable")
    expect(results.repeat_purchase_rate.status).toBe("unavailable")
  })

  it("computes return_rate from after-sales cases within window", () => {
    const conversions = [
      { order_id: "o1", amount: "100.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o2", amount: "200.00", currency_code: "cny", occurred_at: IN_WINDOW },
    ]
    const afterSales = [
      { order_id: "o1", type: "return", status: "accepted", created_at: IN_WINDOW },
      { order_id: "o1", type: "refund", status: "refunded", created_at: IN_WINDOW },
      { order_id: "o2", type: "exchange", status: "submitted", created_at: IN_WINDOW },
      { order_id: "o9", type: "return", status: "accepted", created_at: IN_WINDOW },
      { order_id: "o2", type: "return", status: "accepted", created_at: OUT_OF_WINDOW },
    ]
    const result = byKey(
      computeSellerMetrics(baseInput({ conversions, afterSales }))
    ).return_rate
    expect(result.status).toBe("ok")
    expect(result.value).toBe(0.5)
    expect(result.breakdown[0]).toEqual({ orders: 2, return_orders: 1 })
  })

  it("computes repeat_purchase_rate and degrades when customer ids are missing", () => {
    const conversions = [
      { order_id: "o1", customer_id: "c1", amount: "10.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o2", customer_id: "c1", amount: "10.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o3", customer_id: "c2", amount: "10.00", currency_code: "cny", occurred_at: IN_WINDOW },
    ]
    const ok = byKey(computeSellerMetrics(baseInput({ conversions }))).repeat_purchase_rate
    expect(ok.status).toBe("ok")
    expect(ok.value).toBe(0.5)

    const noCustomer = byKey(
      computeSellerMetrics(
        baseInput({
          conversions: [
            { order_id: "o1", amount: "10.00", currency_code: "cny", occurred_at: IN_WINDOW },
          ],
        })
      )
    ).repeat_purchase_rate
    expect(noCustomer.status).toBe("unavailable")
    expect(noCustomer.reason).toContain("客户标识")
  })

  it("computes cac_roi and marks fixture data as degraded", () => {
    const conversions = [
      { order_id: "o1", amount: "300.00", currency_code: "cny", occurred_at: IN_WINDOW },
    ]
    const fixtureTraffic = [
      {
        provider: "fixture",
        data_origin: "fixture",
        metric_date: IN_WINDOW,
        channel: "paid_social",
        spend_amount: "100.00",
        currency_code: "usd",
      },
    ]
    const fixtureResult = byKey(
      computeSellerMetrics(baseInput({ conversions, traffic: fixtureTraffic }))
    ).cac_roi
    expect(fixtureResult.status).toBe("degraded")
    expect(fixtureResult.value).toBe(3)
    expect(fixtureResult.data_origin).toBe("fixture")
    expect(fixtureResult.reason).toContain("fixture")
    expect(fixtureResult.breakdown[0]).toEqual({
      spend: 100,
      orders: 1,
      cac: 100,
      roi: 3,
      data_origin: "fixture",
    })

    const liveResult = byKey(
      computeSellerMetrics(
        baseInput({
          conversions,
          traffic: [{ ...fixtureTraffic[0], provider: "ga4", data_origin: "live" }],
        })
      )
    ).cac_roi
    expect(liveResult.status).toBe("ok")
    expect(liveResult.data_origin).toBe("live")

    const missing = byKey(computeSellerMetrics(baseInput({ conversions }))).cac_roi
    expect(missing.status).toBe("unavailable")
    expect(missing.reason).toContain("花费")
  })

  it("computes traffic_source_quality by source with degraded/unavailable semantics", () => {
    const touches = [
      {
        id: "t1",
        visitor_id: "v1",
        session_id: "s1",
        landing_path: "/products/a",
        utm_source: "google",
        occurred_at: IN_WINDOW,
      },
      {
        id: "t2",
        visitor_id: "v2",
        session_id: "s2",
        landing_path: "/products/b",
        utm_source: "google",
        occurred_at: IN_WINDOW,
      },
    ]
    const conversions = [
      {
        order_id: "o1",
        visitor_id: "v1",
        amount: "100.00",
        currency_code: "cny",
        attribution_source: "google",
        occurred_at: IN_WINDOW,
      },
    ]
    const result = byKey(
      computeSellerMetrics(baseInput({ touches, conversions }))
    ).traffic_source_quality
    expect(result.status).toBe("ok")
    expect(result.value).toBe(0.5)
    expect(result.breakdown[0]).toEqual({
      source: "google",
      visitors: 2,
      orders: 1,
      revenue: 100,
      conversion_rate: 0.5,
    })

    const degraded = byKey(
      computeSellerMetrics(
        baseInput({
          events: [
            { event_name: "page_view", visitor_id: "v1", utm_source: "google", occurred_at: IN_WINDOW },
          ],
        })
      )
    ).traffic_source_quality
    expect(degraded.status).toBe("degraded")
    expect(degraded.value).toBeNull()

    const unavailable = byKey(computeSellerMetrics(baseInput())).traffic_source_quality
    expect(unavailable.status).toBe("unavailable")
  })

  it("keeps P1 metrics unavailable without fabricating values", () => {
    const results = byKey(computeSellerMetrics(baseInput()))
    expect(results.real_gross_margin.status).toBe("unavailable")
    expect(results.real_gross_margin.value).toBeNull()
    expect(results.real_gross_margin.reason).toContain("P1a")
    expect(results.compliance_cost_ratio.status).toBe("unavailable")
    expect(results.compliance_cost_ratio.value).toBeNull()
    expect(results.compliance_cost_ratio.reason).toContain("P1c")
  })

  it("computes real_gross_margin from OFBiz margin summary when complete", () => {
    const results = byKey(
      computeSellerMetrics(
        baseInput({
          marginSummary: {
            rows: [
              {
                bucket: "2026-12-20",
                currencyUomId: "CNY",
                netRevenue: "200.00",
                totalCost: "120.00",
                grossProfit: "80.00",
                grossMarginRate: "0.400000",
                lineCount: 2,
                completeCount: 2,
                incompleteCount: 0,
              },
              {
                bucket: "2026-12-21",
                currencyUomId: "CNY",
                netRevenue: "100.00",
                totalCost: "60.00",
                grossProfit: "40.00",
                grossMarginRate: "0.400000",
                lineCount: 1,
                completeCount: 1,
                incompleteCount: 0,
              },
            ],
            coverage: { netRevenueCovered: "300.00", netRevenueTotal: "300.00", ratio: "1.000000" },
            gaps: [],
          },
        })
      )
    )
    expect(results.real_gross_margin.status).toBe("ok")
    expect(results.real_gross_margin.value).toBeCloseTo(0.4, 4)
    expect(results.real_gross_margin.currency_code).toBe("cny")
    expect(results.real_gross_margin.breakdown[0]).toMatchObject({
      currency_code: "cny",
      net_revenue: 300,
      total_cost: 180,
      gross_profit: 120,
      complete_lines: 3,
      incomplete_lines: 0,
    })
  })

  it("marks real_gross_margin degraded when incomplete lines or coverage gaps exist", () => {
    const results = byKey(
      computeSellerMetrics(
        baseInput({
          marginSummary: {
            rows: [
              {
                bucket: "2026-12-20",
                currencyUomId: "CNY",
                netRevenue: "200.00",
                totalCost: "150.00",
                grossProfit: "50.00",
                lineCount: 2,
                completeCount: 1,
                incompleteCount: 1,
              },
            ],
            coverage: { netRevenueCovered: "200.00", netRevenueTotal: "260.00", ratio: "0.769231" },
            gaps: [{ componentTypeId: "WAREHOUSE", reason: "RATE_MISSING" }],
          },
        })
      )
    )
    expect(results.real_gross_margin.status).toBe("degraded")
    expect(results.real_gross_margin.value).toBeCloseTo(0.25, 4)
    expect(results.real_gross_margin.reason).toContain("覆盖率")
    expect(results.real_gross_margin.breakdown.some((row) => "gaps" in row)).toBe(true)
  })

  it("returns unavailable for real_gross_margin when OFBiz fails or snapshots are absent", () => {
    const failed = byKey(computeSellerMetrics(baseInput({ marginError: "OFBIZ_REST_URL is not configured" })))
    expect(failed.real_gross_margin.status).toBe("unavailable")
    expect(failed.real_gross_margin.value).toBeNull()
    expect(failed.real_gross_margin.reason).toContain("OFBIZ_REST_URL")

    const empty = byKey(
      computeSellerMetrics(
        baseInput({
          marginSummary: { rows: [], coverage: { ratio: null }, gaps: [{ componentTypeId: "PURCHASE", reason: "RATE_MISSING" }] },
        })
      )
    )
    expect(empty.real_gross_margin.status).toBe("unavailable")
    expect(empty.real_gross_margin.value).toBeNull()
    expect(empty.real_gross_margin.reason).toContain("无落地成本快照")
  })
})

describe("seller metrics: drilldown", () => {
  const input = baseInput({
    events: [
      { event_name: "product_view", visitor_id: "v1", session_id: "s1", occurred_at: IN_WINDOW },
      { event_name: "add_to_cart", visitor_id: "v1", session_id: "s1", occurred_at: IN_WINDOW },
    ],
    conversions: [
      { order_id: "o1", customer_id: "c1", amount: "100.00", currency_code: "cny", occurred_at: IN_WINDOW },
      { order_id: "o2", customer_id: "c1", amount: "50.00", currency_code: "cny", occurred_at: IN_WINDOW },
    ],
    touches: [
      {
        id: "t1",
        visitor_id: "v1",
        session_id: "s1",
        landing_path: "/products/a",
        utm_source: "google",
        occurred_at: IN_WINDOW,
      },
    ],
    afterSales: [{ order_id: "o1", type: "return", status: "accepted", created_at: IN_WINDOW }],
    traffic: [
      {
        provider: "fixture",
        data_origin: "fixture",
        metric_date: IN_WINDOW,
        channel: "paid_social",
        spend_amount: "100.00",
        currency_code: "usd",
      },
    ],
  })

  it("returns whitelisted rows for each metric and respects limit", () => {
    const gmv = computeMetricDrilldown("gmv", input, 1)
    expect(gmv?.count).toBe(2)
    expect(gmv?.rows.length).toBe(1)
    expect(gmv?.rows[0]).toMatchObject({ order_id: expect.any(String), currency_code: "cny" })

    const returns = computeMetricDrilldown("return_rate", input)
    expect(returns?.rows[0]).toMatchObject({ order_id: "o1", type: "return" })

    const repeat = computeMetricDrilldown("repeat_purchase_rate", input)
    expect(repeat?.rows[0]).toEqual({ customer_id: "c1", orders: 2, total_amount: 150 })

    const cart = computeMetricDrilldown("product_view_to_cart_rate", input)
    expect(cart?.rows.map((row) => row.event_name).sort()).toEqual(["add_to_cart", "product_view"])

    const source = computeMetricDrilldown("traffic_source_quality", input)
    expect(source?.rows[0]).toMatchObject({ visitor_id: "v1", source: "google" })

    const cac = computeMetricDrilldown("cac_roi", input)
    expect(cac?.rows[0]).toMatchObject({ data_origin: "fixture", spend_amount: "100.00" })
  })

  it("returns note for P1 metrics and null for unknown key", () => {
    const margin = computeMetricDrilldown("real_gross_margin", input)
    expect(margin?.rows).toEqual([])
    expect(margin?.note).toContain("P1a")
    const compliance = computeMetricDrilldown("compliance_cost_ratio", input)
    expect(compliance?.note).toContain("P1c")
    expect(computeMetricDrilldown("unknown", input)).toBeNull()
  })
})
