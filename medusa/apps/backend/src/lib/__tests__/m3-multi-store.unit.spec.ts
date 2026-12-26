import {
  allocateMinor,
  amountToMinor,
  buildOrderStoreSplitDrafts,
  resolveAfterSalesStoreCode,
  resolveItemStoreCode,
  toM3ChannelOrderId,
} from "../m3-multi-store"

describe("M3-A multi-store allocation", () => {
  it("converts decimal money to minor units without float drift", () => {
    expect(amountToMinor("12.34", "CNY")).toBe(1234n)
    expect(amountToMinor(0.1 + 0.2, "CNY")).toBe(30n)
    expect(amountToMinor("1235", "JPY")).toBe(1235n)
    expect(amountToMinor("12.345", "CNY")).toBe(1235n)
  })

  it("allocates total exactly by weights using largest remainder", () => {
    expect(allocateMinor(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n])
    expect(allocateMinor(100n, [0n, 0n, 0n])).toEqual([34n, 33n, 33n])
    expect(allocateMinor(7n, [1n, 2n, 4n])).toEqual([1n, 2n, 4n])
    const parts = allocateMinor(999n, [10n, 20n, 30n, 40n])
    expect(parts.reduce((sum, value) => sum + value, 0n)).toBe(999n)
  })

  it("resolves store from line, variant and product metadata in priority order", () => {
    expect(resolveItemStoreCode({ id: "l1", metadata: { store_code: "steel" } }).code).toBe("steel")
    expect(resolveItemStoreCode(
      { id: "l1", variant_id: "v1", metadata: { store_code: "carton" } },
      { storeCodeByVariant: new Map([["v1", "cable"]]) }
    ).code).toBe("carton")
    expect(resolveItemStoreCode(
      { id: "l1", variant_id: "v1", product_id: "p1" },
      {
        storeCodeByVariant: new Map([["v1", "sensor"]]),
        storeCodeByProduct: new Map([["p1", "steel"]]),
      }
    ).code).toBe("sensor")
    expect(resolveItemStoreCode({ id: "l1" }).code).toBe("default")
  })

  it("builds exactly four idempotent store drafts and preserves zero-difference totals", () => {
    const order = {
      id: "order_m3_test_0001",
      currency_code: "CNY",
      subtotal: 400,
      discount_total: 10,
      shipping_total: 20,
      tax_total: 30,
      total: 440,
      items: [
        { id: "li_carton", quantity: 1, unit_price: 100, metadata: { store_code: "carton" } },
        { id: "li_cable", quantity: 1, unit_price: 100, metadata: { store_code: "cable" } },
        { id: "li_sensor", quantity: 1, unit_price: 100, metadata: { store_code: "sensor" } },
        { id: "li_steel", quantity: 1, unit_price: 100, metadata: { store_code: "steel" } },
      ],
    }

    const drafts = buildOrderStoreSplitDrafts(order)
    expect(drafts).toHaveLength(4)
    expect(drafts.map((draft) => draft.store_code).sort()).toEqual(["cable", "carton", "sensor", "steel"])
    expect(drafts.flatMap((draft) => draft.item_ids).sort()).toEqual([
      "li_cable",
      "li_carton",
      "li_sensor",
      "li_steel",
    ])
    const payableTotal = drafts.reduce((sum, draft) => sum + amountToMinor(draft.payable_amount, "CNY"), 0n)
    expect(payableTotal).toBe(44000n)
    expect(new Set(drafts.map((draft) => draft.split_key)).size).toBe(4)
  })

  it("keeps single-store M4 channel key and creates distinct short multi-store keys", () => {
    expect(toM3ChannelOrderId("order_01JVERY_LONG_MEDUSA_ORDER_ID_1234567890", "default", 1).length).toBeLessThanOrEqual(20)
    const first = toM3ChannelOrderId("order_01JVERY_LONG_MEDUSA_ORDER_ID_1234567890", "carton", 4)
    const second = toM3ChannelOrderId("order_01JVERY_LONG_MEDUSA_ORDER_ID_1234567890", "steel", 4)
    expect(first).toMatch(/^S[0-9a-f]{19}$/)
    expect(second).toMatch(/^S[0-9a-f]{19}$/)
    expect(first).not.toBe(second)
  })

  it("rejects unknown store and unbalanced allocation", () => {
    expect(() => buildOrderStoreSplitDrafts({
      id: "o_bad_store",
      total: 1,
      items: [{ id: "l1", unit_price: 1, metadata: { store_code: "unknown" } }],
    })).toThrow(/未知店铺/)

    expect(() => buildOrderStoreSplitDrafts({
      id: "o_empty",
      total: 0,
      items: [],
    })).toThrow(/没有商品行/)
  })

  it("routes after-sales only within one store and requires explicit store for multi-store header-only dispute", () => {
    const lineStoreMap = new Map([
      ["li1", "carton"],
      ["li2", "carton"],
      ["li3", "steel"],
    ])
    expect(resolveAfterSalesStoreCode({
      itemOrderLineIds: ["li1", "li2"],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
    }).storeCode).toBe("carton")

    expect(() => resolveAfterSalesStoreCode({
      itemOrderLineIds: ["li1", "li3"],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
    })).toThrow(/同一店铺/)

    expect(() => resolveAfterSalesStoreCode({
      itemOrderLineIds: [],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
    })).toThrow(/显式提供 store_code/)

    expect(resolveAfterSalesStoreCode({
      itemOrderLineIds: [],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
      explicitStoreCode: "steel",
    }).storeCode).toBe("steel")

    expect(() => resolveAfterSalesStoreCode({
      itemOrderLineIds: ["li1"],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
      explicitStoreCode: "steel",
    })).toThrow(/显式 store_code 与售后商品行所属店铺不一致/)

    expect(() => resolveAfterSalesStoreCode({
      itemOrderLineIds: ["li_missing"],
      lineStoreMap,
      splitStoreCodes: ["carton", "steel"],
      explicitStoreCode: "steel",
    })).toThrow(/缺少店铺归属/)
  })
})
