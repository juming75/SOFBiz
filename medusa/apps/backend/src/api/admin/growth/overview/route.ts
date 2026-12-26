import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { LIVE_ATTRIBUTION_MODULE } from "../../../../modules/live-attribution"
import { queryInt, sendGrowthUnexpected } from "../../../../lib/growth/http"
import type { GrowthServiceLike } from "../../../../lib/growth/types"

interface LiveAttributionLike {
  listLiveOrderAttributions(
    filter: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<Array<{ status: string }>>
}

/** GET /admin/growth/overview?days=7 — 增长概览（事件/RFQ/内容/助手/切片/UTM Top，只读关联直播归因） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const days = queryInt(req.query.days, 7, 1, 90)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const overview = await service.buildGrowthOverview(days)
    try {
      const liveService = req.scope.resolve(LIVE_ATTRIBUTION_MODULE) as unknown as LiveAttributionLike
      const rows = await liveService.listLiveOrderAttributions({}, { take: 5000 })
      const byStatus: Record<string, number> = {}
      for (const row of rows) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
      overview.liveAttribution = { total: rows.length, byStatus }
    } catch {
      // 直播归因只读关联失败不影响增长概览主数据
    }
    res.json(overview)
  } catch (error) {
    sendGrowthUnexpected(res, "admin.overview", error)
  }
}
