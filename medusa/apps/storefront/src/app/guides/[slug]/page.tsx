import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { JsonLd } from "@/components/seo/json-ld"
import { ProductCard } from "@/components/product-card"
import { TrackView } from "@/components/growth/track-view"
import { getGrowthContent } from "@/lib/data/growth"
import { listProductsByIds } from "@/lib/data/products"
import { extractHeadings, renderMarkdown } from "@/lib/growth/markdown"
import { absoluteUrl, articleJsonLd, breadcrumbJsonLd, faqJsonLd } from "@/lib/seo"

export const revalidate = 300

type Params = Promise<{ slug: string }>

const TYPE_LABELS: Record<string, string> = {
  GUIDE: "采购指南",
  CASE: "客户案例",
  FAQ: "常见问题",
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params
  const content = await getGrowthContent(slug).catch(() => null)
  if (!content) {
    return { title: "内容不存在", robots: { index: false, follow: false } }
  }
  const description = content.seo_description ?? content.excerpt ?? content.title
  return {
    title: content.seo_title ?? content.title,
    description,
    keywords: content.keywords ?? undefined,
    alternates: { canonical: `/guides/${content.slug}` },
    openGraph: {
      title: content.seo_title ?? content.title,
      description,
      url: absoluteUrl(`/guides/${content.slug}`),
      type: "article",
      ...(content.published_at ? { publishedTime: content.published_at } : {}),
    },
    twitter: {
      card: "summary",
      title: content.seo_title ?? content.title,
      description,
    },
  }
}

export default async function GuideDetailPage({ params }: { params: Params }) {
  const { slug } = await params
  const content = await getGrowthContent(slug)
  if (!content) notFound()

  const headings = extractHeadings(content.body)
  let headingIndex = 0
  const bodyHtml = renderMarkdown(content.body).replace(/<h2>/g, () => {
    const heading = headings[headingIndex]
    headingIndex += 1
    return heading ? `<h2 id="${heading.id}">` : "<h2>"
  })
  const relatedProducts = await listProductsByIds(content.related_product_ids ?? []).catch(() => [])
  const quoteParams = new URLSearchParams({ source: "content", ref: content.id, summary: content.title })

  return (
    <div className="shell py-12">
      <TrackView event="content_view" objectType="content" objectId={content.id} />
      <JsonLd
        data={articleJsonLd({
          title: content.seo_title ?? content.title,
          description: content.seo_description ?? content.excerpt,
          path: `/guides/${content.slug}`,
          publishedAt: content.published_at,
          updatedAt: content.updated_at,
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "首页", path: "/" },
          { name: "内容中心", path: "/guides" },
          { name: content.title, path: `/guides/${content.slug}` },
        ])}
      />
      {content.faq?.length ? <JsonLd data={faqJsonLd(content.faq)} /> : null}

      <nav className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
        <Link href="/" className="hover:text-accent">首页</Link>
        <span>/</span>
        <Link href="/guides" className="hover:text-accent">内容中心</Link>
        <span>/</span>
        <span className="truncate text-ink">{TYPE_LABELS[content.type] ?? content.type}</span>
      </nav>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_280px]">
        <article>
          <p className="eyebrow">{TYPE_LABELS[content.type] ?? content.type}</p>
          <h1 className="mt-3 text-3xl font-black leading-tight tracking-tight sm:text-4xl">
            {content.title}
          </h1>
          {content.excerpt ? (
            <p className="mt-4 border-l-2 border-line pl-4 text-sm leading-relaxed text-slate">
              {content.excerpt}
            </p>
          ) : null}
          <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
            {content.published_at
              ? `发布 ${new Date(content.published_at).toLocaleDateString("zh-CN")}`
              : "未标注发布时间"}
            {content.updated_at
              ? ` · 更新 ${new Date(content.updated_at).toLocaleDateString("zh-CN")}`
              : ""}
          </p>

          <div className="guide-body mt-8" dangerouslySetInnerHTML={{ __html: bodyHtml }} />

          {content.faq?.length ? (
            <section className="mt-12 border-t border-line pt-8">
              <h2 className="text-xl font-black tracking-tight">常见问题</h2>
              <dl className="mt-4 divide-y divide-line border border-line">
                {content.faq.map((item, index) => (
                  <div key={index} className="px-4 py-4">
                    <dt className="text-sm font-semibold text-ink">{item.question}</dt>
                    <dd className="mt-2 text-sm leading-relaxed text-slate">{item.answer}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <div className="mt-12 flex flex-wrap items-center gap-4 border border-line bg-mist px-5 py-5">
            <div>
              <p className="text-sm font-bold text-ink">需要针对您的规格报价？</p>
              <p className="mt-1 text-xs text-slate">提交询价后由销售跟进，正式报价以书面确认为准。</p>
            </div>
            <Link href={`/quote?${quoteParams.toString()}`} className="btn-primary ml-auto">
              提交询价
            </Link>
          </div>
        </article>

        <aside className="space-y-6">
          {headings.length ? (
            <div className="border border-line p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">目录</p>
              <ol className="mt-3 space-y-2 text-sm">
                {headings.map((heading) => (
                  <li key={heading.id}>
                    <a href={`#${heading.id}`} className="text-ink hover:text-accent">
                      {heading.text}
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {relatedProducts.length ? (
            <div className="border border-line p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">关联商品</p>
              <div className="mt-3 space-y-4">
                {relatedProducts.slice(0, 3).map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            </div>
          ) : null}

          <div className="border border-line p-4 text-xs leading-relaxed text-slate">
            <p className="font-semibold text-ink">内容说明</p>
            <p className="mt-2">
              本站内容用于采购参考，不构成对商品性能、认证或价格的额外承诺。涉及参数与合规信息，请以商品详情和正式文件为准。
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
