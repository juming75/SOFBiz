import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { ensureOfbizOrderExists } from "../../../../lib/erp-order-sync"
import { queryInt, queryString } from "../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../lib/erp-admin-audit"
import { SETTLEMENT_MODULE } from "../../../../modules/settlement"
import type { OrderStoreSplitRecord } from "../../../../lib/order-store-splits"

interface OrderSyncRecord {
  id: string
  order_id: string
  status: string
}

interface OrderSyncServiceLike {
  listErpOrderSyncs(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<OrderSyncRecord[]>
  retrieveErpOrderSync(id: string): Promise<OrderSyncRecord>
}

interface SettlementServiceLike {
  listOrderStoreSplits(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<OrderStoreSplitRecord[]>
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as OrderSyncServiceLike
  const status = queryString(req.query.status)
  const orderId = queryString(req.query.order_id)
  const limit = queryInt(req.query.limit, 50, 1, 500)
  const filter: Record<string, unknown> = {}
  if (status) filter.status = status
  if (orderId) filter.order_id = orderId

  const items = await service.listErpOrderSyncs(filter, {
    order: { created_at: "DESC" },
    take: limit,
  })
  const settlement = req.scope.resolve(SETTLEMENT_MODULE) as SettlementServiceLike
  const itemsWithSplits = await Promise.all(
    items.map(async (item) => {
      const splits = await settlement.listOrderStoreSplits(
        { order_id: item.order_id },
        { order: { created_at: "ASC" }, take: 100 }
      )
      return { ...item, splits }
    })
  )
  res.json({ items: itemsWithSplits, count: itemsWithSplits.length })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const action = typeof body.action === "string" ? body.action : "retry"
  if (action !== "retry") {
    res.status(400).json({ code: 40001, message: "仅支持 action=retry" })
    return
  }

  const id = typeof body.id === "string" ? body.id : ""
  const orderId = typeof body.order_id === "string" ? body.order_id : ""
  if (!id && !orderId) {
    await recordErpAdminAudit(req, {
      action: "order_sync.retry",
      targetType: "erp_order_sync",
      result: "failure",
      statusCode: 400,
      detail: { reason: "missing_id_or_order_id" },
    })
    res.status(400).json({ code: 40001, message: "缺少 id 或 order_id" })
    return
  }

  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as OrderSyncServiceLike
  const record = id
    ? await service.retrieveErpOrderSync(id)
    : (await service.listErpOrderSyncs({ order_id: orderId }, { take: 1 }))[0]
  if (!record) {
    await recordErpAdminAudit(req, {
      action: "order_sync.retry",
      targetType: "erp_order_sync",
      targetId: id || orderId,
      result: "failure",
      statusCode: 404,
      detail: { orderId: orderId || null },
    })
    res.status(404).json({ code: 40401, message: "订单同步记录不存在" })
    return
  }

  try {
    const result = await ensureOfbizOrderExists(req.scope, record.order_id)
    await recordErpAdminAudit(req, {
      action: "order_sync.retry",
      targetType: "erp_order_sync",
      targetId: record.id,
      result: "success",
      statusCode: 200,
      detail: { medusaOrderId: record.order_id, reused: (result as { reused?: boolean })?.reused ?? null },
    })
    res.json({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "order_sync.retry",
      targetType: "erp_order_sync",
      targetId: record.id,
      result: "failure",
      statusCode: 502,
      detail: { medusaOrderId: record.order_id, error: message.slice(0, 500) },
    })
    res.status(502).json({
      code: 50202,
      message,
    })
  }
}
