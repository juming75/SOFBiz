import { resolveSellableQty } from "./rules"
import type { ChannelStockSyncStateRecord } from "./types"
import type { ErpChannelInventoryResponse } from "../../modules/ofbiz-adapter/types"

/**
 * 渠道库存同步纯规则（Task 6）：可售量聚合、单调版本、回退判定与状态视图。
 * 不依赖数据库/容器/网络。
 */

export interface ChannelSellableComputation {
  mode: "SHARED" | "DEDICATED"
  buffer: number
  remaining: number
  freeToAllocate: number
  qty: number
}

export function computeChannelSellable(
  inventory: ErpChannelInventoryResponse,
  channelMode: string | null | undefined,
  bufferOverride?: number
): ChannelSellableComputation {
  const rawMode = String(inventory?.inventoryModeHint ?? channelMode ?? "SHARED").toUpperCase()
  const mode = rawMode === "DEDICATED" ? "DEDICATED" : "SHARED"
  const buffer =
    bufferOverride !== undefined
      ? bufferOverride
      : inventory.buffer !== undefined && inventory.buffer !== null
        ? Number(inventory.buffer)
        : 0
  let remaining = 0
  let freeToAllocate = 0
  for (const row of inventory.facilities ?? []) {
    remaining += Number(row.allocatedRemaining ?? 0)
    freeToAllocate += Number(row.freeToAllocate ?? 0)
  }
  const qty = resolveSellableQty({
    inventoryMode: mode,
    remaining,
    freeToAllocate,
    buffer,
  })
  return { mode, buffer, remaining, freeToAllocate, qty }
}

/** 成功推送才递增版本；失败不改变已生效版本。 */
export function nextPushVersion(currentVersion: unknown): number {
  const current = Number(currentVersion ?? 0)
  if (!Number.isFinite(current) || current < 0) return 1
  return Math.floor(current) + 1
}

/** 新推送数量小于最近一次成功推送数量时视为回退（需新版本并写审计）。 */
export function isQuantityRollback(previousQty: unknown, nextQty: number): boolean {
  if (previousQty === null || previousQty === undefined || previousQty === "") return false
  const previous = Number(previousQty)
  if (!Number.isFinite(previous)) return false
  return nextQty < previous - 1e-9
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export interface StockSyncStateView {
  id: string
  channelAccountId: string
  variantId: string
  lastPushedQty: number | null
  lastPushedVersion: number
  platformReportedQty: number | null
  status: string
  lastError: string | null
  lastPushedAt: string | number | Date | null
  lastReportedAt: string | number | Date | null
}

export function toStockSyncStateView(record: ChannelStockSyncStateRecord): StockSyncStateView {
  return {
    id: record.id,
    channelAccountId: record.channel_account_id,
    variantId: record.variant_id,
    lastPushedQty: numberOrNull(record.last_pushed_qty),
    lastPushedVersion: Number(record.last_pushed_version ?? 0),
    platformReportedQty: numberOrNull(record.platform_reported_qty),
    status: record.status,
    lastError: record.last_error ?? null,
    lastPushedAt: record.last_pushed_at ?? null,
    lastReportedAt: record.last_reported_at ?? null,
  }
}
