import type { Metadata } from "next"
import Link from "next/link"
import { listGrowthContents } from "@/lib/data/growth"
import { normalizeCatalogQuery } from "@/lib/growth/catalog"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "采购指南与案例",
  description: "工业品选型指南、采购案例与常见问题，帮助采购商理解规格、认证与交付流程。",
  alternates: { canonical: "/guides" },
}

const TYPE_LABELS: Record<string, string> = {
  GUIDE: "采购指南",
  CASE: "客户案例",
  FAQ: "常见问题",
}

type SearchParams = Promise<{ type?: string | string[]; page?: string | string[] }>

export default async function GuidesPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = (await searchParams) as Record<string, unknown>
  const query = normalizeCatalogQuery(raw)
  const { items, count, limit } = await listGrowthContents({
    type: query.type,
    page: query.page,
    limit: 12,
  })
  const totalPages = Math.max(1, Math.ceil(count / limit))

  const typeHref = (type?: string) => {
    const params = new URLSearchParams()
    if (type) params.set("type", type)
    const search = params.toString()
    return search ? `/guides?${search}` : "/guides"
  }

  return (
    <div className="shell py-14">
      <div className="border-b border-line pb-6">
        <p className="eyebrow">内容中心 / Insights</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">采购指南与案例</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate">
          围绕工业品选型、验收标准与交付流程沉淀可核验内容；涉及价格与库存的信息以商品详情和正式询价为准。
        </p>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Link
          href={typeHref()}
          className={
            !query.type
              ? "border border-ink bg-ink px-3 py-1.5 text-xs font-semibold text-white"
              : "border border-line px-3 py-1.5 text-xs text-ink hover:border-ink"
          }
        >
          全部
        </Link>
        {(["GUIDE", "CASE", "FAQ"] as const).map((type) => (
          <Link
            key={type}
            href={typeHref(type)}
            className={
              query.type === type
                ? "border border-ink bg-ink px-3 py-1.5 text-xs font-semibold text-white"
                : "border border-line px-3 py-1.5 text-xs text-ink hover:border-ink"
            }
          >
            {TYPE_LABELS[type]}
          </Link>
        ))}
      </div>

      {items.length ? (
        <>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <Link
                key={item.id}
                href={`/guides/${item.slug}`}
                className="group flex h-full flex-col border border-line bg-white p-5 transition-colors hover:border-ink"
              >
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
                  {TYPE_LABELS[item.type] ?? item.type}
                </span>
                <h2 className="mt-3 text-lg font-bold leading-snug text-ink group-hover:underline">
                  {item.title}
                </h2>
                {item.excerpt ? (
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate">{item.excerpt}</p>
                ) : null}
                <span className="mt-auto pt-4 text-[11px] text-slate">
                  {item.published_at ? new Date(item.published_at).toLocaleDateString("zh-CN") : ""}
                </span>
              </Link>
            ))}
          </div>

          {totalPages > 1 ? (
            <div className="mt-14 flex items-center justify-between border-t border-line pt-6">
              {query.page > 1 ? (
                <Link
                  href={`${typeHref(query.type)}${query.type ? "&" : "?"}page=${query.page - 1}`}
                  className="btn-outline"
                >
                  上一页
                </Link>
              ) : (
                <span className="btn-outline pointer-events-none opacity-40">上一页</span>
              )}
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                {query.page} / {totalPages}
              </span>
              {query.page < totalPages ? (
                <Link
                  href={`${typeHref(query.type)}${query.type ? "&" : "?"}page=${query.page + 1}`}
                  className="btn-outline"
                >
                  下一页
                </Link>
              ) : (
                <span className="btn-outline pointer-events-none opacity-40">下一页</span>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <div className="mt-10 border border-line bg-mist px-6 py-16 text-center">
          <p className="text-sm text-slate">该分类暂无已发布内容。</p>
          <Link href="/guides" className="btn-outline mt-6">
            查看全部内容
          </Link>
        </div>
      )}
    </div>
  )
}
