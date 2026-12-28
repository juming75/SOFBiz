import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_COST_MODULE } from "../../../../modules/erp-cost"

interface CostModuleLike {
  listErpCostSnapshots(filters?: Record<string, unknown>, config?: Record<string, unknown>): Promise<unknown[]>
}

/**
 * Admin-only 成本快照查询。
 * 不提供 Store API；路由位于 /admin 命名空间，且数据只来自服务端同步模块。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const moduleService = req.scope.resolve(ERP_COST_MODULE) as CostModuleLike
  const query = (req.query ?? {}) as Record<string, unknown>
  const filters: Record<string, unknown> = {}
  for (const key of ["product_id", "variant_id", "ofbiz_product_id", "facility_id", "cost_domain", "source_type"]) {
    const value = query[key]
    if (typeof value === "string" && value.trim()) {
      filters[key] = value.trim()
    }
  }
  const limit = Math.min(Math.max(Number(query.limit ?? 100) || 100, 1), 500)
  const snapshots = await moduleService.listErpCostSnapshots(filters, {
    take: limit,
    order: { synced_at: "DESC" },
  })
  res.json({ cost_snapshots: snapshots, count: Array.isArray(snapshots) ? snapshots.length : 0 })
}
