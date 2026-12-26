import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import {
  bodyObject,
  queryInt,
  queryString,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../lib/growth/http"
import { validateContentInput, CONTENT_TYPES, CONTENT_STATUSES } from "../../../../lib/growth/validation"
import type { GrowthContentRecord, GrowthServiceLike } from "../../../../lib/growth/types"

function serializeAdminContent(record: GrowthContentRecord) {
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

/** GET /admin/growth/content?status=&type=&q=&page=&limit= — 管理端内容列表（含 DRAFT） */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const status = queryString(req.query.status)
  const type = queryString(req.query.type)
  const q = queryString(req.query.q)
  if (status && !(CONTENT_STATUSES as readonly string[]).includes(status)) {
    sendGrowthError(res, 400, 40003, "status 必须为 DRAFT/PUBLISHED")
    return
  }
  if (type && !(CONTENT_TYPES as readonly string[]).includes(type)) {
    sendGrowthError(res, 400, 40003, "type 必须为 GUIDE/CASE/FAQ")
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const filter: Record<string, unknown> = {}
    if (status) filter.status = status
    if (type) filter.type = type
    if (q) {
      const all = await service.listGrowthContents(filter, { take: 1000, order: { updated_at: "DESC" } })
      const needle = q.toLowerCase()
      const matched = all.filter(
        (item) =>
          item.title.toLowerCase().includes(needle) ||
          item.slug.toLowerCase().includes(needle) ||
          (item.excerpt ?? "").toLowerCase().includes(needle)
      )
      const start = (page - 1) * limit
      res.json({
        items: matched.slice(start, start + limit).map(serializeAdminContent),
        count: matched.length,
        page,
        limit,
      })
      return
    }
    const [items, count] = await service.listAndCountGrowthContents(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { updated_at: "DESC" },
    })
    res.json({ items: items.map(serializeAdminContent), count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.content.list", error)
  }
}

/** POST /admin/growth/content — 新建内容（默认 DRAFT；status=PUBLISHED 时写 published_at） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const validation = validateContentInput(bodyObject(req))
  if (!validation.ok) {
    sendGrowthError(res, 400, 40003, validation.message)
    return
  }
  const input = validation.value
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const existing = await service.findContentBySlug(input.slug, false)
    if (existing) {
      sendGrowthError(res, 409, 40907, `slug 已被占用: ${input.slug}`)
      return
    }
    const content = await service.createGrowthContents({
      ...input,
      published_at: input.status === "PUBLISHED" ? new Date() : null,
    })
    res.status(201).json({ content: serializeAdminContent(content) })
  } catch (error) {
    if (isUniqueViolation(error)) {
      sendGrowthError(res, 409, 40907, `slug 已被占用: ${input.slug}`)
      return
    }
    sendGrowthUnexpected(res, "admin.content.create", error)
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /duplicate key|unique/i.test(message)
}
