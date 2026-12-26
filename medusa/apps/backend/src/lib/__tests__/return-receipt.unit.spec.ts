import {
  ReturnReceiptError,
  assertReceivableCaseType,
  buildReturnReceiptRequest,
  deriveReturnReceiptRequestId,
} from "../return-receipt"

describe("return-receipt", () => {
  const caseId = "case_01HZX"

  it("builds a deterministic request id for the same case and lines", () => {
    const items = [{ returnItemSeqId: "00001", quantity: 2 }]
    const first = deriveReturnReceiptRequestId(caseId, items)
    const second = deriveReturnReceiptRequestId(caseId, [{ returnItemSeqId: "00001", quantity: 2 }])
    expect(first).toBe(second)
    expect(first.startsWith(`RTN-${caseId}-`)).toBe(true)
    expect(first.length).toBeLessThanOrEqual(64)
  })

  it("changes the request id when quantity or lines change", () => {
    const base = deriveReturnReceiptRequestId(caseId, [{ returnItemSeqId: "00001", quantity: 2 }])
    expect(deriveReturnReceiptRequestId(caseId, [{ returnItemSeqId: "00001", quantity: 3 }])).not.toBe(base)
    expect(
      deriveReturnReceiptRequestId(caseId, [
        { returnItemSeqId: "00001", quantity: 2 },
        { returnItemSeqId: "00002", quantity: 1 },
      ])
    ).not.toBe(base)
  })

  it("accepts explicit requestId and explicit facility overrides", () => {
    const request = buildReturnReceiptRequest({
      caseId,
      items: [{ productId: "CTN-001", quantity: "4" }],
      requestId: "manual-1",
      fromFacilityId: "CARPAI_FAC_CTN_GW",
      toFacilityId: "CARPAI_FAC_CTN_AS",
      note: " 质检通过 ",
    })
    expect(request.requestId).toBe("manual-1")
    expect(request.items).toEqual([{ productId: "CTN-001", quantity: 4 }])
    expect(request.fromFacilityId).toBe("CARPAI_FAC_CTN_GW")
    expect(request.toFacilityId).toBe("CARPAI_FAC_CTN_AS")
    expect(request.note).toBe("质检通过")
  })

  it("rejects missing items, non-positive or fractional quantities and missing line keys", () => {
    expect(() => buildReturnReceiptRequest({ caseId, items: [] })).toThrow(ReturnReceiptError)
    expect(() =>
      buildReturnReceiptRequest({ caseId, items: [{ returnItemSeqId: "00001", quantity: 0 }] })
    ).toThrow(/正整数/)
    expect(() =>
      buildReturnReceiptRequest({ caseId, items: [{ returnItemSeqId: "00001", quantity: 1.5 }] })
    ).toThrow(/正整数/)
    expect(() => buildReturnReceiptRequest({ caseId, items: [{ quantity: 1 }] })).toThrow(/returnItemSeqId/)
    expect(() => buildReturnReceiptRequest({ caseId: " ", items: [{ productId: "CTN-001", quantity: 1 }] })).toThrow(
      /售后单 ID/
    )
  })

  it("allows only return and exchange cases to be received", () => {
    expect(() => assertReceivableCaseType("return")).not.toThrow()
    expect(() => assertReceivableCaseType("exchange")).not.toThrow()
    expect(() => assertReceivableCaseType("refund")).toThrow(ReturnReceiptError)
    expect(() => assertReceivableCaseType("quality_dispute")).toThrow(ReturnReceiptError)
    expect(() => assertReceivableCaseType(null)).toThrow(/不支持实物收货/)
  })
})
