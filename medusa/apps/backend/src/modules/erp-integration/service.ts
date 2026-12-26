import { MedusaError, MedusaService } from "@medusajs/framework/utils"
import ErpOrderSync from "./models/erp-order-sync"
import ErpAfterSalesCase from "./models/erp-after-sales-case"
import ErpReconciliationReport from "./models/erp-reconciliation-report"
import ErpAdminAuditLog from "./models/erp-admin-audit-log"

export interface RecordOrderSyncInput {
  order_id: string
  channel_order_id: string
  idempotency_key?: string
}

export interface CreateAfterSalesCaseInput {
  order_id: string
  channel_order_id: string
  type: "return" | "refund" | "exchange" | "quality_dispute"
  reason_code?: string | null
  reason?: string | null
  description?: string | null
  items?: Array<Record<string, unknown>>
  requested_amount?: string | null
  currency_code?: string | null
  customer_id?: string | null
  customer_email?: string | null
  idempotency_key: string
  payload?: Record<string, unknown> | null
  status?: string
  sync_status?: "pending" | "synced" | "failed"
}

class ErpIntegrationModuleService extends MedusaService({
  ErpOrderSync,
  ErpAfterSalesCase,
  ErpReconciliationReport,
  ErpAdminAuditLog,
}) {
  async recordOrderSync(input: RecordOrderSyncInput) {
    const idempotencyKey = input.idempotency_key ?? input.channel_order_id
    const [existingByOrder] = await this.listErpOrderSyncs(
      { order_id: input.order_id },
      { take: 1 }
    )
    if (existingByOrder) {
      return { record: existingByOrder, created: false }
    }
    const [existingByIdempotency] = await this.listErpOrderSyncs(
      { idempotency_key: idempotencyKey },
      { take: 1 }
    )
    if (existingByIdempotency) {
      return { record: existingByIdempotency, created: false }
    }
    try {
      const record = await this.createErpOrderSyncs({
        order_id: input.order_id,
        channel_order_id: input.channel_order_id,
        idempotency_key: idempotencyKey,
        status: "pending",
        attempts: 0,
      })
      return { record, created: true }
    } catch (error) {
      // 并发订阅器可能同时通过前置查询并命中 order_id/idempotency_key 唯一约束；
      // 重新读取已由其他调用创建的记录，让上层 in-flight 合并或重试逻辑处理。
      const [raced] = await this.listErpOrderSyncs(
        { order_id: input.order_id },
        { take: 1 }
      )
      if (raced) {
        return { record: raced, created: false }
      }
      const [racedByIdempotency] = await this.listErpOrderSyncs(
        { idempotency_key: idempotencyKey },
        { take: 1 }
      )
      if (racedByIdempotency) {
        return { record: racedByIdempotency, created: false }
      }
      throw error
    }
  }

  async createAfterSalesCase(input: CreateAfterSalesCaseInput) {
    const [existing] = await this.listErpAfterSalesCases(
      { idempotency_key: input.idempotency_key },
      { take: 1 }
    )
    if (existing) {
      if (existing.order_id !== input.order_id) {
        throw new MedusaError(MedusaError.Types.CONFLICT, "idempotency_key 已被其他订单的售后单使用")
      }
      return { record: existing, created: false }
    }

    try {
      const record = await (this as any).createErpAfterSalesCases({
        order_id: input.order_id,
        channel_order_id: input.channel_order_id,
        type: input.type,
        status: input.status ?? "submitted",
        reason_code: input.reason_code ?? null,
        reason: input.reason ?? null,
        description: input.description ?? null,
        items: input.items ?? [],
        requested_amount: input.requested_amount ?? null,
        currency_code: input.currency_code ?? "CNY",
        customer_id: input.customer_id ?? null,
        customer_email: input.customer_email ?? null,
        idempotency_key: input.idempotency_key,
        sync_status: input.sync_status ?? "pending",
        attempts: 0,
        payload: input.payload ?? null,
      })
      return { record, created: true }
    } catch (error) {
      const [raced] = await this.listErpAfterSalesCases(
        { idempotency_key: input.idempotency_key },
        { take: 1 }
      )
      if (raced) {
        if (raced.order_id !== input.order_id) {
          throw new MedusaError(MedusaError.Types.CONFLICT, "idempotency_key 已被其他订单的售后单使用")
        }
        return { record: raced, created: false }
      }
      throw error
    }
  }

  async upsertReconciliationReport(input: {
    report_key: string
    report_date: string
    window_start: Date
    window_end: Date
    scope?: string
    status: "zero_diff" | "has_diff" | "incomplete"
    issue_count: number
    totals: Record<string, unknown>
    summary: Record<string, unknown>
    issues: Array<Record<string, unknown>>
    generated_at?: Date
  }) {
    const [existing] = await this.listErpReconciliationReports(
      { report_key: input.report_key },
      { take: 1 }
    )
    const payload = {
      report_date: input.report_date,
      window_start: input.window_start,
      window_end: input.window_end,
      scope: input.scope ?? "daily",
      status: input.status,
      issue_count: input.issue_count,
      totals: input.totals,
      summary: input.summary,
      issues: input.issues,
      generated_at: input.generated_at ?? new Date(),
    }
    if (existing) {
      const record = await (this as any).updateErpReconciliationReports({
        id: existing.id,
        ...payload,
      })
      return { record, created: false }
    }
    const record = await (this as any).createErpReconciliationReports({
      report_key: input.report_key,
      ...payload,
    })
    return { record, created: true }
  }
}

export default ErpIntegrationModuleService
