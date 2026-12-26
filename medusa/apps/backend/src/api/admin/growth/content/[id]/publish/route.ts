import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../../modules/growth"
import { pathParam, sendGrowthError, sendGrowthUnexpected } from "../../../../../../lib/growth/http"
import type { GrowthServiceLike } from "../../../../../../lib/growth/types"

/** POST /admin/growth/content/[id]/publish — 幂等发布（已发布保持原 published_at） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const [existing] = await service.listGrowthContents({ id }, { take: 1 })
    if (!existing) {
      sendGrowthError(res, 404, 40413, "内容不存在")
      return
    }
    const content = await service.updateGrowthContents({
      id,
      status: "PUBLISHED",
      published_at: existing.published_at ?? new Date(),
    })
    res.json({ content })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.content.publish", error)
  }
}
