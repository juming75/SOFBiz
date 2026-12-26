import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { queryInt, queryString, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { clipPublic, type GrowthServiceLike } from "../../../../lib/growth/types"

/** GET /store/growth/clips?live_session_id=&page=&limit= — 仅返回 PUBLISHED 切片 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveSessionId = queryString(req.query.live_session_id)
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 12, 1, 24)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const { items, count } = await service.listPublishedClips({
      live_session_id: liveSessionId,
      page,
      limit,
    })
    res.json({ items: items.map(clipPublic), count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "clips.list", error)
  }
}
