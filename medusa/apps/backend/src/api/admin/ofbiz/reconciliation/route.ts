import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"

interface StatusEvent {
  id: string
  channel_order_id: string
  ofbiz_order_id: string
  status: string
  occurred_at: Date
  received_at: Date
}

interface AdapterLike {
  listOfbizOrderStatusEvents(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<StatusEvent[]>
}

/**
 * 对账报表（M4 缺口修复）：核对窗口期内 Medusa 订单与 OFBiz 回传事件的一致性。
 *
 * GET /admin/ofbiz/reconciliation?days=30&limit=500
 * 差异分类：
 * - missing_writeback: 订单缺少 metadata.ofbiz_order_id（ERP 受理结果未回写）
 * - status_mismatch:  最新事件状态与订单 metadata.ofbiz_status 不一致（回调未生效）
 * - orphan_event:     事件找不到对应本地订单（回调 404 但事件已入库）
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365)
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 2000)
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const orderModule = req.scope.resolve(Modules.ORDER)
  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike

  const orders: any[] = await orderModule.listOrders(
    { created_at: { $gte: since.toISOString() } },
    { take: limit }
  )
  const events = await adapter.listOfbizOrderStatusEvents(
    { received_at: { $gte: since } },
    { order: { received_at: "DESC" as const }, take: 5000 }
  )

  const latestEventByOrder = new Map<string, StatusEvent>()
  for (const event of events) {
    // 查询按 received_at 降序，首次出现即最新事件
    if (!latestEventByOrder.has(event.channel_order_id)) {
      latestEventByOrder.set(event.channel_order_id, event)
    }
  }

  const orderIds = new Set(orders.map((order) => order.id))
  const issues: Array<Record<string, unknown>> = []

  for (const order of orders) {
    const metadata = (order.metadata ?? {}) as Record<string, unknown>
    const latest = latestEventByOrder.get(order.id)
    if (!metadata.ofbiz_order_id) {
      issues.push({
        type: "missing_writeback",
        order_id: order.id,
        detail: "订单缺少 ofbiz_order_id，ERP 受理结果未回写",
      })
      continue
    }
    if (latest && metadata.ofbiz_status && metadata.ofbiz_status !== latest.status) {
      issues.push({
        type: "status_mismatch",
        order_id: order.id,
        ofbiz_order_id: metadata.ofbiz_order_id,
        local_status: metadata.ofbiz_status,
        erp_status: latest.status,
        event_id: latest.id,
        detail: "最新 ERP 状态与本地 metadata 不一致，回调可能未生效",
      })
    }
  }

  for (const eventId of latestEventByOrder.keys()) {
    if (!orderIds.has(eventId)) {
      issues.push({
        type: "orphan_event",
        order_id: eventId,
        detail: "收到状态事件但本地无对应订单（回调时 404）",
      })
    }
  }

  const summary = issues.reduce<Record<string, number>>((acc, issue) => {
    acc[issue.type as string] = (acc[issue.type as string] ?? 0) + 1
    return acc
  }, {})

  res.json({
    generated_at: new Date().toISOString(),
    window: { days, since: since.toISOString() },
    totals: {
      orders: orders.length,
      events: events.length,
      issues: issues.length,
    },
    summary,
    issues,
  })
}
