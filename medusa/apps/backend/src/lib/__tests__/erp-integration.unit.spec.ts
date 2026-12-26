import { describe, expect, it, jest } from "@jest/globals"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import { SETTLEMENT_MODULE } from "../../modules/settlement"
import {
  money,
  toOfbizChannelOrderId,
  toOfbizLineExternalId,
} from "../erp-order-sync"
import { mapOfbizStatus, pushAfterSalesCase } from "../erp-after-sales-sync"
import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import { resolveWindow, runReconciliation } from "../erp-reconciliation"

const ORDER_ID = "order_01M4UNIT000000000000000001"
const LINE_ID = "lin_item_01M4UNIT000000000000000001"
const CHANNEL_ORDER_ID = toOfbizChannelOrderId(ORDER_ID)
const LINE_EXTERNAL_ID = toOfbizLineExternalId(LINE_ID)

function makeContainer(options: {
  remoteOrders?: Record<string, unknown>[]
  remoteAfterSales?: Record<string, unknown>[]
  syncRows?: Record<string, unknown>[]
  afterSaleRows?: Record<string, unknown>[]
  splitRows?: Record<string, unknown>[]
}) {
  const upsert = jest.fn(async (input: Record<string, unknown>) => ({
    record: { id: "rep_1", ...input },
    created: true,
  }))
  const integration = {
    listErpOrderSyncs: jest.fn(async () => options.syncRows ?? []),
    listErpAfterSalesCases: jest.fn(async () => options.afterSaleRows ?? []),
    upsertReconciliationReport: upsert,
  }
  const settlement = {
    listOrderStoreSplits: jest.fn(async () => options.splitRows ?? []),
  }
  const adapter = {
    getDailyReconciliation: jest.fn(async () => ({
      orders: options.remoteOrders ?? [],
      afterSales: options.remoteAfterSales ?? [],
    })),
  }
  const query = {
    graph: jest.fn(async () => ({
      data: [
        {
          id: ORDER_ID,
          total: 20,
          currency_code: "CNY",
          items: [{ id: LINE_ID, quantity: 1, unit_price: 20 }],
        },
      ],
    })),
  }
  const container = {
    resolve: jest.fn((key: string) => {
      if (key === ERP_INTEGRATION_MODULE) return integration
      if (key === SETTLEMENT_MODULE) return settlement
      if (key === OFBIZ_ADAPTER_MODULE) return adapter
      if (key === ContainerRegistrationKeys.QUERY) return query
      throw new Error(`Unexpected container key: ${key}`)
    }),
  }
  return { container: container as any, integration, adapter, query, upsert }
}

describe("M4 ERP integration pure mapping", () => {
  it("creates stable OFBiz short external keys within varchar(20)", () => {
    expect(CHANNEL_ORDER_ID).toMatch(/^M[0-9a-f]{19}$/)
    expect(LINE_EXTERNAL_ID).toMatch(/^L[0-9a-f]{19}$/)
    expect(toOfbizChannelOrderId(ORDER_ID)).toBe(CHANNEL_ORDER_ID)
    expect(toOfbizLineExternalId(LINE_ID)).toBe(LINE_EXTERNAL_ID)
    expect(toOfbizChannelOrderId("short-id")).toBe("short-id")
  })

  it("formats money with two decimal places", () => {
    expect(money(20)).toBe("20.00")
    expect(money("3.5")).toBe("3.50")
    expect(money(undefined)).toBe("0.00")
    expect(money("not-a-number")).toBe("0.00")
  })

  it("maps OFBiz return statuses to Medusa after-sale statuses", () => {
    expect(mapOfbizStatus("RETURN_REQUESTED", "return")).toBe("accepted")
    expect(mapOfbizStatus("RETURN_ACCEPTED", "return")).toBe("accepted")
    expect(mapOfbizStatus("RETURN_RECEIVED", "return")).toBe("received")
    expect(mapOfbizStatus("RETURN_COMPLETED", "refund")).toBe("refunded")
    expect(mapOfbizStatus("RETURN_CANCELLED", "exchange")).toBe("rejected")
  })

  it("resolves UTC daily and explicit windows", () => {
    const daily = resolveWindow({ date: "2026-12-26" })
    expect(daily.key).toBe("daily:2026-12-26")
    expect(daily.start.toISOString()).toBe("2026-12-26T00:00:00.000Z")
    expect(daily.end.toISOString()).toBe("2026-12-27T00:00:00.000Z")

    const explicit = resolveWindow({
      windowStart: "2026-12-26T00:00:00.000Z",
      windowEnd: "2026-12-26T12:00:00.000Z",
    })
    expect(explicit.scope).toBe("window")
    expect(explicit.key).toContain("window:")
    expect(() =>
      resolveWindow({
        windowStart: "2026-12-26T12:00:00.000Z",
        windowEnd: "2026-12-26T00:00:00.000Z",
      })
    ).toThrow("无效对账窗口")
  })

  it("moves 40901 stable-payload conflicts directly to the manual retry ceiling", async () => {
    const update = jest.fn(async (input: Record<string, unknown>) => input)
    const integration = {
      retrieveErpAfterSalesCase: jest.fn(async () => ({
        id: "as_conflict_40901",
        order_id: ORDER_ID,
        type: "return",
        status: "accepted",
        reason_code: "RTN_NORMAL_RETURN",
        reason: "conflict",
        description: null,
        items: [],
        requested_amount: "999.00",
        currency_code: "CNY",
        customer_email: null,
        ofbiz_doc_id: null,
        ofbiz_return_id: null,
        ofbiz_dispute_id: null,
        idempotency_key: "idem_conflict_40901",
        sync_status: "failed",
        attempts: 2,
        last_error: null,
        payload: null,
      })),
      updateErpAfterSalesCases: update,
    }
    const adapter = {
      createAfterSale: jest.fn(async () => {
        throw new OfbizApiError(40901, "相同 channelAfterSaleId 的请求业务内容不一致", 409)
      }),
    }
    const container = {
      resolve: jest.fn((key: string) => {
        if (key === ERP_INTEGRATION_MODULE) return integration
        if (key === OFBIZ_ADAPTER_MODULE) return adapter
        throw new Error(`Unexpected container key: ${key}`)
      }),
    }

    await expect(pushAfterSalesCase(container as any, "as_conflict_40901")).rejects.toBeInstanceOf(
      OfbizApiError
    )
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "as_conflict_40901",
        sync_status: "failed",
        attempts: 8,
      })
    )
  })
})

describe("M4 reconciliation engine", () => {
  it("produces zero issues when order, line, after-sale and amounts match", async () => {
    const syncRows = [
      {
        id: "sync_1",
        order_id: ORDER_ID,
        channel_order_id: CHANNEL_ORDER_ID,
        ofbiz_order_id: "10201",
        status: "synced",
      },
    ]
    const afterSaleRows = [
      {
        id: "as_1",
        order_id: ORDER_ID,
        type: "return",
        status: "accepted",
        requested_amount: "10.00",
        currency_code: "CNY",
        sync_status: "synced",
        ofbiz_doc_id: "RTN-1001",
      },
    ]
    const remoteOrders = [
      {
        orderId: "10201",
        externalId: CHANNEL_ORDER_ID,
        grandTotal: 20,
        items: [
          {
            orderItemSeqId: "00001",
            externalId: LINE_EXTERNAL_ID,
            quantity: 1,
            unitPrice: 20,
          },
        ],
      },
    ]
    const remoteAfterSales = [
      {
        channelAfterSaleId: "as_1",
        status: "RETURN_ACCEPTED",
        totalAmount: 10,
      },
    ]
    const deps = makeContainer({ syncRows, afterSaleRows, remoteOrders, remoteAfterSales })

    const result = await runReconciliation(deps.container, { date: "2026-12-26" })

    expect(result.status).toBe("zero_diff")
    expect(result.issueCount).toBe(0)
    expect(result.summary).toMatchObject({
      ordersTotal: 1,
      ordersMatched: 1,
      afterSalesTotal: 1,
      afterSalesMatched: 1,
      orderAmountMismatches: 0,
      lineMismatches: 0,
      refundAmountMismatches: 0,
    })
    expect(deps.upsert).toHaveBeenCalledTimes(1)
  })

  it("classifies missing sync, amount, line, after-sale and status differences", async () => {
    const syncRows = [
      {
        id: "sync_1",
        order_id: ORDER_ID,
        channel_order_id: CHANNEL_ORDER_ID,
        ofbiz_order_id: "10202",
        status: "synced",
      },
      {
        id: "sync_2",
        order_id: "order_pending_m4",
        channel_order_id: "M-PENDING",
        ofbiz_order_id: null,
        status: "failed",
      },
    ]
    const afterSaleRows = [
      {
        id: "as_missing",
        order_id: ORDER_ID,
        type: "refund",
        status: "refunded",
        requested_amount: "5.00",
        currency_code: "CNY",
        sync_status: "failed",
        ofbiz_doc_id: null,
      },
      {
        id: "as_status",
        order_id: ORDER_ID,
        type: "return",
        status: "received",
        requested_amount: "3.00",
        currency_code: "CNY",
        sync_status: "synced",
        ofbiz_doc_id: "RTN-2002",
      },
    ]
    const remoteOrders = [
      {
        orderId: "10202",
        externalId: CHANNEL_ORDER_ID,
        grandTotal: 21,
        items: [
          {
            externalId: LINE_EXTERNAL_ID,
            quantity: 2,
          },
        ],
      },
      {
        orderId: "10299",
        externalId: CHANNEL_ORDER_ID,
        grandTotal: 21,
        items: [],
      },
    ]
    const remoteAfterSales = [
      {
        channelAfterSaleId: "as_status",
        status: "RETURN_REQUESTED",
        totalAmount: 4,
      },
      {
        channelAfterSaleId: "as_orphan_remote",
        channelOrderId: CHANNEL_ORDER_ID,
        afterSaleId: "RTN-2099",
        status: "RETURN_REQUESTED",
        totalAmount: 1,
      },
    ]
    const deps = makeContainer({ syncRows, afterSaleRows, remoteOrders, remoteAfterSales })
    deps.query.graph.mockResolvedValue({
      data: [
        {
          id: ORDER_ID,
          total: 20,
          currency_code: "CNY",
          items: [{ id: LINE_ID, quantity: 1, unit_price: 20 }],
        },
        {
          id: "order_pending_m4",
          total: 8,
          currency_code: "CNY",
          items: [{ id: "line_pending_m4", quantity: 1, unit_price: 8 }],
        },
      ],
    })

    const result = await runReconciliation(deps.container, {
      windowStart: "2026-12-26T00:00:00.000Z",
      windowEnd: "2026-12-27T00:00:00.000Z",
    })
    const types = result.issues.map((issue: { type: string }) => issue.type)

    expect(result.status).toBe("has_diff")
    expect(types).toEqual(
      expect.arrayContaining([
        "missing_order_sync",
        "amount_mismatch",
        "line_mismatch",
        "missing_after_sale",
        "refund_mismatch",
        "status_mismatch",
        "duplicate_erp_order",
        "orphan_event",
      ])
    )
    expect(result.summary).toMatchObject({
      duplicateErpOrders: 1,
      orphanEvents: 1,
    })
    expect(result.issues.find((i: any) => i.type === "duplicate_erp_order")).toMatchObject({
      channelOrderId: CHANNEL_ORDER_ID,
      expected: 1,
      actual: 2,
    })
    expect(result.issues.find((i: any) => i.type === "orphan_event")).toMatchObject({
      actual: "as_orphan_remote",
      ofbizAfterSaleId: "RTN-2099",
    })
    expect(result.issues.find((i: any) => i.type === "amount_mismatch")).toMatchObject({
      expected: "20.00",
      actual: "21.00",
    })
    expect(result.issues.find((i: any) => i.type === "line_mismatch")).toMatchObject({
      expected: 1,
      actual: 2,
    })
  })

  it("checks tax/discount/line amounts, extra remote lines and stuck records", async () => {
    const syncRows = [
      {
        id: "sync_amounts",
        order_id: ORDER_ID,
        channel_order_id: CHANNEL_ORDER_ID,
        ofbiz_order_id: "10301",
        status: "synced",
      },
    ]
    const afterSaleRows = [
      {
        id: "as_stuck",
        order_id: ORDER_ID,
        type: "return",
        status: "accepted",
        requested_amount: "1.00",
        currency_code: "CNY",
        sync_status: "failed",
        ofbiz_doc_id: null,
        attempts: 8,
      },
    ]
    const remoteOrders = [
      {
        orderId: "10301",
        externalId: CHANNEL_ORDER_ID,
        grandTotal: 20,
        taxTotal: 2,
        discountTotal: 1,
        items: [
          {
            orderItemSeqId: "00001",
            externalId: LINE_EXTERNAL_ID,
            quantity: 1,
            unitPrice: 10,
          },
          {
            orderItemSeqId: "00002",
            externalId: "L_EXTRA_REMOTE_LINE_0001",
            quantity: 1,
            unitPrice: 3,
          },
        ],
      },
    ]
    const deps = makeContainer({ syncRows, afterSaleRows, remoteOrders, remoteAfterSales: [] })
    deps.query.graph.mockResolvedValue({
      data: [
        {
          id: ORDER_ID,
          total: 20,
          tax_total: 2,
          discount_total: 1,
          currency_code: "CNY",
          items: [
            {
              id: LINE_ID,
              quantity: 1,
              unit_price: 10,
              subtotal: 10,
              tax_total: 1,
              discount_total: 0,
            },
          ],
        },
      ],
    })

    const result = await runReconciliation(deps.container, {
      windowStart: "2026-12-26T00:00:00.000Z",
      windowEnd: "2026-12-27T00:00:00.000Z",
      persist: false,
    })
    const types = result.issues.map((issue: { type: string }) => issue.type)

    expect(result.status).toBe("has_diff")
    expect(types).toEqual(
      expect.arrayContaining(["extra_remote_line", "missing_after_sale", "stuck_after_sale"])
    )
    expect(types).not.toEqual(
      expect.arrayContaining(["tax_mismatch", "discount_mismatch", "line_amount_mismatch"])
    )
    expect(result.summary).toMatchObject({
      taxMismatches: 0,
      discountMismatches: 0,
      extraRemoteLines: 1,
      stuckSyncs: 1,
    })
  })

  it("marks truncated reads incomplete instead of claiming zero diff", async () => {
    const deps = makeContainer({
      remoteOrders: [],
      remoteAfterSales: [],
    })
    ;(deps.adapter.getDailyReconciliation as jest.Mock).mockResolvedValue({
      orders: [],
      afterSales: [],
      ordersTruncated: true,
      afterSalesTruncated: false,
      totalOrderCount: 5001,
    })
    deps.query.graph.mockResolvedValue({ data: [] })

    const result = await runReconciliation(deps.container, {
      windowStart: "2026-12-26T00:00:00.000Z",
      windowEnd: "2026-12-27T00:00:00.000Z",
      persist: false,
    })

    expect(result.status).toBe("incomplete")
    expect(result.issues).toHaveLength(1)
    expect(result.issues[0]).toMatchObject({ type: "reconciliation_incomplete", severity: "error" })
    expect(result.summary.reconciliationIncomplete).toBe(true)
    expect(result.totals.remoteTruncated).toBe(true)
  })

  it("reconciles M3 multi-store orders by split channel keys and scoped line sets", async () => {
    const multiOrderId = "order_m3_recon_0001"
    const cartonLineId = "lin_m3_carton_0001"
    const cableLineId = "lin_m3_cable_0001"
    const cartonChannel = "Scarton0000000000000001"
    const cableChannel = "Scable00000000000000001"
    const syncRows = [{
      id: "sync_m3",
      order_id: multiOrderId,
      channel_order_id: "Maggregate0000000000001",
      ofbiz_order_id: "10400",
      status: "synced",
    }]
    const splitRows = [
      {
        id: "split_carton",
        order_id: multiOrderId,
        store_code: "carton",
        item_ids: [cartonLineId],
        payable_amount: "12.50",
        tax_amount: "0.60",
        discount_amount: "0.00",
        sync_status: "synced",
        channel_order_id: cartonChannel,
        ofbiz_order_id: "10401",
      },
      {
        id: "split_cable",
        order_id: multiOrderId,
        store_code: "cable",
        item_ids: [cableLineId],
        payable_amount: "37.50",
        tax_amount: "1.80",
        discount_amount: "1.00",
        sync_status: "synced",
        channel_order_id: cableChannel,
        ofbiz_order_id: "10402",
      },
    ]
    const remoteOrders = [
      {
        orderId: "10401",
        externalId: cartonChannel,
        grandTotal: 12.5,
        taxTotal: 0.6,
        discountTotal: 0,
        items: [{ externalId: toOfbizLineExternalId(cartonLineId), quantity: 1, unitPrice: 12.5 }],
      },
      {
        orderId: "10402",
        externalId: cableChannel,
        grandTotal: 37.5,
        taxTotal: 1.8,
        discountTotal: 1,
        items: [{ externalId: toOfbizLineExternalId(cableLineId), quantity: 1, unitPrice: 38.5 }],
      },
    ]
    const deps = makeContainer({ syncRows, splitRows, remoteOrders, remoteAfterSales: [] })
    deps.query.graph.mockResolvedValue({
      data: [{
        id: multiOrderId,
        total: 50,
        currency_code: "CNY",
        items: [
          { id: cartonLineId, quantity: 1, unit_price: 12.5 },
          { id: cableLineId, quantity: 1, unit_price: 38.5 },
        ],
      }],
    })

    const result = await runReconciliation(deps.container, {
      windowStart: "2026-12-26T00:00:00.000Z",
      windowEnd: "2026-12-27T00:00:00.000Z",
      persist: false,
    })

    expect(result.status).toBe("zero_diff")
    expect(result.issueCount).toBe(0)
    expect(result.summary.ordersMatched).toBe(1)
  })

  it("does not persist when persist=false", async () => {
    const deps = makeContainer({})
    const result = await runReconciliation(deps.container, {
      date: "2026-12-26",
      persist: false,
    })
    expect(result.report).toBeNull()
    expect(deps.upsert).not.toHaveBeenCalled()
  })
})
