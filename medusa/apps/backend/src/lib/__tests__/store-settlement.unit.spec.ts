import {
  assertSettlementConfirmable,
  buildSettlementSnapshot,
  buildSettlementStatementKey,
  calculateSettlementTotals,
  parseSettlementExpectedVersion,
  parseSettlementMinor,
  settlementPeriodsOverlap,
  StoreSettlementError,
  type SettlementSplitLike,
} from "../store-settlement"

const WINDOW = {
  periodStart: "2026-01-01",
  periodEnd: "2026-02-01",
}

function validSplit(overrides: Partial<SettlementSplitLike> = {}): SettlementSplitLike {
  return {
    id: "split_1",
    split_key: "order_1:carton",
    order_id: "order_1",
    store_code: "carton",
    currency_code: "CNY",
    gross_amount: "100.00",
    commission_amount: "1.00",
    payable_amount: "100.00",
    sync_status: "synced",
    channel_order_id: "S0123456789abcdef012",
    ofbiz_order_id: "10360",
    order: {
      id: "order_1",
      display_id: 1001,
      created_at: "2026-01-05T00:00:00.000Z",
      currency_code: "CNY",
    },
    ...overrides,
  }
}

function expectSettlementError(code: number, fn: () => unknown): StoreSettlementError {
  try {
    fn()
    throw new Error(`expected StoreSettlementError ${code}`)
  } catch (error) {
    expect(error).toBeInstanceOf(StoreSettlementError)
    const settlementError = error as StoreSettlementError
    expect(settlementError.code).toBe(code)
    expect(settlementError.httpStatus).toBe(Math.floor(code / 100))
    return settlementError
  }
}

describe("M3-S1 settlement period and deterministic key", () => {
  it("normalizes date-only boundaries as UTC and keeps equivalent instants stable", () => {
    const fromDateOnly = buildSettlementStatementKey({
      storeCode: "carton",
      currencyCode: "CNY",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-01",
    })
    const fromUtc = buildSettlementStatementKey({
      storeCode: "carton",
      currencyCode: "CNY",
      periodStart: "2026-01-01T00:00:00.000Z",
      periodEnd: "2026-02-01T00:00:00.000Z",
    })
    const fromShanghaiOffset = buildSettlementStatementKey({
      storeCode: "carton",
      currencyCode: "CNY",
      periodStart: "2026-01-01T08:00:00+08:00",
      periodEnd: "2026-02-01T08:00:00+08:00",
    })

    expect(fromDateOnly).toBe(fromUtc)
    expect(fromDateOnly).toBe(fromShanghaiOffset)
    expect(fromDateOnly).toMatch(/^stl_carton_CNY_/)
  })

  it("rejects inverted, too long, unknown store and unsupported currency windows", () => {
    expectSettlementError(42216, () => buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      periodStart: "2026-02-01",
      periodEnd: "2026-01-01",
      splits: [],
    }))
    expectSettlementError(42216, () => buildSettlementSnapshot({
      storeCode: "carton",
      periodStart: "2026-01-01",
      periodEnd: "2027-02-01",
      splits: [],
    }))
    expectSettlementError(42216, () => buildSettlementSnapshot({
      storeCode: "unknown-store",
      ...WINDOW,
      splits: [],
    }))
    expectSettlementError(42216, () => buildSettlementSnapshot({
      storeCode: "carton",
      currencyCode: "JPY",
      ...WINDOW,
      splits: [],
    }))
  })

  it("treats periods as half-open so adjacent windows do not overlap", () => {
    expect(settlementPeriodsOverlap(
      { period_start: "2026-01-01", period_end: "2026-02-01" },
      { period_start: "2026-02-01", period_end: "2026-03-01" }
    )).toBe(false)
    expect(settlementPeriodsOverlap(
      { period_start: "2026-01-01", period_end: "2026-02-15" },
      { period_start: "2026-02-01", period_end: "2026-03-01" }
    )).toBe(true)
  })
})

describe("M3-S1 integer settlement amounts", () => {
  it("aggregates CNY and zero-decimal JPY values with bigint arithmetic", () => {
    const cny = calculateSettlementTotals({
      currencyCode: "CNY",
      splitAmounts: [
        { grossMinor: 10010n, commissionMinor: 100n, payableMinor: 10010n },
        { grossMinor: 20020n, commissionMinor: 200n, payableMinor: 20020n },
      ],
      refundMinors: [3030n],
    })
    expect(cny.gross_minor).toBe("30030")
    expect(cny.commission_minor).toBe("300")
    expect(cny.refund_minor).toBe("3030")
    expect(cny.payable_minor).toBe("26700")
    expect(cny.payable_amount).toBe("267.00")

    expect(parseSettlementMinor("1235", "JPY")).toBe(1235n)
    const jpy = calculateSettlementTotals({
      currencyCode: "JPY",
      splitAmounts: [{ grossMinor: 1000n, commissionMinor: 0n, payableMinor: 1000n }],
      refundMinors: [200n],
    })
    expect(jpy.gross_amount).toBe("1000")
    expect(jpy.payable_amount).toBe("800")
  })

  it("builds traceable totals from eligible splits and refunded after-sales cases", () => {
    const snapshot = buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      splits: [
        validSplit({
          id: "split_1",
          order_id: "order_1",
          gross_amount: "100.10",
          commission_amount: "1.00",
          payable_amount: "100.10",
        }),
        validSplit({
          id: "split_2",
          split_key: "order_2:carton",
          order_id: "order_2",
          gross_amount: "200.20",
          commission_amount: "2.00",
          payable_amount: "200.20",
          order: { id: "order_2", display_id: 1002, created_at: "2026-01-06T00:00:00.000Z" },
        }),
      ],
      afterSalesCases: [
        {
          id: "as_refund_1",
          order_id: "order_1",
          order_created_at: "2026-01-05T00:00:00.000Z",
          status: "refunded",
          requested_amount: "30.30",
          currency_code: "CNY",
          payload: { store_code: "carton" },
        },
      ],
    })

    expect(snapshot.statement_key).toBe(buildSettlementStatementKey({
      storeCode: "carton",
      currencyCode: "CNY",
      ...WINDOW,
    }))
    expect(snapshot.source_split_ids).toEqual(["split_1", "split_2"])
    expect(snapshot.source_refund_ids).toEqual(["as_refund_1"])
    expect(snapshot.counts.included_split_count).toBe(2)
    expect(snapshot.counts.included_order_count).toBe(2)
    expect(snapshot.counts.included_refund_count).toBe(1)
    expect(snapshot.totals).toMatchObject({
      gross_minor: "30030",
      commission_minor: "300",
      refund_minor: "3030",
      payable_minor: "26700",
      gross_amount: "300.30",
      payable_amount: "267.00",
    })
  })
})

describe("M3-S1 refund and split gates", () => {
  it("only counts refunded cases from the same store and currency", () => {
    const snapshot = buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      splits: [validSplit()],
      afterSalesCases: [
        {
          id: "as_included",
          order_id: "order_1",
          order_created_at: "2026-01-05T00:00:00.000Z",
          status: "refunded",
          requested_amount: "10.00",
          currency_code: "CNY",
          payload: { store_code: "carton" },
        },
        {
          id: "as_submitted",
          status: "submitted",
          requested_amount: "20.00",
          currency_code: "CNY",
          payload: { store_code: "carton" },
        },
        {
          id: "as_other_store",
          status: "refunded",
          requested_amount: "30.00",
          currency_code: "CNY",
          payload: { store_code: "steel" },
        },
        {
          id: "as_other_currency",
          status: "refunded",
          requested_amount: "40.00",
          currency_code: "USD",
          payload: { store_code: "carton" },
        },
      ],
    })

    expect(snapshot.included_refunds.map((item) => item.after_sales_id)).toEqual(["as_included"])
    expect(snapshot.totals.refund_minor).toBe("1000")
    expect(snapshot.excluded.map((item) => item.reason_code).sort()).toEqual([
      "refund_not_refunded",
      "refund_store_mismatch",
    ])
    expect(snapshot.blocking_issues.map((item) => item.source_id)).toEqual(["as_other_currency"])
    expect(snapshot.blocking_issues[0].reason_code).toBe("refund_currency_mismatch")
  })

  it("attributes refunds to the originating order period so adjacent periods do not double count", () => {
    const refund = {
      id: "as_cross_period",
      order_id: "order_old",
      order_created_at: "2025-12-15T00:00:00.000Z",
      status: "refunded",
      requested_amount: "88.00",
      currency_code: "CNY",
      payload: { store_code: "carton" },
    }

    const january = buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      splits: [validSplit()],
      afterSalesCases: [refund],
    })
    expect(january.included_refunds).toHaveLength(0)
    expect(january.totals.refund_minor).toBe("0")
    expect(january.excluded.map((item) => item.reason_code)).toContain("refund_outside_period")

    const december = buildSettlementSnapshot({
      storeCode: "carton",
      periodStart: "2025-12-01",
      periodEnd: "2026-01-01",
      splits: [validSplit({
        id: "split_old",
        order_id: "order_old",
        order: { id: "order_old", created_at: "2025-12-15T00:00:00.000Z" },
      })],
      afterSalesCases: [refund],
    })
    expect(december.included_refunds.map((item) => item.after_sales_id)).toEqual(["as_cross_period"])
    expect(december.included_refunds[0].order_created_at).toBe("2025-12-15T00:00:00.000Z")
    expect(december.totals.refund_minor).toBe("8800")
  })

  it("rejects malformed expected_version and accepts empty or positive integers", () => {
    expect(parseSettlementExpectedVersion(undefined)).toBeNull()
    expect(parseSettlementExpectedVersion("")).toBeNull()
    expect(parseSettlementExpectedVersion("3")).toBe(3)
    expect(parseSettlementExpectedVersion(4)).toBe(4)
    expectSettlementError(42216, () => parseSettlementExpectedVersion("abc"))
    expectSettlementError(42216, () => parseSettlementExpectedVersion(0))
  })

  it("blocks unsynced, failed, missing references, currency mismatch and missing orders", () => {
    const snapshot = buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      splits: [
        validSplit({ id: "split_pending", sync_status: "pending" }),
        validSplit({
          id: "split_failed",
          split_key: "order_failed:carton",
          order_id: "order_failed",
          sync_status: "failed",
        }),
        validSplit({
          id: "split_missing_refs",
          split_key: "order_refs:carton",
          order_id: "order_refs",
          channel_order_id: null,
          ofbiz_order_id: null,
        }),
        validSplit({
          id: "split_currency",
          split_key: "order_currency:carton",
          order_id: "order_currency",
          currency_code: "USD",
        }),
        validSplit({
          id: "split_missing_order",
          split_key: "order_missing:carton",
          order_id: "order_missing",
          order: null,
          order_exists: false,
        }),
        validSplit({
          id: "split_outside",
          split_key: "order_outside:carton",
          order_id: "order_outside",
          order: { id: "order_outside", created_at: "2026-03-02T00:00:00.000Z" },
        }),
      ],
    })

    expect(snapshot.included_splits).toHaveLength(0)
    expect(snapshot.counts.blocking_issue_count).toBeGreaterThanOrEqual(5)
    expect(snapshot.excluded.map((issue) => issue.reason_code)).toContain("outside_period")
    const reasonBySource = new Map(snapshot.blocking_issues.map((issue) => [issue.source_id, issue.reason_code]))
    expect(reasonBySource.get("split_pending")).toBe("sync_not_synced")
    expect(reasonBySource.get("split_failed")).toBe("sync_not_synced")
    expect(reasonBySource.get("split_missing_refs")).toBe("missing_erp_reference")
    expect(reasonBySource.get("split_currency")).toBe("currency_mismatch")
    expect(reasonBySource.get("split_missing_order")).toBe("order_missing")
  })
})

describe("M3-S1 confirmation state machine", () => {
  const confirmInput = {
    status: "draft",
    version: 2,
    expectedVersion: 2,
    blockingIssueCount: 0,
    payableMinor: "1000",
    currencyCode: "CNY",
    ...WINDOW,
  }

  it("confirms a valid draft and rejects wrong version, frozen state and blockers", () => {
    expect(assertSettlementConfirmable(confirmInput)).toEqual({ confirmed: true })

    expectSettlementError(40904, () => assertSettlementConfirmable({
      ...confirmInput,
      expectedVersion: 1,
    }))
    expectSettlementError(40904, () => assertSettlementConfirmable({
      ...confirmInput,
      status: "confirmed",
    }))
    expectSettlementError(40904, () => assertSettlementConfirmable({
      ...confirmInput,
      blockingIssueCount: 2,
    }))
  })

  it("blocks overlapping confirmed periods with 40905", () => {
    expectSettlementError(40905, () => assertSettlementConfirmable({
      ...confirmInput,
      existingConfirmedPeriods: [
        {
          id: "stl_existing",
          status: "confirmed",
          period_start: "2026-01-15",
          period_end: "2026-02-15",
        },
      ],
    }))

    expect(assertSettlementConfirmable({
      ...confirmInput,
      existingConfirmedPeriods: [
        {
          id: "stl_adjacent",
          status: "confirmed",
          period_start: "2026-02-01",
          period_end: "2026-03-01",
        },
      ],
    })).toEqual({ confirmed: true })
  })

  it("requires explicit acknowledgement for negative payable", () => {
    const warningSnapshot = buildSettlementSnapshot({
      storeCode: "carton",
      ...WINDOW,
      splits: [validSplit({
        gross_amount: "1.00",
        commission_amount: "0.00",
        payable_amount: "1.00",
      })],
      afterSalesCases: [{
        id: "as_big_refund",
        order_id: "order_1",
        order_created_at: "2026-01-05T00:00:00.000Z",
        status: "refunded",
        requested_amount: "2.00",
        currency_code: "CNY",
        payload: { store_code: "carton" },
      }],
    })
    expect(warningSnapshot.totals.payable_minor).toBe("-100")
    expect(warningSnapshot.warnings.map((item) => item.reason_code)).toContain("negative_payable")

    expectSettlementError(42216, () => assertSettlementConfirmable({
      ...confirmInput,
      payableMinor: warningSnapshot.totals.payable_minor,
    }))
    expect(assertSettlementConfirmable({
      ...confirmInput,
      payableMinor: warningSnapshot.totals.payable_minor,
      acknowledgeNegative: true,
    })).toEqual({ confirmed: true })
  })
})
