import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { CONTENT_TYPES } from "../../../../lib/growth/validation"
import { queryInt, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { contentSummary, type GrowthServiceLike } from "../../../../lib/growth/types"

/** GET /store/growth/content?type=&page=&limit= — 仅返回 PUBLISHED 内容 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const type = queryString(req.query.type)
  if (type && !(CONTENT_TYPES as readonly string[]).includes(type)) {
    sendGrowthError(res, 400, 40003, "type 必须为 GUIDE/CASE/FAQ")
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 12, 1, 24)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const { items, count } = await service.listPublishedContents({ type, page, limit })
    res.json({ items: items.map(contentSummary), count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "content.list", error)
  }
}
