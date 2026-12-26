import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import {
  bodyObject,
  queryInt,
  queryString,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../lib/growth/http"
import { CLIP_STATUSES, validateClipInput } from "../../../../lib/growth/validation"
import type { GrowthServiceLike } from "../../../../lib/growth/types"

/** GET /admin/growth/clips?status=&live_session_id=&page=&limit= — 管理端切片列表（含 DRAFT） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const status = queryString(req.query.status)
  const liveSessionId = queryString(req.query.live_session_id)
  if (status && !(CLIP_STATUSES as readonly string[]).includes(status)) {
    sendGrowthError(res, 400, 40003, "status 必须为 DRAFT/PUBLISHED")
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const filter: Record<string, unknown> = {}
    if (status) filter.status = status
    if (liveSessionId) filter.live_session_id = liveSessionId
    const [items, count] = await service.listAndCountGrowthClips(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: "DESC" },
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.list", error)
  }
}

/** POST /admin/growth/clips — 创建切片（默认 DRAFT；校验区间/URL/字段） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const validation = validateClipInput(bodyObject(req))
  if (!validation.ok) {
    sendGrowthError(res, 400, 40003, validation.message)
    return
  }
  const input = validation.value
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const clip = await service.createGrowthClips({
      ...input,
      published_at: input.status === "PUBLISHED" ? new Date() : null,
    })
    res.status(201).json({ clip })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.create", error)
  }
}
