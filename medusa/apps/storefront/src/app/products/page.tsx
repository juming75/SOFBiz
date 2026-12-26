import type { Metadata } from "next"
import Link from "next/link"
import { ProductCard } from "@/components/product-card"
import { TrackView } from "@/components/growth/track-view"
import { getCollectionByHandle, listProducts } from "@/lib/data/products"
import {
  CATALOG_SORTS,
  CATALOG_SORT_LABELS,
  catalogHref,
  normalizeCatalogQuery,
  type CatalogSort,
} from "@/lib/growth/catalog"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "全部商品",
  description: "按关键词、集合与价格筛选 SOFBiz 工业品目录，查看起订价、规格与询价入口。",
  alternates: { canonical: "/products" },
}

type SearchParams = Promise<{
  q?: string | string[]
  page?: string | string[]
  sort?: string | string[]
  collection?: string | string[]
  error?: string
}>

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const raw = (await searchParams) as Record<string, unknown>
  const query = normalizeCatalogQuery(raw)
  const collection = query.collection ? await getCollectionByHandle(query.collection) : null
  const { products, count, limit } = await listProducts({
    q: query.q,
    page: query.page,
    limit: 12,
    sort: query.sort,
    collectionId: collection?.id,
  })
  const totalPages = Math.max(1, Math.ceil(count / limit))
  const collectionMissing = Boolean(query.collection && !collection)

  const sortHref = (sort: CatalogSort) => catalogHref({ ...query, page: 1, sort })

  return (
    <div className="shell py-14">
      {query.q ? (
        <TrackView
          event="search"
          metadata={{ query: query.q, result_count: count }}
        />
      ) : null}

      <div className="flex flex-col gap-3 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">商品目录 / Catalog</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">
            {query.q
              ? `搜索「${query.q}」`
              : collection
                ? collection.title
                : "全部商品"}
          </h1>
          {collection?.metadata && typeof collection.metadata.description === "string" ? (
            <p className="mt-2 max-w-2xl text-sm text-slate">{collection.metadata.description}</p>
          ) : null}
        </div>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
          {count} 个商品 · 第 {query.page} / {totalPages} 页
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate">排序</span>
        {CATALOG_SORTS.map((sort) => (
          <Link
            key={sort}
            href={sortHref(sort)}
            className={
              query.sort === sort
                ? "border border-ink bg-ink px-3 py-1.5 text-xs font-semibold text-white"
                : "border border-line px-3 py-1.5 text-xs text-ink hover:border-ink"
            }
          >
            {CATALOG_SORT_LABELS[sort]}
          </Link>
        ))}
        {collection ? (
          <Link
            href={catalogHref({ ...query, page: 1, collection: undefined })}
            className="ml-auto text-xs text-slate underline underline-offset-4 hover:text-ink"
          >
            清除集合筛选
          </Link>
        ) : null}
      </div>

      {collectionMissing ? (
        <p className="mt-6 border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          集合「{query.collection}」不存在或已下架，以下展示全部商品。
        </p>
      ) : null}

      {(raw.error as string | undefined) ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {String(raw.error)}
        </p>
      ) : null}

      {products.length ? (
        <>
          <div className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>

          {totalPages > 1 ? (
            <div className="mt-14 flex items-center justify-between border-t border-line pt-6">
              {query.page > 1 ? (
                <Link href={catalogHref(query, { page: query.page - 1 })} className="btn-outline">
                  上一页
                </Link>
              ) : (
                <span className="btn-outline pointer-events-none opacity-40">上一页</span>
              )}
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                {query.page} / {totalPages}
              </span>
              {query.page < totalPages ? (
                <Link href={catalogHref(query, { page: query.page + 1 })} className="btn-outline">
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
          <p className="text-sm text-slate">
            {query.q ? "没有匹配的商品，换个关键词试试。" : "目录暂无商品。"}
          </p>
          <Link href="/products" className="btn-outline mt-6">
            查看全部商品
          </Link>
        </div>
      )}
    </div>
  )
}
