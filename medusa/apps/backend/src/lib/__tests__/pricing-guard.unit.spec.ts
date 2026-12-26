import {
  PricingGuardError,
  buildPriceExceptionRequest,
  computeLandedCost,
  evaluatePrice,
  validatePriceException,
} from "../pricing-guard"

const APPROVED_EXCEPTION = {
  productId: "CTN-001",
  channelType: "LIVE",
  floorPrice: 3,
  statusId: "APPROVED",
  validFrom: "2026-01-01T00:00:00.000Z",
  validTo: "2026-12-31T23:59:59.000Z",
}

describe("pricing-guard", () => {
  it("computes landed cost from base price plus cost components", () => {
    expect(
      computeLandedCost({
        basePrice: "3.50",
        logisticsCost: 0.2,
        capitalCost: 0.05,
        laborCost: 0.1,
        otherCost: 0,
      })
    ).toBe(3.85)
  })

  it("rejects negative or non-numeric cost components", () => {
    expect(() => computeLandedCost({ basePrice: 3, logisticsCost: -1 })).toThrow(PricingGuardError)
    expect(() => computeLandedCost({ basePrice: "abc" })).toThrow(/不是合法数字/)
  })

  it("passes when unit price is above landed cost", () => {
    expect(evaluatePrice({ productId: "CTN-001", unitPrice: 4.2, landedCost: 3.85 }).decision).toBe("PASS")
  })

  it("blocks price at or below landed cost without an exception", () => {
    const result = evaluatePrice({ productId: "CTN-001", unitPrice: 3.85, landedCost: 3.85 })
    expect(result.decision).toBe("BLOCKED")
    expect(result.reason).toBe("below_landed_cost")
  })

  it("allows a valid approved exception and rejects stale or mismatched ones", () => {
    const now = new Date("2026-06-01T00:00:00.000Z")
    expect(
      evaluatePrice({
        productId: "CTN-001",
        unitPrice: 3.2,
        landedCost: 3.85,
        channelType: "LIVE",
        exception: APPROVED_EXCEPTION,
        now,
      }).decision
    ).toBe("ALLOWED_BY_EXCEPTION")

    expect(
      evaluatePrice({
        productId: "CTN-001",
        unitPrice: 3.2,
        landedCost: 3.85,
        channelType: "LIVE",
        exception: { ...APPROVED_EXCEPTION, statusId: "REQUESTED" },
        now,
      }).decision
    ).toBe("BLOCKED")

    expect(
      validatePriceException(
        { ...APPROVED_EXCEPTION, validTo: "2026-05-01T00:00:00.000Z" },
        { productId: "CTN-001", channelType: "LIVE", unitPrice: 3.2, now }
      )
    ).toMatch(/已过期/)

    expect(
      validatePriceException(APPROVED_EXCEPTION, {
        productId: "CTN-002",
        channelType: "LIVE",
        unitPrice: 3.2,
        now,
      })
    ).toMatch(/商品不一致/)
  })

  it("builds a validated exception request and rejects invalid windows", () => {
    const request = buildPriceExceptionRequest({
      productId: "CTN-001",
      floorPrice: "3.20",
      reasonTypeId: "promotion",
      validFrom: "2026-06-01T00:00:00.000Z",
      validTo: "2027-07-01T00:00:00.000Z",
      landedCost: 3.85,
      note: " 618 大促 ",
    })
    expect(request.reasonTypeId).toBe("PROMOTION")
    expect(request.floorPrice).toBe(3.2)
    expect(request.note).toBe("618 大促")

    expect(() =>
      buildPriceExceptionRequest({
        productId: "CTN-001",
        floorPrice: 4,
        reasonTypeId: "PROMOTION",
        validTo: "2026-07-01T00:00:00.000Z",
        landedCost: 3.85,
      })
    ).toThrow(/高于进货价/)
    expect(() =>
      buildPriceExceptionRequest({
        productId: "CTN-001",
        floorPrice: 3,
        reasonTypeId: "PROMOTION",
        validTo: "2020-01-01T00:00:00.000Z",
        validFrom: "2026-01-01T00:00:00.000Z",
        landedCost: 3.85,
      })
    ).toThrow(/晚于/)
  })
})
