import {
  buildAllocationPlan,
  InventoryAllocationError,
  isSellableFacility,
  resolveAllocationFacilities,
  resolveGoodsFacilityId,
} from "../inventory-allocation"

describe("inventory-allocation", () => {
  it("maps stores to finished-goods and goods mirror facilities", () => {
    expect(resolveAllocationFacilities("carton")).toEqual({
      storeCode: "carton",
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_CTN_GW",
    })
    expect(resolveAllocationFacilities("steel")).toEqual({
      storeCode: "steel",
      fromFacilityId: "CARPAI_FAC_STL_01",
      toFacilityId: "CARPAI_FAC_STL_GW",
    })
    expect(resolveGoodsFacilityId(null)).toBe("CARPAI_FAC_GOODS")
  })

  it("requires explicit source facility for the legacy default store", () => {
    expect(() => resolveAllocationFacilities("default")).toThrow(InventoryAllocationError)
    expect(
      resolveAllocationFacilities("default", { fromFacilityId: "CARPAI_FAC_CTN_FG" })
    ).toEqual({
      storeCode: "default",
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_GOODS",
    })
  })

  it("builds a valid allocation plan", () => {
    const plan = buildAllocationPlan({
      productId: "CTN-001",
      storeCode: "carton",
      quantity: 10,
      requestId: "req-1",
      note: "补货",
    })
    expect(plan).toEqual({
      productId: "CTN-001",
      storeCode: "carton",
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_CTN_GW",
      quantity: 10,
      requestId: "req-1",
      note: "补货",
    })
  })

  it("rejects invalid quantity, missing product, missing request id and same facility", () => {
    expect(() => buildAllocationPlan({ productId: "CTN-001", quantity: 0, requestId: "r" })).toThrow(
      /quantity/
    )
    expect(() => buildAllocationPlan({ productId: "CTN-001", quantity: 1.5, requestId: "r" })).toThrow(
      /quantity/
    )
    expect(() => buildAllocationPlan({ productId: "", quantity: 1, requestId: "r" })).toThrow(
      /productId/
    )
    expect(() => buildAllocationPlan({ productId: "CTN-001", quantity: 1, requestId: "" })).toThrow(
      /requestId/
    )
    expect(() =>
      buildAllocationPlan({
        productId: "CTN-001",
        storeCode: "carton",
        quantity: 1,
        requestId: "r",
        toFacilityId: "CARPAI_FAC_CTN_FG",
      })
    ).toThrow(/不能相同/)
  })

  it("excludes raw-material, WIP and after-sales facilities from sellable ATP", () => {
    expect(isSellableFacility("CARPAI_FAC_CTN_FG")).toBe(true)
    expect(isSellableFacility("CARPAI_FAC_CTN_GW")).toBe(true)
    expect(isSellableFacility("CARPAI_FAC_STL_01")).toBe(true)
    expect(isSellableFacility("CARPAI_FAC_GOODS")).toBe(true)
    for (const excluded of [
      "CARPAI_FAC_CTN_RM",
      "CARPAI_FAC_CTN_WIP",
      "CARPAI_FAC_CTN_AS",
      "CARPAI_FAC_STL_02",
    ]) {
      expect(isSellableFacility(excluded)).toBe(false)
    }
  })
})
