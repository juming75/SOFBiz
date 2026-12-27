import type { ChannelStockSyncStateRecord, ChannelWebhookInboxRecord } from "./types"
import type {
  ErpChannelAllocationDocument,
  ErpChannelReconcileDeduction,
  ErpChannelReconcileEntry,
  ErpChannelReconcileInventory,
  ErpChannelReconcileResponse,
} from "../../modules/ofbiz-adapter/types"

/**
 * 三方对账纯规则（Task 6 / 契约 §10）：
 * 分配头 vs 流水、DEDICATED 销售扣减 vs CONSUME 流水、重复回调、推送滞后、负自由库存；
 * 平台订单数据不可用时明确标记 blocked，不伪造平台结果。对账只读，不自动改账。
 */

export const RECONCILE_DIFF_TYPES = [
  "PLATFORM_NOT_POSTED",
  "ALLOCATION_LEDGER_MISMATCH",
  "DEDUCTION_MISMATCH",
  "DUPLICATE_WEBHOOK",
  "STOCK_PUSH_LAG",
  "NEGATIVE_FREE_STOCK",
] as const

export type ReconcileDiffType = (typeof RECONCILE_DIFF_TYPES)[number]

export interface ReconcileDiff {
  diffType: ReconcileDiffType
  productId?: string | null
  facilityId?: string | null
  orderId?: string | null
  allocationId?: string | null
  variantId?: string | null
  expected: unknown
  actual: unknown
  suggestion: string
  detail?: Record<string, unknown>
}

export interface ReconcileBlocked {
  source: string
  reason: string
}

export interface ReconcilePlatformOrder {
  orderId: string
  productId?: string
  status?: string
}

export interface ReconcileInput {
  channelCode: string
  allocations: ErpChannelAllocationDocument[]
  entries: ErpChannelReconcileEntry[]
  deductions: ErpChannelReconcileDeduction[]
  inventory?: ErpChannelReconcileInventory[]
  webhooks?: ChannelWebhookInboxRecord[]
  stockStates?: ChannelStockSyncStateRecord[]
  platformOrders?: ReconcilePlatformOrder[] | null
  platformBlockedReason?: string | null
  now?: Date
}

export interface ReconcileSummary {
  channelCode: string
  checkedAt: string
  balanced: boolean
  platformBlocked: boolean
  diffs: ReconcileDiff[]
  blocked: ReconcileBlocked[]
  summary: {
    diffCount: number
    diffByType: Record<ReconcileDiffType, number>
    allocationCount: number
    entryCount: number
    deductionCount: number
    webhookCount: number
    stockStateCount: number
    blockedCount: number
  }
}

const EPSILON = 1e-6

function num(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function approxEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < EPSILON
}

export function reconcileSummary(input: ReconcileInput): ReconcileSummary {
  const allocations = Array.isArray(input.allocations) ? input.allocations : []
  const entries = Array.isArray(input.entries) ? input.entries : []
  const deductions = Array.isArray(input.deductions) ? input.deductions : []
  const inventory = Array.isArray(input.inventory) ? input.inventory : []
  const webhooks = Array.isArray(input.webhooks) ? input.webhooks : []
  const stockStates = Array.isArray(input.stockStates) ? input.stockStates : []
  const diffs: ReconcileDiff[] = []
  const blocked: ReconcileBlocked[] = []

  // 1) 分配头 vs 分配流水
  for (const allocation of allocations) {
    const own = entries.filter((entry) => entry.allocationId === allocation.allocationId)
    let ledgerAllocated = 0
    let ledgerConsumed = 0
    let ledgerReleased = 0
    for (const entry of own) {
      const quantity = num(entry.quantity)
      if (entry.entryType === "ALLOCATE") ledgerAllocated += quantity
      else if (entry.entryType === "CONSUME") ledgerConsumed += quantity
      else if (entry.entryType === "RELEASE") ledgerReleased += quantity
    }
    const ledgerRemaining = ledgerAllocated - ledgerConsumed - ledgerReleased
    const header = {
      quantity: num(allocation.quantity),
      consumedQuantity: num(allocation.consumedQuantity),
      releasedQuantity: num(allocation.releasedQuantity),
      remainingQuantity: num(allocation.remainingQuantity),
    }
    const ledger = {
      allocated: ledgerAllocated,
      consumed: ledgerConsumed,
      released: ledgerReleased,
      remaining: ledgerRemaining,
    }
    const matched =
      approxEqual(ledgerAllocated, header.quantity) &&
      approxEqual(ledgerConsumed, header.consumedQuantity) &&
      approxEqual(ledgerReleased, header.releasedQuantity) &&
      approxEqual(ledgerRemaining, header.remainingQuantity)
    if (!matched) {
      diffs.push({
        diffType: "ALLOCATION_LEDGER_MISMATCH",
        allocationId: allocation.allocationId,
        productId: allocation.productId,
        facilityId: allocation.facilityId,
        expected: ledger,
        actual: header,
        suggestion:
          "核对 ALLOCATE/CONSUME/RELEASE 流水与分配头表（只读对账不自动改账），按流水重放修复头表",
      })
    }
  }

  // 2) DEDICATED 销售扣减 vs CONSUME 流水（按订单行+商品聚合）
  const consumeByKey = new Map<string, number>()
  for (const entry of entries) {
    if (entry.entryType !== "CONSUME" || !entry.orderId) continue
    const key = `${entry.orderId}|${entry.orderItemSeqId ?? ""}|${entry.productId}`
    consumeByKey.set(key, (consumeByKey.get(key) ?? 0) + num(entry.quantity))
  }
  const deductionByKey = new Map<
    string,
    { orderId: string; orderItemSeqId: string; productId: string; quantity: number; facilityId: string | null }
  >()
  for (const item of deductions) {
    if (!item.orderId) continue
    const key = `${item.orderId}|${item.orderItemSeqId ?? ""}|${item.productId}`
    const previous = deductionByKey.get(key)
    const quantity = num(item.deductedQuantity)
    deductionByKey.set(key, {
      orderId: item.orderId,
      orderItemSeqId: item.orderItemSeqId ?? "",
      productId: item.productId,
      quantity: (previous?.quantity ?? 0) + quantity,
      facilityId: previous?.facilityId ?? item.facilityId ?? null,
    })
  }
  const deductionKeys = new Set<string>([...consumeByKey.keys(), ...deductionByKey.keys()])
  for (const key of deductionKeys) {
    const expected = deductionByKey.get(key)?.quantity ?? 0
    const actual = consumeByKey.get(key) ?? 0
    if (!approxEqual(expected, actual)) {
      const meta = deductionByKey.get(key)
      const [orderId, orderItemSeqId, productId] = key.split("|")
      diffs.push({
        diffType: "DEDUCTION_MISMATCH",
        orderId: meta?.orderId ?? orderId,
        productId: meta?.productId ?? productId,
        facilityId: meta?.facilityId ?? null,
        expected,
        actual,
        suggestion:
          "核对 CarpaiSalesDeductionItem 与对应订单的 CONSUME 分配流水，确认是否存在漏写/重复扣减",
        detail: { orderItemSeqId: meta?.orderItemSeqId ?? orderItemSeqId },
      })
    }
  }

  // 3) 重复回调（同 payload_hash 多条，或同一事件重复投递 attempts>1）
  const byHash = new Map<string, ChannelWebhookInboxRecord[]>()
  for (const webhook of webhooks) {
    if (!webhook.payload_hash) continue
    const list = byHash.get(webhook.payload_hash) ?? []
    list.push(webhook)
    byHash.set(webhook.payload_hash, list)
  }
  for (const [payloadHash, group] of byHash.entries()) {
    if (group.length > 1) {
      diffs.push({
        diffType: "DUPLICATE_WEBHOOK",
        expected: 1,
        actual: group.length,
        suggestion: "核对重复回调来源；幂等键已生效时无需改账，必要时按 eventId 人工复查",
        detail: { payloadHash, eventIds: group.map((item) => item.event_id) },
      })
    }
  }
  for (const webhook of webhooks) {
    if (Number(webhook.attempts ?? 0) > 1) {
      diffs.push({
        diffType: "DUPLICATE_WEBHOOK",
        expected: 1,
        actual: Number(webhook.attempts),
        suggestion: "同一 eventId 存在重复投递记录，确认幂等生效且无重复副作用",
        detail: { eventId: webhook.event_id, payloadHash: webhook.payload_hash },
      })
    }
  }

  // 4) 推送滞后（失败态或平台回传数量与最近推送不一致）
  for (const state of stockStates) {
    if (state.status === "FAILED") {
      diffs.push({
        diffType: "STOCK_PUSH_LAG",
        variantId: state.variant_id,
        expected: "SYNCED",
        actual: state.status,
        suggestion: "查看 last_error 后重新调用 POST /admin/channels/{id}/stock-sync 重试推送",
        detail: { lastError: state.last_error ?? null },
      })
    }
    const pushed = state.last_pushed_qty === null || state.last_pushed_qty === undefined ? null : Number(state.last_pushed_qty)
    const reported =
      state.platform_reported_qty === null || state.platform_reported_qty === undefined
        ? null
        : Number(state.platform_reported_qty)
    if (pushed !== null && reported !== null && !approxEqual(pushed, reported)) {
      diffs.push({
        diffType: "STOCK_PUSH_LAG",
        variantId: state.variant_id,
        expected: reported,
        actual: pushed,
        suggestion: "平台回传数量与最近推送不一致，重新推送并核对平台侧库存",
        detail: { lastPushedVersion: state.last_pushed_version },
      })
    }
  }

  // 5) 自由可分配库存/ATP 为负
  for (const row of inventory) {
    const atp = num(row.atp)
    const free = num(row.freeToAllocate)
    const allocated = num(row.allocatedRemaining)
    if (atp < -EPSILON || free < -EPSILON || allocated < -EPSILON) {
      diffs.push({
        diffType: "NEGATIVE_FREE_STOCK",
        productId: row.productId,
        facilityId: row.facilityId,
        expected: ">=0",
        actual: { atp, freeToAllocate: free, allocatedRemaining: allocated },
        suggestion: "检查超分配或超卖，先释放分配或补货，禁止继续分配/扣减",
      })
    }
  }

  // 6) 平台订单未入账（平台数据不可用时 blocked，不伪造）
  if (!Array.isArray(input.platformOrders)) {
    blocked.push({
      source: "platform_orders",
      reason:
        input.platformBlockedReason ||
        "外部平台订单接口未接入/不可用，平台有单未入账无法验证（blocked）",
    })
  } else {
    const localOrderIds = new Set<string>()
    for (const item of deductions) {
      if (item.orderId) localOrderIds.add(item.orderId)
    }
    for (const entry of entries) {
      if (entry.entryType === "CONSUME" && entry.orderId) localOrderIds.add(entry.orderId)
    }
    for (const order of input.platformOrders) {
      if (!order?.orderId) continue
      if (!localOrderIds.has(order.orderId)) {
        diffs.push({
          diffType: "PLATFORM_NOT_POSTED",
          orderId: order.orderId,
          productId: order.productId ?? null,
          expected: "local_ofbiz_order_or_deduction",
          actual: "missing",
          suggestion:
            "核对平台订单并补建 OFBiz 订单或重放归因/回调；不自动补账",
          detail: { platformStatus: order.status ?? null },
        })
      }
    }
  }

  const diffByType = Object.fromEntries(
    RECONCILE_DIFF_TYPES.map((type) => [type, diffs.filter((diff) => diff.diffType === type).length])
  ) as Record<ReconcileDiffType, number>

  return {
    channelCode: input.channelCode,
    checkedAt: (input.now ? input.now : new Date()).toISOString(),
    balanced: diffs.length === 0,
    platformBlocked: blocked.length > 0,
    diffs,
    blocked,
    summary: {
      diffCount: diffs.length,
      diffByType,
      allocationCount: allocations.length,
      entryCount: entries.length,
      deductionCount: deductions.length,
      webhookCount: webhooks.length,
      stockStateCount: stockStates.length,
      blockedCount: blocked.length,
    },
  }
}

/** 组装 OFBiz 对账快照与 Medusa 侧数据（供路由与单测复用）。 */
export function buildReconcileSummary(input: {
  channelCode: string
  ofbiz: ErpChannelReconcileResponse
  webhooks?: ChannelWebhookInboxRecord[]
  stockStates?: ChannelStockSyncStateRecord[]
  platformOrders?: ReconcilePlatformOrder[] | null
  platformBlockedReason?: string | null
  now?: Date
}): ReconcileSummary {
  return reconcileSummary({
    channelCode: input.channelCode,
    allocations: input.ofbiz.allocations ?? [],
    entries: input.ofbiz.entries ?? [],
    deductions: input.ofbiz.deductions ?? [],
    inventory: input.ofbiz.inventory ?? [],
    webhooks: input.webhooks ?? [],
    stockStates: input.stockStates ?? [],
    platformOrders: input.platformOrders ?? null,
    platformBlockedReason: input.platformBlockedReason ?? null,
    now: input.now,
  })
}
