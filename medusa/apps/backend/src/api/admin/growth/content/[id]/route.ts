import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import {
  bodyObject,
  pathParam,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../../lib/growth/http"
import { validateContentInput } from "../../../../../lib/growth/validation"
import type { GrowthContentRecord, GrowthServiceLike } from "../../../../../lib/growth/types"

function serialize(record: GrowthContentRecord) {
  return {
    id: record.id,
    slug: record.slug,
    type: record.type,
    title: record.title,
    excerpt: record.excerpt,
    body: record.body,
    status: record.status,
    seo_title: record.seo_title,
    seo_description: record.seo_description,
    keywords: record.keywords,
    related_product_ids: record.related_product_ids,
    faq: record.faq,
    published_at: record.published_at,
    created_at: record.created_at,
    updated_at: record.updated_at,
  }
}

async function findById(service: GrowthServiceLike, id: string) {
  const [record] = await service.listGrowthContents({ id }, { take: 1 })
  return record ?? null
}

/** GET /admin/growth/content/[id] */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const content = await findById(service, id)
    if (!content) {
      sendGrowthError(res, 404, 40413, "内容不存在")
      return
    }
    res.json({ content: serialize(content) })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.content.detail", error)
  }
}

/** PUT /admin/growth/content/[id] — 合并现有记录后完整校验 */
export const PUT = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const body = bodyObject(req)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const existing = await findById(service, id)
    if (!existing) {
      sendGrowthError(res, 404, 40413, "内容不存在")
      return
    }
    const pick = <K extends keyof GrowthContentRecord>(key: K) =>
      Object.prototype.hasOwnProperty.call(body, key) ? body[key] : existing[key]
    const merged = {
      slug: pick("slug"),
      type: pick("type"),
      title: pick("title"),
      excerpt: pick("excerpt"),
      body: pick("body"),
      status: pick("status"),
      seo_title: pick("seo_title"),
      seo_description: pick("seo_description"),
      keywords: pick("keywords"),
      related_product_ids: pick("related_product_ids"),
      faq: pick("faq"),
    }
    const validation = validateContentInput(merged)
    if (!validation.ok) {
      sendGrowthError(res, 400, 40003, validation.message)
      return
    }
    const input = validation.value
    if (input.slug !== existing.slug) {
      const conflict = await service.findContentBySlug(input.slug, false)
      if (conflict && conflict.id !== id) {
        sendGrowthError(res, 409, 40907, `slug 已被占用: ${input.slug}`)
        return
      }
    }
    let publishedAt: Date | string | null = existing.published_at
    if (input.status === "PUBLISHED" && !publishedAt) publishedAt = new Date()
    if (input.status === "DRAFT") publishedAt = null
    const content = await service.updateGrowthContents({ id, ...input, published_at: publishedAt })
    res.json({ content: serialize(content) })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/duplicate key|unique/i.test(message)) {
      sendGrowthError(res, 409, 40907, "slug 已被占用")
      return
    }
    sendGrowthUnexpected(res, "admin.content.update", error)
  }
}

/** DELETE /admin/growth/content/[id] — 软删除 */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const existing = await findById(service, id)
    if (!existing) {
      sendGrowthError(res, 404, 40413, "内容不存在")
      return
    }
    await service.deleteGrowthContents(id)
    res.json({ deleted: true })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.content.delete", error)
  }
}
