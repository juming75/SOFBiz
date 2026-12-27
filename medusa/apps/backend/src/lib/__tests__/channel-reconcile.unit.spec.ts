import { reconcileSummary, type ReconcileInput } from "../channel-hub/reconcile"
import {
  computeChannelSellable,
  isQuantityRollback,
  nextPushVersion,
  toStockSyncStateView,
} from "../channel-hub/stock-sync"
import { ChannelHubRuleError, resolveSellableQty } from "../channel-hub/rules"
import type {
  ChannelStockSyncStateRecord,
  ChannelWebhookInboxRecord,
} from "../channel-hub/types"
import type {
  ErpChannelAllocationDocument,
  ErpChannelInventoryResponse,
  ErpChannelReconcileDeduction,
  ErpChannelReconcileEntry,
  ErpChannelReconcileInventory,
} from "../../modules/ofbiz-adapter/types"

function allocation(
  overrides: Partial<ErpChannelAllocationDocument> = {}
): ErpChannelAllocationDocument {
  return {
    allocationId: "A1",
    requestId: "req-1",
    channelCode: "PARK",
    productId: "CBL-001",
    facilityId: "CARPAI_FAC_CBL_FG",
    quantity: 10,
    consumedQuantity: 2,
    releasedQuantity: 3,
    remainingQuantity: 5,
    statusId: "ACTIVE",
    idempotentReplay: false,
    createdDate: "2026-12-27T00:00:00Z",
    ...overrides,
  }
}

function entries(): ErpChannelReconcileEntry[] {
  return [
    {
      entryId: "e1",
      allocationId: "A1",
      channelCode: "PARK",
      productId: "CBL-001",
      facilityId: "CARPAI_FAC_CBL_FG",
      entryType: "ALLOCATE",
      quantity: 10,
      idempotencyKey: "allocate:req-1",
      createdDate: "2026-12-27T00:00:00Z",
    },
    {
      entryId: "e2",
      allocationId: "A1",
      channelCode: "PARK",
      productId: "CBL-001",
      facilityId: "CARPAI_FAC_CBL_FG",
      entryType: "CONSUME",
      quantity: 2,
      orderId: "O1",
      orderItemSeqId: "00001",
      idempotencyKey: "O1:00001:A1",
      createdDate: "2026-12-27T00:01:00Z",
    },
    {
      entryId: "e3",
      allocationId: "A1",
      channelCode: "PARK",
      productId: "CBL-001",
      facilityId: "CARPAI_FAC_CBL_FG",
      entryType: "RELEASE",
      quantity: 3,
      requestId: "rel-1",
      idempotencyKey: "release:A1:rel-1",
      createdDate: "2026-12-27T00:02:00Z",
    },
  ]
}

function deductions(): ErpChannelReconcileDeduction[] {
  return [
    {
      orderId: "O1",
      orderItemSeqId: "00001",
      productId: "CBL-001",
      facilityId: "CARPAI_FAC_CBL_FG",
      requestedQuantity: 2,
      deductedQuantity: 2,
      shortQuantity: 0,
    },
  ]
}

function inventory(
  overrides: Partial<ErpChannelReconcileInventory> = {}
): ErpChannelReconcileInventory {
  return {
    productId: "CBL-001",
    facilityId: "CARPAI_FAC_CBL_FG",
    onHand: 100,
    atp: 100,
    allocatedRemaining: 5,
    otherAllocated: 0,
    freeToAllocate: 95,
    ...overrides,
  }
}

function webhook(
  overrides: Partial<ChannelWebhookInboxRecord> = {}
): ChannelWebhookInboxRecord {
  return {
    id: "w1",
    channel_code: "PARK",
    event_id: "evt-1",
    event_type: "order.created",
    payload_hash: "hash-1",
    signature_valid: true,
    status: "PROCESSED",
    attempts: 1,
    error: null,
    received_at: "2026-12-27T00:00:00Z",
    processed_at: "2026-12-27T00:00:01Z",
    created_at: "2026-12-27T00:00:00Z",
    updated_at: "2026-12-27T00:00:01Z",
    ...overrides,
  }
}

function stockState(
  overrides: Partial<ChannelStockSyncStateRecord> = {}
): ChannelStockSyncStateRecord {
  return {
    id: "s1",
    channel_account_id: "ch-1",
    variant_id: "var-1",
    last_pushed_qty: 5,
    last_pushed_version: 2,
    platform_reported_qty: null,
    status: "SYNCED",
    last_error: null,
    last_pushed_at: "2026-12-27T00:00:00Z",
    last_reported_at: null,
    ...overrides,
  }
}

function balancedInput(overrides: Partial<ReconcileInput> = {}): ReconcileInput {
  return {
    channelCode: "PARK",
    allocations: [allocation()],
    entries: entries(),
    deductions: deductions(),
    inventory: [inventory()],
    webhooks: [webhook()],
    stockStates: [stockState()],
    platformOrders: null,
    now: new Date("2026-12-27T00:00:00Z"),
    ...overrides,
  }
}

describe("channel-hub reconcile rules (Task 6)", () => {
  it("balanced dataset has zero diffs and marks platform orders blocked", () => {
    const result = reconcileSummary(balancedInput())
    expect(result.balanced).toBe(true)
    expect(result.diffs).toEqual([])
    expect(result.platformBlocked).toBe(true)
    expect(result.blocked[0]?.source).toBe("platform_orders")
    expect(result.summary.diffCount).toBe(0)
    expect(result.summary.allocationCount).toBe(1)
    expect(result.summary.entryCount).toBe(3)
    expect(result.summary.deductionCount).toBe(1)
  })

  it("classifies ALLOCATION_LEDGER_MISMATCH", () => {
    const result = reconcileSummary(
      balancedInput({ allocations: [allocation({ consumedQuantity: 3, remainingQuantity: 4 })] })
    )
    expect(result.balanced).toBe(false)
    expect(result.diffs.map((item) => item.diffType)).toContain("ALLOCATION_LEDGER_MISMATCH")
    const diff = result.diffs.find((item) => item.diffType === "ALLOCATION_LEDGER_MISMATCH")
    expect(diff?.expected).toEqual({ allocated: 10, consumed: 2, released: 3, remaining: 5 })
    expect(diff?.actual).toEqual({
      quantity: 10,
      consumedQuantity: 3,
      releasedQuantity: 3,
      remainingQuantity: 4,
    })
  })

  it("classifies DEDUCTION_MISMATCH", () => {
    const result = reconcileSummary(
      balancedInput({
        deductions: [
          {
            orderId: "O1",
            orderItemSeqId: "00001",
            productId: "CBL-001",
            deductedQuantity: 4,
          },
        ],
      })
    )
    const diff = result.diffs.find((item) => item.diffType === "DEDUCTION_MISMATCH")
    expect(diff).toBeDefined()
    expect(diff?.orderId).toBe("O1")
    expect(diff?.expected).toBe(4)
    expect(diff?.actual).toBe(2)
  })

  it("classifies DUPLICATE_WEBHOOK by duplicate payload hash or repeated attempts", () => {
    const byHash = reconcileSummary(
      balancedInput({
        webhooks: [
          webhook({ id: "w1", event_id: "evt-1", payload_hash: "same" }),
          webhook({ id: "w2", event_id: "evt-2", payload_hash: "same" }),
        ],
      })
    )
    expect(byHash.diffs.filter((item) => item.diffType === "DUPLICATE_WEBHOOK")).toHaveLength(1)

    const byAttempts = reconcileSummary(
      balancedInput({ webhooks: [webhook({ attempts: 3 })] })
    )
    const diff = byAttempts.diffs.find((item) => item.diffType === "DUPLICATE_WEBHOOK")
    expect(diff?.expected).toBe(1)
    expect(diff?.actual).toBe(3)
  })

  it("classifies STOCK_PUSH_LAG for FAILED state and reported mismatch", () => {
    const failed = reconcileSummary(
      balancedInput({ stockStates: [stockState({ status: "FAILED", last_error: "boom" })] })
    )
    expect(failed.diffs.some((item) => item.diffType === "STOCK_PUSH_LAG")).toBe(true)

    const mismatch = reconcileSummary(
      balancedInput({
        stockStates: [stockState({ last_pushed_qty: 5, platform_reported_qty: 3 })],
      })
    )
    const diff = mismatch.diffs.find((item) => item.diffType === "STOCK_PUSH_LAG")
    expect(diff?.expected).toBe(3)
    expect(diff?.actual).toBe(5)
  })

  it("classifies NEGATIVE_FREE_STOCK", () => {
    const result = reconcileSummary(
      balancedInput({
        inventory: [inventory({ atp: 2, freeToAllocate: -1 })],
      })
    )
    const diff = result.diffs.find((item) => item.diffType === "NEGATIVE_FREE_STOCK")
    expect(diff).toBeDefined()
    expect(diff?.productId).toBe("CBL-001")
    expect(diff?.facilityId).toBe("CARPAI_FAC_CBL_FG")
  })

  it("classifies PLATFORM_NOT_POSTED when platform orders are provided", () => {
    const result = reconcileSummary(
      balancedInput({
        platformOrders: [
          { orderId: "O1", productId: "CBL-001", status: "PAID" },
          { orderId: "P-UNPOSTED", productId: "CBL-001", status: "PAID" },
        ],
      })
    )
    expect(result.platformBlocked).toBe(false)
    const diffs = result.diffs.filter((item) => item.diffType === "PLATFORM_NOT_POSTED")
    expect(diffs).toHaveLength(1)
    expect(diffs[0]?.orderId).toBe("P-UNPOSTED")
  })

  it("returns structured diff counts", () => {
    const result = reconcileSummary(
      balancedInput({
        allocations: [allocation({ remainingQuantity: 99 })],
        inventory: [inventory({ freeToAllocate: -5 })],
      })
    )
    expect(result.summary.diffByType.ALLOCATION_LEDGER_MISMATCH).toBe(1)
    expect(result.summary.diffByType.NEGATIVE_FREE_STOCK).toBe(1)
    expect(result.summary.diffCount).toBe(2)
  })
})

describe("channel-hub stock sync rules (Task 6)", () => {
  function inventoryResponse(
    overrides: Partial<ErpChannelInventoryResponse> = {}
  ): ErpChannelInventoryResponse {
    return {
      channelCode: "PARK",
      productId: "CBL-001",
      inventoryModeHint: "DEDICATED",
      buffer: 0,
      facilities: [
        {
          facilityId: "CARPAI_FAC_CBL_FG",
          onHand: 100,
          atp: 100,
          allocatedRemaining: 8,
          otherAllocated: 2,
          freeToAllocate: 90,
          sellable: 8,
        },
        {
          facilityId: "CARPAI_FAC_CBL_GW",
          onHand: 0,
          atp: 0,
          allocatedRemaining: 2,
          otherAllocated: 0,
          freeToAllocate: 0,
          sellable: 2,
        },
      ],
      ...overrides,
    }
  }

  it("DEDICATED sums allocatedRemaining and applies buffer", () => {
    const result = computeChannelSellable(inventoryResponse(), "DEDICATED", 3)
    expect(result).toEqual({
      mode: "DEDICATED",
      buffer: 3,
      remaining: 10,
      freeToAllocate: 90,
      qty: 7,
    })
  })

  it("SHARED sums freeToAllocate and clamps at zero", () => {
    const response = inventoryResponse({ inventoryModeHint: "SHARED" })
    expect(computeChannelSellable(response, "SHARED", 5).qty).toBe(85)
    expect(computeChannelSellable(response, "SHARED", 500).qty).toBe(0)
  })

  it("propagates negative stock error from resolveSellableQty", () => {
    const response = inventoryResponse({
      inventoryModeHint: "SHARED",
      facilities: [
        {
          facilityId: "CARPAI_FAC_CBL_FG",
          onHand: 0,
          atp: 0,
          allocatedRemaining: 0,
          otherAllocated: 0,
          freeToAllocate: -1,
          sellable: 0,
        },
      ],
    })
    expect(() => computeChannelSellable(response, "SHARED", 0)).toThrow(ChannelHubRuleError)
    expect(() =>
      resolveSellableQty({ inventoryMode: "DEDICATED", remaining: -1, buffer: 0 })
    ).toThrow(ChannelHubRuleError)
  })

  it("nextPushVersion and rollback helpers", () => {
    expect(nextPushVersion(0)).toBe(1)
    expect(nextPushVersion(3)).toBe(4)
    expect(nextPushVersion(null)).toBe(1)
    expect(isQuantityRollback(null, 5)).toBe(false)
    expect(isQuantityRollback(5, 5)).toBe(false)
    expect(isQuantityRollback(5, 4)).toBe(true)
    expect(isQuantityRollback(4, 5)).toBe(false)
  })

  it("toStockSyncStateView converts numeric strings", () => {
    const view = toStockSyncStateView(
      stockState({
        last_pushed_qty: "12.000000",
        platform_reported_qty: "10.000000",
        last_pushed_version: 4,
      })
    )
    expect(view.lastPushedQty).toBe(12)
    expect(view.platformReportedQty).toBe(10)
    expect(view.lastPushedVersion).toBe(4)
  })
})
