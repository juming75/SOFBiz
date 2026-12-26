import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../../modules/growth"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import type { GrowthServiceLike } from "../../../../../../lib/growth/types"

/** POST /admin/growth/clips/[id]/unpublish — 下架回 DRAFT */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const [existing] = await service.listGrowthClips({ id }, { take: 1 })
    if (!existing) {
      sendGrowthError(res, 404, 40414, "切片不存在")
      return
    }
    const clip = await service.updateGrowthClips({ id, status: "DRAFT", published_at: null })
    res.json({ clip })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.unpublish", error)
  }
}
