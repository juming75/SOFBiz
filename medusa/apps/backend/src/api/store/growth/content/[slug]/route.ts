import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { contentDetail, type GrowthServiceLike } from "../../../../../lib/growth/types"

/** GET /store/growth/content/[slug] — 仅 PUBLISHED；草稿或不存在统一 404/40413 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const slug = pathParam(req, "slug")
  if (!slug) {
    sendGrowthError(res, 400, 40003, "缺少 slug")
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const content = await service.findContentBySlug(slug, true)
    if (!content) {
      sendGrowthError(res, 404, 40413, `内容不存在或未发布: ${slug}`)
      return
    }
    res.json({ content: contentDetail(content) })
  } catch (error) {
    sendGrowthUnexpected(res, "content.detail", error)
  }
}
