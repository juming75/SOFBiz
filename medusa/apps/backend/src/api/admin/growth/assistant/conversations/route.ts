import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import {
  queryInt,
  queryString,
  sendGrowthUnexpected,
} from "../../../../../lib/growth/http"
import type { GrowthServiceLike } from "../../../../../lib/growth/types"

/** GET /admin/growth/assistant/conversations?visitor_id=&page=&limit= — 会话摘要列表（不返回密钥/内部配置） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const visitorId = queryString(req.query.visitor_id)
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const { items, count } = await service.summarizeConversations({
      visitor_id: visitorId,
      page,
      limit,
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.assistant.conversations", error)
  }
}
