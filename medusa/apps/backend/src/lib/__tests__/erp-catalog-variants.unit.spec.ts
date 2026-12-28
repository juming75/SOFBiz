import {
  listErpVariantTargets,
  resolveErpProductIdForVariant,
  toMinorUnit,
} from "../erp-catalog-variants"

describe("erp catalog variant mapping", () => {
  it("prefers variant metadata over sku and product metadata", () => {
    const product = { metadata: { ofbiz_product_id: "CTN-001" } }
    const variant = {
      sku: "CBL-001",
      metadata: { ofbiz_product_id: "SEN-001" },
    }
    expect(resolveErpProductIdForVariant(product, variant)).toBe("SEN-001")
  })

  it("accepts canonical OFBiz sku and normalizes lowercase", () => {
    expect(
      resolveErpProductIdForVariant({ metadata: {} }, { sku: "ctn-008" })
    ).toBe("CTN-008")
  })

  it("falls back to product-level metadata for legacy products", () => {
    expect(
      resolveErpProductIdForVariant(
        { metadata: { ofbiz_product_id: "STL-002" } },
        { sku: "MEDUSA-VARIANT-SKU" }
      )
    ).toBe("STL-002")
  })

  it("lists all mapped variants and skips unmapped variants", () => {
    const targets = listErpVariantTargets({
      metadata: { ofbiz_product_id: "CTN-001" },
      variants: [
        { id: "v_1", sku: "CTN-001" },
        { id: "v_2", metadata: { ofbiz_product_id: "CTN-002" } },
        { id: "v_3", sku: "LOCAL-SKU" },
      ],
    })
    expect(targets).toEqual([
      { variantId: "v_1", ofbizProductId: "CTN-001" },
      { variantId: "v_2", ofbizProductId: "CTN-002" },
      { variantId: "v_3", ofbizProductId: "CTN-001" },
    ])
  })

  it("converts decimal yuan to integer cents", () => {
    expect(toMinorUnit("12.345")).toBe(1235)
    expect(toMinorUnit(8)).toBe(800)
    expect(toMinorUnit("bad")).toBeNull()
  })
})
