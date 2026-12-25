import { MedusaService } from "@medusajs/framework/utils"
import LiveOrderAttribution from "./models/live-order-attribution"

export interface RecordAttributionInput {
  order_id: string
  cart_id?: string | null
  live_session_id: string
  live_room_id?: string | null
  anchor_type?: string
  payload?: Record<string, unknown> | null
}

/**
 * 直播订单归因模块：只负责归因记录自身的幂等登记与状态流转；
 * 回写 OFBiz / 对账补偿由订阅器与管理端路由编排（跨模块只经容器解析，不直接互调）。
 */
class LiveAttributionModuleService extends MedusaService({
  LiveOrderAttribution,
}) {
  /** 幂等登记：同一订单已有归因记录时返回首次记录（不覆盖），保证一单只归因一次 */
  async recordAttribution(input: RecordAttributionInput) {
    const [existing] = await this.listLiveOrderAttributions(
      { order_id: input.order_id },
      { take: 1 }
    )
    if (existing) {
      return { record: existing, created: false }
    }
    const record = await this.createLiveOrderAttributions({
      order_id: input.order_id,
      cart_id: input.cart_id ?? null,
      live_session_id: input.live_session_id,
      live_room_id: input.live_room_id ?? null,
      anchor_type: (input.anchor_type ?? "ROBOT").toUpperCase(),
      status: "pending",
      payload: input.payload ?? null,
    })
    return { record, created: true }
  }

  /** 按场次/状态汇总（管理端看板用） */
  async summarize(filter: { live_session_id?: string; status?: string } = {}) {
    const where: Record<string, unknown> = {}
    if (filter.live_session_id) where.live_session_id = filter.live_session_id
    if (filter.status) where.status = filter.status
    const rows = await this.listLiveOrderAttributions(where, { take: 5000 })
    const bySession: Record<string, { total: number; synced: number; failed: number; pending: number }> = {}
    const byStatus: Record<string, number> = { pending: 0, synced: 0, failed: 0 }
    for (const row of rows) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
      const bucket = (bySession[row.live_session_id] ??= { total: 0, synced: 0, failed: 0, pending: 0 })
      bucket.total += 1
      bucket[row.status as "synced" | "failed" | "pending"] += 1
    }
    return { total: rows.length, byStatus, bySession }
  }
}

export default LiveAttributionModuleService
