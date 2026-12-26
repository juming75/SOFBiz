import type { MedusaContainer } from "@medusajs/framework/types"
import type { MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { SETTLEMENT_MODULE } from "../modules/settlement"
import type { OrderStoreSplitRecord } from "./order-store-splits"
import {
  assertSettlementConfirmable,
  buildSettlementSnapshot,
  buildSettlementStatementKey,
  normalizeSettlementWindow,
  resolveSettlementScope,
  StoreSettlementError,
  type SettlementAfterSalesLike,
  type SettlementSnapshot,
  type SettlementSplitLike,
  type SettlementStatus,
} from "./store-settlement"

/**
 * M3-S1 按店周期结算应用服务：批量读取 split/售后/订单，调用纯函数内核生成快照，
 * 并通过唯一键、版本条件更新和数据库排他约束保证幂等与并发安全。
 */

export interface SettlementStatementRecord {
  id: string
  statement_key: string
  store_code: string
  period_start: Date | string
  period_end: Date | string
  currency_code: string
  gross_amount: unknown
  commission_amount: unknown
  refund_amount: unknown
  payable_amount: unknown
  status: SettlementStatus | string
  source_split_ids?: string[] | null
  line_count?: number | null
  order_count?: number | null
  version?: number | null
  snapshot?: SettlementSnapshot | Record<string, unknown> | null
  created_by?: string | null
  confirmed_by?: string | null
  confirmed_at?: Date | string | null
  metadata?: Record<string, unknown> | null
  created_at?: Date | string | null
  updated_at?: Date | string | null
}

interface SettlementModuleService {
  listOrderStoreSplits(
    filters?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<OrderStoreSplitRecord[]>
  listSettlementStatements(
    filters?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<SettlementStatementRecord[]>
  listAndCountSettlementStatements?: (
    filters?: Record<string, unknown>,
    config?: Record<string, unknown>
  ) => Promise<[SettlementStatementRecord[], number]>
  retrieveSettlementStatement(
    id: string,
    config?: Record<string, unknown>
  ): Promise<SettlementStatementRecord>
  createSettlementStatements(data: Record<string, unknown>): Promise<SettlementStatementRecord>
  updateSettlementStatements(data: Record<string, unknown>): Promise<SettlementStatementRecord>
}

interface AfterSalesCaseService {
  listErpAfterSalesCases(
    filters?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<Array<Record<string, unknown>>>
}

interface GraphQueryService {
  graph(input: {
    entity: string
    fields: string[]
    filters?: Record<string, unknown>
  }): Promise<{ data: Array<Record<string, unknown>> }>
}

interface ConditionalUpdateQuery {
  update(data: Record<string, unknown>): Promise<number>
}

interface ConditionalUpdateTable {
  where(criteria: Record<string, unknown>): ConditionalUpdateQuery
}

interface ConditionalUpdateConnection {
  (tableName: string): ConditionalUpdateTable
}

export interface GenerateStoreSettlementInput {
  storeCode: string
  periodStart: string | Date
  periodEnd: string | Date
  currencyCode?: string | null
  regenerate?: boolean
  actorId?: string | null
}

export interface GenerateStoreSettlementResult {
  statement: SettlementStatementRecord
  created: boolean
  reused: boolean
  regenerated: boolean
}

export interface ConfirmStoreSettlementInput {
  id: string
  expectedVersion?: number | null
  acknowledgeNegative?: boolean
  actorId?: string | null
}

export interface ConfirmStoreSettlementResult {
  statement: SettlementStatementRecord
  confirmed: boolean
  reused: boolean
}

function settlementService(container: MedusaContainer): SettlementModuleService {
  return container.resolve(SETTLEMENT_MODULE) as SettlementModuleService
}

function asAmountInput(value: unknown): string | number | bigint | null {
  if (value === null || value === undefined) return null
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return value
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>
    if (typeof record.value === "string" || typeof record.value === "number") {
      return record.value
    }
    if (typeof record.numeric === "string" || typeof record.numeric === "number") {
      return record.numeric
    }
    if (typeof record.toString === "function") {
      const text = record.toString()
      return text === "[object Object]" ? null : text
    }
  }
  return null
}

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

async function listOrdersByIds(
  query: GraphQueryService,
  orderIds: string[]
): Promise<Map<string, Record<string, unknown>>> {
  const orderMap = new Map<string, Record<string, unknown>>()
  const uniqueIds = [...new Set(orderIds.filter(Boolean))]

  for (const ids of chunk(uniqueIds, 200)) {
    let rows: Array<Record<string, unknown>> = []
    try {
      const result = await query.graph({
        entity: "order",
        fields: ["id", "display_id", "created_at", "currency_code"],
        filters: { id: ids },
      })
      rows = result.data ?? []
    } catch {
      // 不同 Medusa Remote Query 版本对数组 filter 的操作符支持略有差异；显式 $in 作为兜底。
      const result = await query.graph({
        entity: "order",
        fields: ["id", "display_id", "created_at", "currency_code"],
        filters: { id: { $in: ids } },
      })
      rows = result.data ?? []
    }

    for (const order of rows) {
      if (typeof order.id === "string") orderMap.set(order.id, order)
    }
  }

  return orderMap
}

async function buildSnapshotFromDatabase(
  container: MedusaContainer,
  input: {
    storeCode: string
    currencyCode?: string | null
    periodStart: string | Date
    periodEnd: string | Date
  }
): Promise<SettlementSnapshot> {
  const scope = resolveSettlementScope(input.storeCode, input.currencyCode)
  const window = normalizeSettlementWindow({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  })

  const settlement = settlementService(container)
  const integration = container.resolve(ERP_INTEGRATION_MODULE) as AfterSalesCaseService
  const query = container.resolve(ContainerRegistrationKeys.QUERY) as GraphQueryService

  const splitRecords = await settlement.listOrderStoreSplits(
    { store_code: scope.storeCode },
    { order: { created_at: "ASC" }, take: 10000 }
  ) as OrderStoreSplitRecord[]

  const refundRecords = await integration.listErpAfterSalesCases(
    { status: "refunded" },
    { order: { created_at: "ASC" }, take: 10000 }
  )

  const orderMap = await listOrdersByIds(query, [
    ...splitRecords.map((split) => split.order_id),
    ...refundRecords
      .map((record) => record.order_id)
      .filter((orderId): orderId is string => typeof orderId === "string" && orderId.length > 0),
  ])

  const splits: SettlementSplitLike[] = splitRecords.map((split) => {
    const order = orderMap.get(split.order_id) ?? null
    return {
      id: split.id,
      split_key: split.split_key,
      order_id: split.order_id,
      store_code: split.store_code,
      currency_code: split.currency_code,
      gross_amount: asAmountInput(split.gross_amount) ?? "",
      commission_amount: asAmountInput(split.commission_amount) ?? "0",
      payable_amount: asAmountInput(split.payable_amount) ?? "",
      sync_status: split.sync_status,
      channel_order_id: split.channel_order_id ?? null,
      ofbiz_order_id: split.ofbiz_order_id ?? null,
      created_at: split.created_at ?? null,
      order_created_at: order?.created_at as string | Date | null ?? null,
      order_exists: Boolean(order),
      order: order
        ? {
            id: order.id as string,
            display_id: order.display_id as string | number | null,
            created_at: order.created_at as string | Date,
            currency_code: order.currency_code as string | null,
          }
        : null,
    }
  })

  const afterSalesCases: SettlementAfterSalesLike[] = refundRecords.map((record) => {
    const refundOrderId = (record.order_id as string | null | undefined) ?? null
    const refundOrder = refundOrderId ? orderMap.get(refundOrderId) ?? null : null
    return {
      id: String(record.id),
      order_id: refundOrderId,
      status: String(record.status ?? "refunded"),
      requested_amount: asAmountInput(record.requested_amount),
      currency_code: (record.currency_code as string | null | undefined) ?? null,
      order_created_at: (refundOrder?.created_at as string | Date | null | undefined) ?? null,
      order: refundOrder
        ? {
            id: refundOrder.id as string,
            display_id: refundOrder.display_id as string | number | null,
            created_at: refundOrder.created_at as string | Date,
            currency_code: refundOrder.currency_code as string | null,
          }
        : null,
      payload: (record.payload as SettlementAfterSalesLike["payload"]) ?? null,
    }
  })

  return buildSettlementSnapshot({
    storeCode: scope.storeCode,
    currencyCode: scope.currencyCode,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
    splits,
    afterSalesCases,
  })
}

function persistenceFieldsFromSnapshot(snapshot: SettlementSnapshot): Record<string, unknown> {
  return {
    store_code: snapshot.store_code,
    period_start: snapshot.period_start,
    period_end: snapshot.period_end,
    currency_code: snapshot.currency_code,
    gross_amount: snapshot.totals.gross_amount,
    commission_amount: snapshot.totals.commission_amount,
    refund_amount: snapshot.totals.refund_amount,
    payable_amount: snapshot.totals.payable_amount,
    source_split_ids: snapshot.source_split_ids,
    line_count: snapshot.counts.included_split_count,
    order_count: snapshot.counts.included_order_count,
    snapshot,
  }
}

export async function listStoreSettlements(
  container: MedusaContainer,
  filters: {
    storeCode?: string | null
    status?: string | null
    currencyCode?: string | null
    limit?: number | null
    offset?: number | null
  }
): Promise<{ items: SettlementStatementRecord[]; count: number; limit: number; offset: number }> {
  const moduleService = settlementService(container)
  const where: Record<string, unknown> = {}

  if (filters.storeCode) {
    const scope = resolveSettlementScope(filters.storeCode, filters.currencyCode)
    where.store_code = scope.storeCode
    where.currency_code = scope.currencyCode
  } else if (filters.currencyCode) {
    where.currency_code = filters.currencyCode.trim().toUpperCase()
  }

  if (filters.status) {
    const status = filters.status.trim()
    if (status !== "draft" && status !== "confirmed") {
      throw new StoreSettlementError(42216, "status 仅支持 draft 或 confirmed", { status })
    }
    where.status = status
  }

  const limit = Math.min(Math.max(Number(filters.limit ?? 50) || 50, 1), 100)
  const offset = Math.max(Number(filters.offset ?? 0) || 0, 0)
  const config = {
    order: { period_start: "DESC", created_at: "DESC" },
    take: limit,
    skip: offset,
  }

  if (typeof moduleService.listAndCountSettlementStatements === "function") {
    const [items, count] = await moduleService.listAndCountSettlementStatements(where, config)
    return { items, count, limit, offset }
  }

  const items = await moduleService.listSettlementStatements(where, config)
  return { items, count: items.length, limit, offset }
}

export async function getStoreSettlement(
  container: MedusaContainer,
  id: string
): Promise<SettlementStatementRecord> {
  try {
    return await settlementService(container).retrieveSettlementStatement(id)
  } catch {
    throw new StoreSettlementError(40410, `结算单不存在: ${id}`)
  }
}

export async function generateStoreSettlement(
  container: MedusaContainer,
  input: GenerateStoreSettlementInput
): Promise<GenerateStoreSettlementResult> {
  const scope = resolveSettlementScope(input.storeCode, input.currencyCode)
  const window = normalizeSettlementWindow({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  })
  const statementKey = buildSettlementStatementKey({
    storeCode: scope.storeCode,
    currencyCode: scope.currencyCode,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
  })

  const moduleService = settlementService(container)
  const existing = (await moduleService.listSettlementStatements(
    { statement_key: statementKey },
    { take: 1 }
  ))[0]

  if (existing) {
    if (existing.status === "confirmed") {
      if (input.regenerate === true) {
        throw new StoreSettlementError(
          40904,
          "confirmed 结算单已冻结，不能重算；如需更正请新增后续调整单",
          { reason: "confirmed_frozen", settlement_id: existing.id }
        )
      }
      return { statement: existing, created: false, reused: true, regenerated: false }
    }

    if (input.regenerate !== true) {
      return { statement: existing, created: false, reused: true, regenerated: false }
    }

    const snapshot = await buildSnapshotFromDatabase(container, input)
    const expectedVersion = Number(existing.version ?? 1)
    const pgConnection = container.resolve(
      ContainerRegistrationKeys.PG_CONNECTION
    ) as ConditionalUpdateConnection
    const persistenceFields = persistenceFieldsFromSnapshot(snapshot)
    const affected = await pgConnection("settlement_statement")
      .where({
        id: existing.id,
        version: expectedVersion,
        status: "draft",
        deleted_at: null,
      })
      .update({
        ...persistenceFields,
        source_split_ids: JSON.stringify(persistenceFields.source_split_ids ?? []),
        snapshot: JSON.stringify(persistenceFields.snapshot ?? null),
        version: expectedVersion + 1,
        metadata: JSON.stringify({
          ...(existing.metadata ?? {}),
          last_regenerated_at: new Date().toISOString(),
          regenerated_by: input.actorId ?? null,
        }),
        updated_at: new Date(),
      })

    if (affected !== 1) {
      const refreshed = await getStoreSettlement(container, existing.id)
      if (refreshed.status === "confirmed") {
        throw new StoreSettlementError(
          40904,
          "confirmed 结算单已冻结，不能重算；如需更正请新增后续调整单",
          { reason: "confirmed_frozen", settlement_id: refreshed.id }
        )
      }
      throw new StoreSettlementError(
        40904,
        "结算单重算失败：版本或状态已被其他操作更新，请刷新后重试",
        {
          reason: "optimistic_lock_conflict",
          expected_version: expectedVersion,
          current_version: Number(refreshed.version ?? 1),
          current_status: refreshed.status,
        }
      )
    }

    const updated = await getStoreSettlement(container, existing.id)
    return { statement: updated, created: false, reused: false, regenerated: true }
  }

  const snapshot = await buildSnapshotFromDatabase(container, input)
  try {
    const created = await moduleService.createSettlementStatements({
      statement_key: statementKey,
      ...persistenceFieldsFromSnapshot(snapshot),
      status: "draft",
      version: 1,
      created_by: input.actorId ?? null,
      metadata: {
        schema_version: snapshot.schema_version,
        generated_by: "m3-s1",
      },
    })
    return { statement: created, created: true, reused: false, regenerated: false }
  } catch (error) {
    const raced = (await moduleService.listSettlementStatements(
      { statement_key: statementKey },
      { take: 1 }
    ))[0]
    if (raced) {
      return { statement: raced, created: false, reused: true, regenerated: false }
    }
    throw error
  }
}

export async function confirmStoreSettlement(
  container: MedusaContainer,
  input: ConfirmStoreSettlementInput
): Promise<ConfirmStoreSettlementResult> {
  const moduleService = settlementService(container)
  const current = await getStoreSettlement(container, input.id)

  if (current.status === "confirmed") {
    return { statement: current, confirmed: true, reused: true }
  }
  if (current.status !== "draft") {
    throw new StoreSettlementError(
      40904,
      `只有 draft 结算单可以确认，当前状态为 ${String(current.status)}`,
      { reason: "settlement_not_draft", current_status: current.status }
    )
  }

  const snapshot = current.snapshot as SettlementSnapshot | null | undefined
  if (!snapshot || snapshot.schema_version !== "m3-s1-v1" || !snapshot.totals) {
    throw new StoreSettlementError(
      40904,
      "结算单缺少 M3-S1 快照，请先以 regenerate=true 重算后再确认",
      { reason: "snapshot_missing" }
    )
  }

  const confirmedPeriods = await moduleService.listSettlementStatements(
    {
      store_code: current.store_code,
      currency_code: current.currency_code,
      status: "confirmed",
    },
    { take: 10000 }
  )

  assertSettlementConfirmable({
    status: current.status,
    version: Number(current.version ?? 1),
    expectedVersion: input.expectedVersion,
    blockingIssueCount: snapshot.counts.blocking_issue_count,
    payableMinor: snapshot.totals.payable_minor,
    currencyCode: current.currency_code,
    acknowledgeNegative: input.acknowledgeNegative,
    periodStart: current.period_start,
    periodEnd: current.period_end,
    existingConfirmedPeriods: confirmedPeriods
      .filter((item) => item.id !== current.id)
      .map((item) => ({
        id: item.id,
        status: item.status,
        period_start: item.period_start,
        period_end: item.period_end,
      })),
  })

  const pgConnection = container.resolve(
    ContainerRegistrationKeys.PG_CONNECTION
  ) as ConditionalUpdateConnection
  const expectedVersion = Number(current.version ?? 1)
  let affected = 0
  try {
    affected = await pgConnection("settlement_statement")
      .where({
        id: current.id,
        version: expectedVersion,
        status: "draft",
        deleted_at: null,
      })
      .update({
        status: "confirmed",
        version: expectedVersion + 1,
        confirmed_by: input.actorId ?? current.confirmed_by ?? "unknown-admin",
        confirmed_at: new Date(),
        updated_at: new Date(),
      })
  } catch (error) {
    const pgCode = (error as { code?: string } | null)?.code
    if (pgCode === "23P01") {
      throw new StoreSettlementError(
        40905,
        "同店铺、同币种已存在时间区间重叠的 confirmed 结算单，不能重复确认",
        { reason: "confirmed_period_overlap_db_constraint" }
      )
    }
    throw error
  }

  if (affected !== 1) {
    const refreshed = await getStoreSettlement(container, input.id)
    if (refreshed.status === "confirmed") {
      return { statement: refreshed, confirmed: true, reused: true }
    }
    throw new StoreSettlementError(
      40904,
      "结算单确认失败：版本或状态已被其他操作更新，请刷新后重试",
      {
        reason: "optimistic_lock_conflict",
        expected_version: Number(current.version ?? 1),
        current_version: Number(refreshed.version ?? 1),
        current_status: refreshed.status,
      }
    )
  }

  const statement = await getStoreSettlement(container, input.id)
  return { statement, confirmed: true, reused: false }
}

/** 将结算领域错误映射为统一 Admin 错误响应；未知错误返回 false 由路由收敛为 50001。 */
export function sendStoreSettlementError(res: MedusaResponse, error: unknown): boolean {
  if (!(error instanceof StoreSettlementError)) return false
  res.status(error.httpStatus).json({
    code: error.code,
    message: error.message,
    ...(error.details ? { details: error.details } : {}),
  })
  return true
}
