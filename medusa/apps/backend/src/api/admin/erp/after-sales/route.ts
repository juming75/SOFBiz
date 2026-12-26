import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { queryInt, queryString } from "../../../../lib/live-admin"

interface AfterSalesServiceLike {
  listErpAfterSalesCases(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown[]>
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as AfterSalesServiceLike
  const status = queryString(req.query.status)
  const syncStatus = queryString(req.query.sync_status)
  const type = queryString(req.query.type)
  const orderId = queryString(req.query.order_id)
  const limit = queryInt(req.query.limit, 50, 1, 500)

  const filter: Record<string, unknown> = {}
  if (status) filter.status = status
  if (syncStatus) filter.sync_status = syncStatus
  if (type) filter.type = type
  if (orderId) filter.order_id = orderId

  const items = await service.listErpAfterSalesCases(filter, {
    order: { created_at: "DESC" },
    take: limit,
  })
  res.json({ items, count: items.length })
}
