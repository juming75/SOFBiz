import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import {
  bodyObject,
  pathParam,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../../lib/growth/http"
import { validateClipInput } from "../../../../../lib/growth/validation"
import type { GrowthClipRecord, GrowthServiceLike } from "../../../../../lib/growth/types"

async function findById(service: GrowthServiceLike, id: string) {
  const [record] = await service.listGrowthClips({ id }, { take: 1 })
  return record ?? null
}

/** GET /admin/growth/clips/[id] */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const clip = await findById(service, id)
    if (!clip) {
      sendGrowthError(res, 404, 40414, "切片不存在")
      return
    }
    res.json({ clip })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.detail", error)
  }
}

/** PUT /admin/growth/clips/[id] — 合并现有记录后重新校验区间/URL */
export const PUT = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const body = bodyObject(req)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const existing = await findById(service, id)
    if (!existing) {
      sendGrowthError(res, 404, 40414, "切片不存在")
      return
    }
    const pick = <K extends keyof GrowthClipRecord>(key: K) =>
      Object.prototype.hasOwnProperty.call(body, key) ? body[key] : existing[key]
    const validation = validateClipInput({
      live_session_id: pick("live_session_id"),
      title: pick("title"),
      caption: pick("caption"),
      hashtags: pick("hashtags"),
      start_sec: pick("start_sec"),
      end_sec: pick("end_sec"),
      recording_url: pick("recording_url"),
      cover_url: pick("cover_url"),
      platforms: pick("platforms"),
      product_ids: pick("product_ids"),
      status: pick("status"),
    })
    if (!validation.ok) {
      sendGrowthError(res, 400, 40003, validation.message)
      return
    }
    const input = validation.value
    let publishedAt: Date | string | null = existing.published_at
    if (input.status === "PUBLISHED" && !publishedAt) publishedAt = new Date()
    if (input.status === "DRAFT") publishedAt = null
    const clip = await service.updateGrowthClips({ id, ...input, published_at: publishedAt })
    res.json({ clip })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.update", error)
  }
}

/** DELETE /admin/growth/clips/[id] — 软删除 */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const existing = await findById(service, id)
    if (!existing) {
      sendGrowthError(res, 404, 40414, "切片不存在")
      return
    }
    await service.deleteGrowthClips(id)
    res.json({ deleted: true })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.clips.delete", error)
  }
}
