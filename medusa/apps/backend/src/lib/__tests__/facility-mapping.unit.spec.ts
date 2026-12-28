import {
  matchesFacilityProductPrefix,
  resolveAllocationFacilitiesFromMappings,
  selectFacilityMapping,
  type FacilityMappingSnapshot,
} from "../facility-mapping"
import { InventoryAllocationError } from "../inventory-allocation"

const AS_OF = "2026-12-28T12:00:00.000Z"

function mapping(
  partial: Partial<FacilityMappingSnapshot> & Pick<FacilityMappingSnapshot, "facilityId">
): FacilityMappingSnapshot {
  return {
    mappingId: partial.facilityId,
    facilityRole: "GW",
    statusId: "ACTIVE",
    priority: 0,
    ...partial,
  }
}

describe("selectFacilityMapping", () => {
  it("prefers exact product (1000) over prefix (500) and narrower scopes", () => {
    const selected = selectFacilityMapping(
      [
        mapping({
          mappingId: "gw-prefix",
          facilityId: "CARPAI_FAC_CTN_GW_PREFIX",
          facilityRole: "GW",
          productPrefix: "CTN",
        }),
        mapping({
          mappingId: "gw-exact",
          facilityId: "CARPAI_FAC_CTN_GW_EXACT",
          facilityRole: "GW",
          productId: "CTN-001",
        }),
      ],
      { facilityRole: "GW", productId: "CTN-001", storeCode: "carton", asOf: AS_OF }
    )
    expect(selected?.facilityId).toBe("CARPAI_FAC_CTN_GW_EXACT")
  })

  it("orders specificity as prefix(500) > category(100) > store(50) > party(20)", () => {
    const prefixWins = selectFacilityMapping(
      [
        mapping({ mappingId: "cat", facilityId: "GW_CAT", categoryId: "CAT_CTN" }),
        mapping({ mappingId: "prefix", facilityId: "GW_PREFIX", productPrefix: "CTN" }),
      ],
      { facilityRole: "GW", productId: "CTN-001", categoryId: "CAT_CTN", asOf: AS_OF }
    )
    expect(prefixWins?.facilityId).toBe("GW_PREFIX")

    const categoryWins = selectFacilityMapping(
      [
        mapping({ mappingId: "store", facilityId: "GW_STORE", storeCode: "carton" }),
        mapping({ mappingId: "cat", facilityId: "GW_CAT", categoryId: "CAT_CTN" }),
      ],
      { facilityRole: "GW", categoryId: "CAT_CTN", storeCode: "carton", asOf: AS_OF }
    )
    expect(categoryWins?.facilityId).toBe("GW_CAT")

    const storeWins = selectFacilityMapping(
      [
        mapping({ mappingId: "party", facilityId: "GW_PARTY", partyId: "PARTY_CARPAI" }),
        mapping({ mappingId: "store", facilityId: "GW_STORE", storeCode: "carton" }),
      ],
      { facilityRole: "GW", storeCode: "carton", partyId: "PARTY_CARPAI", asOf: AS_OF }
    )
    expect(storeWins?.facilityId).toBe("GW_STORE")
  })

  it("uses priority to break ties at the same match score", () => {
    const selected = selectFacilityMapping(
      [
        mapping({ mappingId: "low", facilityId: "GW_LOW", storeCode: "carton", priority: 10 }),
        mapping({ mappingId: "high", facilityId: "GW_HIGH", storeCode: "carton", priority: 200 }),
      ],
      { facilityRole: "GW", storeCode: "carton", asOf: AS_OF }
    )
    expect(selected?.facilityId).toBe("GW_HIGH")
  })

  it("keeps the first mapping when scores are fully tied", () => {
    const selected = selectFacilityMapping(
      [
        mapping({ mappingId: "first", facilityId: "GW_FIRST", storeCode: "carton", priority: 100 }),
        mapping({ mappingId: "second", facilityId: "GW_SECOND", storeCode: "carton", priority: 100 }),
      ],
      { facilityRole: "GW", storeCode: "carton", asOf: AS_OF }
    )
    expect(selected?.facilityId).toBe("GW_FIRST")
  })

  it("filters DISABLED mappings", () => {
    const selected = selectFacilityMapping(
      [
        mapping({
          mappingId: "disabled-exact",
          facilityId: "GW_DISABLED",
          productId: "CTN-001",
          statusId: "DISABLED",
        }),
        mapping({ mappingId: "active-store", facilityId: "GW_ACTIVE", storeCode: "carton" }),
      ],
      { facilityRole: "GW", productId: "CTN-001", storeCode: "carton", asOf: AS_OF }
    )
    expect(selected?.facilityId).toBe("GW_ACTIVE")
  })

  it("filters mappings outside their validity window", () => {
    const selected = selectFacilityMapping(
      [
        mapping({
          mappingId: "future",
          facilityId: "GW_FUTURE",
          productId: "CTN-001",
          validFrom: "2026-12-29T00:00:00.000Z",
        }),
        mapping({
          mappingId: "expired",
          facilityId: "GW_EXPIRED",
          productId: "CTN-001",
          validTo: "2026-12-27T00:00:00.000Z",
        }),
        mapping({
          mappingId: "valid",
          facilityId: "GW_VALID",
          productId: "CTN-001",
          validFrom: "2026-12-01T00:00:00.000Z",
          validTo: "2026-12-31T23:59:59.000Z",
        }),
      ],
      { facilityRole: "GW", productId: "CTN-001", asOf: AS_OF }
    )
    expect(selected?.facilityId).toBe("GW_VALID")
  })

  it("matches product prefix only on equality or prefix-dash boundary", () => {
    expect(matchesFacilityProductPrefix("CTN", "CTN")).toBe(true)
    expect(matchesFacilityProductPrefix("CTN-001", "CTN")).toBe(true)
    expect(matchesFacilityProductPrefix("CTNX-1", "CTN")).toBe(false)
    expect(matchesFacilityProductPrefix(null, "CTN")).toBe(false)
    expect(matchesFacilityProductPrefix("CTN-001", null)).toBe(false)

    const prefixMapping = mapping({
      mappingId: "prefix",
      facilityId: "GW_PREFIX",
      productPrefix: "CTN",
    })
    expect(
      selectFacilityMapping([prefixMapping], {
        facilityRole: "GW",
        productId: "CTN-001",
        asOf: AS_OF,
      })?.facilityId
    ).toBe("GW_PREFIX")
    expect(
      selectFacilityMapping([prefixMapping], {
        facilityRole: "GW",
        productId: "CTNX-1",
        asOf: AS_OF,
      })
    ).toBeNull()
    expect(
      selectFacilityMapping([prefixMapping], { facilityRole: "GW", asOf: AS_OF })
    ).toBeNull()
  })

  it("requires the requested facility role to match", () => {
    const selected = selectFacilityMapping(
      [mapping({ mappingId: "fg", facilityId: "FG_1", facilityRole: "FG", storeCode: "carton" })],
      { facilityRole: "GW", storeCode: "carton", asOf: AS_OF }
    )
    expect(selected).toBeNull()
  })
})

describe("resolveAllocationFacilitiesFromMappings", () => {
  it("falls back to legacy ALLOCATION_FACILITIES and marks STATIC_FALLBACK", () => {
    const result = resolveAllocationFacilitiesFromMappings("carton", [])
    expect(result).toEqual({
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_CTN_GW",
      source: "STATIC_FALLBACK",
    })
  })

  it("uses GW/FG role mappings and marks MAPPING", () => {
    const result = resolveAllocationFacilitiesFromMappings(
      "carton",
      [
        mapping({ mappingId: "fg", facilityId: "CARPAI_FAC_CTN_FG", facilityRole: "FG", storeCode: "carton" }),
        mapping({ mappingId: "gw", facilityId: "CARPAI_FAC_CTN_GW", facilityRole: "GW", storeCode: "carton" }),
      ],
      { asOf: AS_OF }
    )
    expect(result).toEqual({
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_CTN_GW",
      source: "MAPPING",
    })
  })

  it("explicit fromFacilityId overrides the FG mapping and marks EXPLICIT", () => {
    const result = resolveAllocationFacilitiesFromMappings(
      "carton",
      [
        mapping({ mappingId: "fg", facilityId: "FG_FROM_MAPPING", facilityRole: "FG", storeCode: "carton" }),
        mapping({ mappingId: "gw", facilityId: "GW_TARGET", facilityRole: "GW", storeCode: "carton" }),
      ],
      { fromFacilityId: "FG_EXPLICIT", asOf: AS_OF }
    )
    expect(result).toEqual({
      fromFacilityId: "FG_EXPLICIT",
      toFacilityId: "GW_TARGET",
      source: "EXPLICIT",
    })
  })

  it("rejects identical source and target facilities", () => {
    expect(() =>
      resolveAllocationFacilitiesFromMappings(
        "carton",
        [mapping({ mappingId: "gw", facilityId: "SAME_FAC", facilityRole: "GW", storeCode: "carton" })],
        { fromFacilityId: "SAME_FAC", asOf: AS_OF }
      )
    ).toThrow(InventoryAllocationError)
    expect(() =>
      resolveAllocationFacilitiesFromMappings(
        "carton",
        [mapping({ mappingId: "gw", facilityId: "SAME_FAC", facilityRole: "GW", storeCode: "carton" })],
        { fromFacilityId: "SAME_FAC", asOf: AS_OF }
      )
    ).toThrow(/不能相同/)
  })

  it("throws unknown_store when neither mappings nor static table know the store", () => {
    expect(() => resolveAllocationFacilitiesFromMappings("not-a-store", [])).toThrow(/未知店铺/)
  })

  it("requires explicit FG for the legacy default store during static fallback", () => {
    expect(() => resolveAllocationFacilitiesFromMappings("default", [])).toThrow(/成品仓/)
    const result = resolveAllocationFacilitiesFromMappings("default", [], {
      fromFacilityId: "CARPAI_FAC_CTN_FG",
    })
    expect(result).toEqual({
      fromFacilityId: "CARPAI_FAC_CTN_FG",
      toFacilityId: "CARPAI_FAC_GOODS",
      source: "STATIC_FALLBACK",
    })
  })

  it("falls back to static facilities when the GW mapping is disabled or expired", () => {
    const result = resolveAllocationFacilitiesFromMappings("carton", [
      mapping({
        mappingId: "gw-disabled",
        facilityId: "GW_OLD",
        facilityRole: "GW",
        storeCode: "carton",
        statusId: "DISABLED",
      }),
      mapping({
        mappingId: "gw-expired",
        facilityId: "GW_EXPIRED",
        facilityRole: "GW",
        storeCode: "carton",
        validTo: "2026-12-01T00:00:00.000Z",
      }),
    ])
    expect(result.source).toBe("STATIC_FALLBACK")
    expect(result.toFacilityId).toBe("CARPAI_FAC_CTN_GW")
  })

  it("scopes mappings by product and store when resolving GW/FG", () => {
    const result = resolveAllocationFacilitiesFromMappings(
      "carton",
      [
        mapping({
          mappingId: "gw-other-store",
          facilityId: "GW_CABLE",
          facilityRole: "GW",
          storeCode: "cable",
        }),
        mapping({
          mappingId: "gw-product",
          facilityId: "GW_CTN_PRODUCT",
          facilityRole: "GW",
          storeCode: "carton",
          productId: "CTN-001",
        }),
        mapping({
          mappingId: "fg-store",
          facilityId: "FG_CTN",
          facilityRole: "FG",
          storeCode: "carton",
        }),
      ],
      { productId: "CTN-001", asOf: AS_OF }
    )
    expect(result).toEqual({
      fromFacilityId: "FG_CTN",
      toFacilityId: "GW_CTN_PRODUCT",
      source: "MAPPING",
    })
  })
})
