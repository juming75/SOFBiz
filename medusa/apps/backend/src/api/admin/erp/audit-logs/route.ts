import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { queryInt, queryString } from "../../../../lib/live-admin"

interface AuditLogServiceLike {
  listErpAdminAuditLogs(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown[]>
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as AuditLogServiceLike
  const action = queryString(req.query.action)
  const actorId = queryString(req.query.actor_id)
  const targetType = queryString(req.query.target_type)
  const targetId = queryString(req.query.target_id)
  const limit = queryInt(req.query.limit, 50, 1, 200)

  const filter: Record<string, unknown> = {}
  if (action) filter.action = action
  if (actorId) filter.actor_id = actorId
  if (targetType) filter.target_type = targetType
  if (targetId) filter.target_id = targetId

  const items = await service.listErpAdminAuditLogs(filter, {
    order: { created_at: "DESC" },
    take: limit,
  })
  res.json({ items, count: items.length })
}
