import { model } from "@medusajs/framework/utils"

/**
 * 增长域 SEO 内容（指南/案例/FAQ）。
 * 归属 Medusa growth 模块，不修改 OFBiz 契约；正文为受控 Markdown 子集，渲染前清洗。
 */
const GrowthContent = model.define("growth_content", {
  id: model.id().primaryKey(),
  slug: model.text().unique(),
  type: model.enum(["GUIDE", "CASE", "FAQ"]).default("GUIDE"),
  title: model.text(),
  excerpt: model.text().nullable(),
  body: model.text(),
  status: model.enum(["DRAFT", "PUBLISHED"]).default("DRAFT"),
  seo_title: model.text().nullable(),
  seo_description: model.text().nullable(),
  keywords: model.json().nullable(),
  related_product_ids: model.json().nullable(),
  faq: model.json().nullable(),
  published_at: model.dateTime().nullable(),
})

export default GrowthContent
