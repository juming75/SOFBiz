import { mapOfbizCostSnapshot } from "../erp-cost-sync"

describe("erp cost sync mapper", () => {
  it("maps OFBiz decimal/string snapshot into admin-only module input", () => {
    const input = mapOfbizCostSnapshot(
      {
        snapshotId: "CS_1",
        productId: "CTN-001",
        facilityId: "CARPAI_FAC_CTN_GW",
        costDomain: "PURCHASE",
        sourceType: "PURCHASE_RECEIPT",
        sourceId: "SR_1",
        unitCost: "3.50",
        weightedAvgUnitCost: 3.625,
        cumulativeQuantity: "8",
        cumulativeCost: "29.00",
        currencyUomId: "CNY",
        detail: '{"receiptId":"SR_1"}',
        createdDate: "2026-12-28 14:30:00.0",
      },
      { medusaProductId: "prod_1", variantId: "var_1" }
    )
    expect(input).toMatchObject({
      ofbiz_snapshot_id: "CS_1",
      product_id: "prod_1",
      variant_id: "var_1",
      ofbiz_product_id: "CTN-001",
      unit_cost: 3.5,
      weighted_avg_unit_cost: 3.625,
      landed_cost: 3.625,
      cumulative_quantity: 8,
      detail: { receiptId: "SR_1" },
    })
  })

  it("rejects snapshots without OFBiz product id", () => {
    expect(mapOfbizCostSnapshot({ snapshotId: "CS_X" }, { medusaProductId: "prod_1" })).toBeNull()
  })

  it("keeps malformed detail as raw payload instead of throwing", () => {
    const input = mapOfbizCostSnapshot(
      { productId: "SEN-001", detail: "not-json" },
      { medusaProductId: "prod_2" }
    )
    expect(input?.detail).toEqual({ raw: "not-json" })
  })
})
