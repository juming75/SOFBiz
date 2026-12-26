import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { SETTLEMENT_MODULE } from "../modules/settlement"
import { money, toOfbizChannelOrderId, toOfbizLineExternalId } from "./erp-order-sync"
import type { OrderStoreSplitRecord } from "./order-store-splits"

export interface ReconciliationWindow {
  date: string
  start: Date
  end: Date
  key: string
  scope: "daily" | "window"
}

interface Issue {
  type: string
  severity: "error" | "warning"
  medusaOrderId?: string
  channelOrderId?: string
  ofbizOrderId?: string
  storeCode?: string
  afterSaleId?: string
  ofbizAfterSaleId?: string
  field?: string
  expected?: unknown
  actual?: unknown
  message: string
}

interface LocalOrderRow {
  id: string
  total?: number | string | null
  item_total?: number | string | null
  tax_total?: number | string | null
  discount_total?: number | string | null
  currency_code?: string | null
  items?: Array<{
    id: string
    quantity?: number | null
    unit_price?: number | string | null
    subtotal?: number | string | null
    tax_total?: number | string | null
    discount_total?: number | string | null
  }> | null
}

interface SyncRow {
  id: string
  order_id: string
  channel_order_id: string
  ofbiz_order_id: string | null
  status: "pending" | "synced" | "failed"
  attempts?: number | null
  updated_at?: Date | string | null
}

interface AfterSaleRow {
  id: string
  order_id: string
  type: string
  status: string
  requested_amount: string | null
  currency_code: string
  sync_status: "pending" | "synced" | "failed"
  ofbiz_doc_id: string | null
  attempts?: number | null
  updated_at?: Date | string | null
}

interface IntegrationLike {
  listErpOrderSyncs(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<SyncRow[]>
  listErpAfterSalesCases(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<AfterSaleRow[]>
  upsertReconciliationReport(input: Record<string, unknown>): Promise<{ record: unknown; created: boolean }>
}

interface SettlementLike {
  listOrderStoreSplits(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<OrderStoreSplitRecord[]>
}

interface AdapterLike {
  getDailyReconciliation(params: Record<string, unknown>): Promise<Record<string, unknown>>
}

export function resolveWindow(input: { date?: string; windowStart?: string; windowEnd?: string }): ReconciliationWindow {
  if (input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    const start = new Date(`${input.date}T00:00:00.000Z`)
    const end = new Date(start.getTime() + 24 * 60 * 60_000)
    return { date: input.date, start, end, key: `daily:${input.date}`, scope: "daily" }
  }
  const end = input.windowEnd ? new Date(input.windowEnd) : new Date()
  const start = input.windowStart ? new Date(input.windowStart) : new Date(end.getTime() - 24 * 60 * 60_000)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new Error("无效对账窗口：需要合法 windowStart < windowEnd，或 YYYY-MM-DD 的 date")
  }
  const date = start.toISOString().slice(0, 10)
  return {
    date,
    start,
    end,
    key: `window:${start.toISOString()}:${end.toISOString()}`,
    scope: "window",
  }
}

export async function runReconciliation(
  container: MedusaContainer,
  input: { date?: string; windowStart?: string; windowEnd?: string; persist?: boolean } = {}
) {
  const window = resolveWindow(input)
  const integration = container.resolve(ERP_INTEGRATION_MODULE) as IntegrationLike
  const settlement = container.resolve(SETTLEMENT_MODULE) as SettlementLike
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: orderData } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "total",
      "item_total",
      "tax_total",
      "discount_total",
      "currency_code",
      "items.id",
      "items.quantity",
      "items.unit_price",
      "items.subtotal",
      "items.tax_total",
      "items.discount_total",
      "created_at",
    ],
    filters: {
      created_at: {
        $gte: window.start.toISOString(),
        $lte: window.end.toISOString(),
      },
    },
  })
  const localOrders = (orderData ?? []) as LocalOrderRow[]
  const orderIds = localOrders.map((order) => order.id)

  const localQueryLimit = 10000
  const [syncRows, afterSaleRows, splitRows] = await Promise.all([
    integration.listErpOrderSyncs({}, { take: localQueryLimit }),
    integration.listErpAfterSalesCases(
      {
        created_at: {
          $gte: window.start.toISOString(),
          $lte: window.end.toISOString(),
        },
      },
      { take: localQueryLimit }
    ),
    settlement.listOrderStoreSplits({}, { take: localQueryLimit }),
  ])
  const syncByOrder = new Map(syncRows.map((row) => [row.order_id, row]))
  const splitsByOrder = new Map<string, OrderStoreSplitRecord[]>()
  for (const split of splitRows) {
    const rows = splitsByOrder.get(split.order_id) ?? []
    rows.push(split)
    splitsByOrder.set(split.order_id, rows)
  }

  const remote = await adapter.getDailyReconciliation({
    windowStart: window.start.toISOString(),
    windowEnd: window.end.toISOString(),
    limit: 5000,
  })
  const remoteOrders = Array.isArray(remote.orders) ? (remote.orders as Record<string, unknown>[]) : []
  const remoteAfterSales = Array.isArray(remote.afterSales)
    ? (remote.afterSales as Record<string, unknown>[])
    : []
  const remoteTruncated = remote.ordersTruncated === true || remote.afterSalesTruncated === true
  const localTruncated = syncRows.length >= localQueryLimit
    || afterSaleRows.length >= localQueryLimit
    || splitRows.length >= localQueryLimit
  const remoteOrderByExternal = new Map<string, Record<string, unknown>>()
  const remoteOrderGroupsByChannel = new Map<string, Array<Record<string, unknown>>>()
  for (const order of remoteOrders) {
    if (typeof order.externalId === "string") {
      if (!remoteOrderByExternal.has(order.externalId)) {
        remoteOrderByExternal.set(order.externalId, order)
      }
      const group = remoteOrderGroupsByChannel.get(order.externalId) ?? []
      group.push(order)
      remoteOrderGroupsByChannel.set(order.externalId, group)
    }
    if (typeof order.orderId === "string") remoteOrderByExternal.set(order.orderId, order)
  }
  const remoteAfterSaleById = new Map<string, Record<string, unknown>>()
  for (const item of remoteAfterSales) {
    if (typeof item.channelAfterSaleId === "string") {
      remoteAfterSaleById.set(item.channelAfterSaleId, item)
    }
  }
  const localAfterSaleIds = new Set(afterSaleRows.map((item) => item.id))

  const issues: Issue[] = []
  let orderMatched = 0
  let orderAmountMismatches = 0
  let taxMismatches = 0
  let discountMismatches = 0
  let lineMismatches = 0
  let extraRemoteLines = 0
  let stuckSyncs = 0
  let duplicateErpOrders = 0
  let orphanEvents = 0
  let reconciliationIncomplete = false

  if (remoteTruncated || localTruncated) {
    reconciliationIncomplete = true
    issues.push({
      type: "reconciliation_incomplete",
      severity: "error",
      expected: { localLimit: localQueryLimit, remoteLimit: 5000 },
      actual: { remoteTruncated, localTruncated, remoteOrders: remoteOrders.length, remoteAfterSales: remoteAfterSales.length },
      message: "对账读取达到保护上限并发生截断；本报告只能证明已读取分片，不能作为全窗口零差异证据",
    })
  }

  for (const [channelOrderId, group] of remoteOrderGroupsByChannel) {
    if (group.length <= 1) continue
    duplicateErpOrders += 1
    issues.push({
      type: "duplicate_erp_order",
      severity: "error",
      channelOrderId,
      ofbizOrderId: group.map((order) => String(order.orderId ?? "")).filter(Boolean).join(","),
      expected: 1,
      actual: group.length,
      message: "同一渠道订单短键在 OFBiz 存在多张订单",
    })
  }

  for (const remoteAfterSale of remoteAfterSales) {
    const channelAfterSaleId = typeof remoteAfterSale.channelAfterSaleId === "string"
      ? remoteAfterSale.channelAfterSaleId
      : null
    if (!channelAfterSaleId || localAfterSaleIds.has(channelAfterSaleId)) continue
    orphanEvents += 1
    issues.push({
      type: "orphan_event",
      severity: "warning",
      channelOrderId: typeof remoteAfterSale.channelOrderId === "string" ? remoteAfterSale.channelOrderId : undefined,
      ofbizAfterSaleId: typeof remoteAfterSale.afterSaleId === "string" ? remoteAfterSale.afterSaleId : undefined,
      actual: channelAfterSaleId,
      message: "OFBiz 对账快照存在 Medusa 本地售后记录缺失的单据/事件",
    })
  }

  for (const order of localOrders) {
    const channelOrderId = syncByOrder.get(order.id)?.channel_order_id ?? toOfbizChannelOrderId(order.id)
    const sync = syncByOrder.get(order.id)
    const orderSplits = splitsByOrder.get(order.id) ?? []

    if (orderSplits.length > 1) {
      let multiOrderHasDiff = false

      for (const split of orderSplits) {
        const splitChannelOrderId = split.channel_order_id || channelOrderId
        const splitOfbizOrderId = split.ofbiz_order_id || undefined
        const splitContext = {
          medusaOrderId: order.id,
          channelOrderId: splitChannelOrderId,
          ofbizOrderId: splitOfbizOrderId,
          storeCode: split.store_code,
        }

        if (split.sync_status !== "synced" || !splitOfbizOrderId) {
          multiOrderHasDiff = true
          issues.push({
            type: "missing_order_sync",
            severity: "error",
            ...splitContext,
            actual: split.sync_status,
            message: "M3 店铺拆单未达到 OFBiz 同步成功状态",
          })
          if ((split.attempts ?? 0) >= 8) {
            stuckSyncs += 1
            issues.push({
              type: "stuck_order_sync",
              severity: "error",
              ...splitContext,
              expected: { maxAutomaticAttempts: 8 },
              actual: { status: split.sync_status, attempts: split.attempts ?? 0 },
              message: "店铺拆单同步补偿已达上限，需要人工重试或核对错误",
            })
          }
          continue
        }

        const remoteOrder =
          remoteOrderByExternal.get(splitChannelOrderId) ?? remoteOrderByExternal.get(splitOfbizOrderId)
        if (!remoteOrder) {
          multiOrderHasDiff = true
          issues.push({
            type: "missing_erp_order",
            severity: "error",
            ...splitContext,
            message: "OFBiz 对账快照缺少对应店铺订单",
          })
          continue
        }

        let splitHasDiff = false
        const expectedTotal = money(split.payable_amount ?? order.total)
        const actualTotal = money(remoteOrder.grandTotal)
        if (expectedTotal !== actualTotal) {
          splitHasDiff = true
          orderAmountMismatches += 1
          issues.push({
            type: "amount_mismatch",
            severity: "error",
            ...splitContext,
            field: "grandTotal",
            expected: expectedTotal,
            actual: actualTotal,
            message: "店铺订单应付总额不一致",
          })
        }

        const expectedTax = money(split.tax_amount ?? 0)
        const actualTax = money(remoteOrder.taxTotal ?? 0)
        if (expectedTax !== actualTax) {
          splitHasDiff = true
          taxMismatches += 1
          issues.push({
            type: "tax_mismatch",
            severity: "warning",
            ...splitContext,
            field: "taxTotal",
            expected: expectedTax,
            actual: actualTax,
            message: "店铺订单税额不一致",
          })
        }

        const expectedDiscount = money(Math.abs(Number(split.discount_amount ?? 0)))
        const actualDiscount = money(Math.abs(Number(remoteOrder.discountTotal ?? 0)))
        if (expectedDiscount !== actualDiscount) {
          splitHasDiff = true
          discountMismatches += 1
          issues.push({
            type: "discount_mismatch",
            severity: "warning",
            ...splitContext,
            field: "discountTotal",
            expected: expectedDiscount,
            actual: actualDiscount,
            message: "店铺订单折扣/促销调整不一致",
          })
        }

        const allowedLineIds = new Set(split.item_ids ?? [])
        const splitLines = (order.items ?? []).filter((line) => allowedLineIds.has(line.id))
        const remoteItems = Array.isArray(remoteOrder.items) ? (remoteOrder.items as Record<string, unknown>[]) : []
        const remoteLineByExternal = new Map<string, Record<string, unknown>>()
        for (const item of remoteItems) {
          if (typeof item.externalId === "string") remoteLineByExternal.set(item.externalId, item)
        }
        const matchedLineExternalIds = new Set<string>()

        if (splitLines.length === 0) {
          splitHasDiff = true
          lineMismatches += 1
          issues.push({
            type: "line_mismatch",
            severity: "error",
            ...splitContext,
            expected: { itemIds: split.item_ids ?? [] },
            actual: null,
            message: "店铺拆单缺少 Medusa 订单行映射",
          })
        }

        for (const line of splitLines) {
          const lineExternalId = toOfbizLineExternalId(line.id)
          const remoteLine = remoteLineByExternal.get(lineExternalId)
          if (!remoteLine) {
            splitHasDiff = true
            lineMismatches += 1
            issues.push({
              type: "line_mismatch",
              severity: "error",
              ...splitContext,
              field: line.id,
              expected: { externalId: lineExternalId, quantity: Number(line.quantity ?? 1) },
              actual: null,
              message: "OFBiz 店铺订单行缺失",
            })
            continue
          }
          matchedLineExternalIds.add(lineExternalId)

          const expectedQty = Number(line.quantity ?? 1)
          const actualQty = Number(remoteLine.quantity ?? 0)
          if (expectedQty !== actualQty) {
            splitHasDiff = true
            lineMismatches += 1
            issues.push({
              type: "line_mismatch",
              severity: "error",
              ...splitContext,
              field: line.id,
              expected: expectedQty,
              actual: actualQty,
              message: "店铺订单行数量不一致",
            })
          }

          const expectedUnitPrice = money(line.unit_price ?? 0)
          const actualUnitPrice = money(remoteLine.unitPrice ?? 0)
          if (expectedUnitPrice !== actualUnitPrice) {
            splitHasDiff = true
            lineMismatches += 1
            issues.push({
              type: "line_amount_mismatch",
              severity: "error",
              ...splitContext,
              field: `${line.id}.unit_price`,
              expected: expectedUnitPrice,
              actual: actualUnitPrice,
              message: "店铺订单行单价不一致",
            })
          }
        }

        for (const remoteLine of remoteItems) {
          const lineExternalId = typeof remoteLine.externalId === "string" ? remoteLine.externalId : ""
          if (!lineExternalId || matchedLineExternalIds.has(lineExternalId)) continue
          splitHasDiff = true
          lineMismatches += 1
          extraRemoteLines += 1
          issues.push({
            type: "extra_remote_line",
            severity: "error",
            ...splitContext,
            field: lineExternalId,
            expected: null,
            actual: {
              quantity: Number(remoteLine.quantity ?? 0),
              unitPrice: money(remoteLine.unitPrice ?? 0),
              productId: remoteLine.productId ?? null,
            },
            message: "OFBiz 店铺订单存在拆单范围外的额外订单行",
          })
        }

        if (splitHasDiff) multiOrderHasDiff = true
      }

      if (!multiOrderHasDiff) orderMatched += 1
      continue
    }

    if (!sync || sync.status !== "synced" || !sync.ofbiz_order_id) {
      issues.push({
        type: "missing_order_sync",
        severity: "error",
        medusaOrderId: order.id,
        channelOrderId,
        actual: sync?.status ?? "missing",
        message: "Medusa 订单未达到 OFBiz 同步成功状态",
      })
      if ((sync?.attempts ?? 0) >= 8) {
        stuckSyncs += 1
        issues.push({
          type: "stuck_order_sync",
          severity: "error",
          medusaOrderId: order.id,
          channelOrderId,
          expected: { maxAutomaticAttempts: 8 },
          actual: { status: sync?.status ?? "missing", attempts: sync?.attempts ?? 0 },
          message: "订单同步补偿已达上限，需要人工重试或核对错误",
        })
      }
      continue
    }

    const remoteOrder =
      remoteOrderByExternal.get(channelOrderId) ?? remoteOrderByExternal.get(sync.ofbiz_order_id)
    if (!remoteOrder) {
      issues.push({
        type: "missing_erp_order",
        severity: "error",
        medusaOrderId: order.id,
        channelOrderId,
        ofbizOrderId: sync.ofbiz_order_id,
        message: "OFBiz 对账快照缺少对应订单",
      })
      continue
    }

    let orderHasDiff = false
    const expectedTotal = money(order.total)
    const actualTotal = money(remoteOrder.grandTotal)
    if (expectedTotal !== actualTotal) {
      orderHasDiff = true
      orderAmountMismatches += 1
      issues.push({
        type: "amount_mismatch",
        severity: "error",
        medusaOrderId: order.id,
        channelOrderId,
        ofbizOrderId: sync.ofbiz_order_id,
        field: "grandTotal",
        expected: expectedTotal,
        actual: actualTotal,
        message: "订单总额不一致",
      })
    }

    const expectedTax = money(order.tax_total ?? 0)
    const actualTax = money(remoteOrder.taxTotal ?? 0)
    if (expectedTax !== actualTax) {
      orderHasDiff = true
      taxMismatches += 1
      issues.push({
        type: "tax_mismatch",
        severity: "warning",
        medusaOrderId: order.id,
        channelOrderId,
        ofbizOrderId: sync.ofbiz_order_id,
        field: "taxTotal",
        expected: expectedTax,
        actual: actualTax,
        message: "订单税额不一致",
      })
    }

    const expectedDiscount = money(Math.abs(Number(order.discount_total ?? 0)))
    const actualDiscount = money(Math.abs(Number(remoteOrder.discountTotal ?? 0)))
    if (expectedDiscount !== actualDiscount) {
      orderHasDiff = true
      discountMismatches += 1
      issues.push({
        type: "discount_mismatch",
        severity: "warning",
        medusaOrderId: order.id,
        channelOrderId,
        ofbizOrderId: sync.ofbiz_order_id,
        field: "discountTotal",
        expected: expectedDiscount,
        actual: actualDiscount,
        message: "订单折扣/促销调整不一致",
      })
    }

    const remoteItems = Array.isArray(remoteOrder.items) ? (remoteOrder.items as Record<string, unknown>[]) : []
    const remoteLineByExternal = new Map<string, Record<string, unknown>>()
    for (const item of remoteItems) {
      if (typeof item.externalId === "string") remoteLineByExternal.set(item.externalId, item)
    }
    const matchedLineExternalIds = new Set<string>()
    for (const line of order.items ?? []) {
      const lineExternalId = toOfbizLineExternalId(line.id)
      const remoteLine = remoteLineByExternal.get(lineExternalId)
      if (!remoteLine) {
        orderHasDiff = true
        lineMismatches += 1
        issues.push({
          type: "line_mismatch",
          severity: "error",
          medusaOrderId: order.id,
          channelOrderId,
          ofbizOrderId: sync.ofbiz_order_id,
          field: line.id,
          expected: { externalId: lineExternalId, quantity: Number(line.quantity ?? 1) },
          actual: null,
          message: "OFBiz 订单行缺失",
        })
        continue
      }
      matchedLineExternalIds.add(lineExternalId)
      const expectedQty = Number(line.quantity ?? 1)
      const actualQty = Number(remoteLine.quantity ?? 0)
      if (expectedQty !== actualQty) {
        orderHasDiff = true
        lineMismatches += 1
        issues.push({
          type: "line_mismatch",
          severity: "error",
          medusaOrderId: order.id,
          channelOrderId,
          ofbizOrderId: sync.ofbiz_order_id,
          field: line.id,
          expected: expectedQty,
          actual: actualQty,
          message: "订单行数量不一致",
        })
      }

      const expectedUnitPrice = money(line.unit_price ?? 0)
      const actualUnitPrice = money(remoteLine.unitPrice ?? 0)
      if (expectedUnitPrice !== actualUnitPrice) {
        orderHasDiff = true
        lineMismatches += 1
        issues.push({
          type: "line_amount_mismatch",
          severity: "error",
          medusaOrderId: order.id,
          channelOrderId,
          ofbizOrderId: sync.ofbiz_order_id,
          field: `${line.id}.unit_price`,
          expected: expectedUnitPrice,
          actual: actualUnitPrice,
          message: "订单行单价不一致",
        })
      }
    }

    for (const remoteLine of remoteItems) {
      const lineExternalId = typeof remoteLine.externalId === "string" ? remoteLine.externalId : ""
      if (!lineExternalId || matchedLineExternalIds.has(lineExternalId)) continue
      orderHasDiff = true
      lineMismatches += 1
      extraRemoteLines += 1
      issues.push({
        type: "extra_remote_line",
        severity: "error",
        medusaOrderId: order.id,
        channelOrderId,
        ofbizOrderId: sync.ofbiz_order_id,
        field: lineExternalId,
        expected: null,
        actual: {
          quantity: Number(remoteLine.quantity ?? 0),
          unitPrice: money(remoteLine.unitPrice ?? 0),
          productId: remoteLine.productId ?? null,
        },
        message: "OFBiz 存在 Medusa 订单中不存在的额外订单行",
      })
    }

    if (!orderHasDiff) orderMatched += 1
  }

  let afterSaleMatched = 0
  let refundAmountMismatches = 0
  for (const afterSale of afterSaleRows) {
    const remoteAfterSale = remoteAfterSaleById.get(afterSale.id)
    if (afterSale.sync_status !== "synced" || !afterSale.ofbiz_doc_id || !remoteAfterSale) {
      issues.push({
        type: "missing_after_sale",
        severity: "error",
        afterSaleId: afterSale.id,
        medusaOrderId: afterSale.order_id,
        ofbizAfterSaleId: afterSale.ofbiz_doc_id ?? undefined,
        actual: remoteAfterSale ? "remote_present_but_local_not_synced" : "remote_missing",
        message: "售后/退货/质量异议未完成 OFBiz 同步或快照缺失",
      })
      if ((afterSale.attempts ?? 0) >= 8) {
        stuckSyncs += 1
        issues.push({
          type: "stuck_after_sale",
          severity: "error",
          afterSaleId: afterSale.id,
          medusaOrderId: afterSale.order_id,
          expected: { maxAutomaticAttempts: 8 },
          actual: { syncStatus: afterSale.sync_status, attempts: afterSale.attempts ?? 0 },
          message: "售后补偿已达上限，需要人工重试、核对载荷或 OFBiz 单据",
        })
      }
      continue
    }

    let hasDiff = false
    if (afterSale.requested_amount) {
      const expectedAmount = money(afterSale.requested_amount)
      const actualAmount = money(remoteAfterSale.totalAmount ?? remoteAfterSale.requestedAmount)
      if (expectedAmount !== actualAmount) {
        hasDiff = true
        refundAmountMismatches += 1
        issues.push({
          type: "refund_mismatch",
          severity: "error",
          afterSaleId: afterSale.id,
          medusaOrderId: afterSale.order_id,
          ofbizAfterSaleId: afterSale.ofbiz_doc_id,
          field: "amount",
          expected: expectedAmount,
          actual: actualAmount,
          message: "售后/退款金额不一致",
        })
      }
    }

    const expectedStatus = normalizeRemoteAfterSaleStatus(String(remoteAfterSale.status ?? ""), afterSale.type)
    if (expectedStatus !== afterSale.status && !isCompatibleAfterSaleStatus(expectedStatus, afterSale.status)) {
      hasDiff = true
      issues.push({
        type: "status_mismatch",
        severity: "warning",
        afterSaleId: afterSale.id,
        medusaOrderId: afterSale.order_id,
        ofbizAfterSaleId: afterSale.ofbiz_doc_id,
        field: "status",
        expected: afterSale.status,
        actual: expectedStatus,
        message: "售后状态不一致",
      })
    }

    if (!hasDiff) afterSaleMatched += 1
  }

  const summary = {
    ordersTotal: localOrders.length,
    ordersMatched: orderMatched,
    orderAmountMismatches,
    taxMismatches,
    discountMismatches,
    lineMismatches,
    extraRemoteLines,
    stuckSyncs,
    duplicateErpOrders,
    afterSalesTotal: afterSaleRows.length,
    afterSalesMatched: afterSaleMatched,
    refundAmountMismatches,
    orphanEvents,
    reconciliationIncomplete,
    issueCount: issues.length,
  }
  const totals = {
    remoteOrderCount: remoteOrders.length,
    remoteAfterSaleCount: remoteAfterSales.length,
    remoteTruncated,
    localTruncated,
    localQueryLimit,
    remoteQueryLimit: 5000,
    localOrderCount: localOrders.length,
    localAfterSaleCount: afterSaleRows.length,
    orderIds,
  }
  const status = reconciliationIncomplete
    ? "incomplete"
    : issues.length === 0
      ? "zero_diff"
      : "has_diff"

  let report: unknown = null
  if (input.persist !== false) {
    const saved = await integration.upsertReconciliationReport({
      report_key: window.key,
      report_date: window.date,
      window_start: window.start,
      window_end: window.end,
      scope: window.scope,
      status,
      issue_count: issues.length,
      totals,
      summary,
      issues,
      generated_at: new Date(),
    })
    report = saved.record
  }

  return {
    report,
    window: {
      date: window.date,
      scope: window.scope,
      windowStart: window.start.toISOString(),
      windowEnd: window.end.toISOString(),
      reportKey: window.key,
    },
    status,
    issueCount: issues.length,
    summary,
    totals,
    issues,
  }
}

function normalizeRemoteAfterSaleStatus(remoteStatus: string, type: string): string {
  const status = remoteStatus.toUpperCase()
  if (status.includes("COMPLETED") || status.includes("REFUND")) return type === "refund" ? "refunded" : "received"
  if (status.includes("RECEIVED")) return "received"
  if (status.includes("ACCEPTED") || status.includes("REQUESTED")) return "accepted"
  if (status.includes("CANCEL")) return "cancelled"
  if (status.includes("REJECT")) return "rejected"
  return "pushed"
}

function isCompatibleAfterSaleStatus(remote: string, local: string): boolean {
  if (remote === "accepted" && (local === "pushed" || local === "submitted")) return true
  if (remote === "received" && (local === "accepted" || local === "pushed")) return true
  if (remote === "refunded" && (local === "accepted" || local === "received")) return true
  return false
}
