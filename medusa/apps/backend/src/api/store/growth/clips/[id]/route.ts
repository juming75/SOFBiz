import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { clipPublic, type GrowthServiceLike } from "../../../../../lib/growth/types"

/** GET /store/growth/clips/[id] — 仅 PUBLISHED；草稿或不存在统一 404/40414 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  if (!id) {
    sendGrowthError(res, 400, 40003, "缺少切片 ID")
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const clip = await service.findPublishedClip(id)
    if (!clip) {
      sendGrowthError(res, 404, 40414, "切片不存在或未发布")
      return
    }
    res.json({ clip: clipPublic(clip) })
  } catch (error) {
    sendGrowthUnexpected(res, "clips.detail", error)
  }
}
