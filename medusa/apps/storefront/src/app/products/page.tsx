import type { Metadata } from "next"
import Link from "next/link"
import { ProductCard } from "@/components/product-card"
import { TrackView } from "@/components/growth/track-view"
import {
  CatalogFilterChips,
  CatalogFilterNav,
  CatalogHelpCard,
  CatalogSortBar,
} from "@/components/catalog-browser"
import { getCollectionByHandle, listProducts } from "@/lib/data/products"
import {
  catalogHref,
  filterCatalogProducts,
  normalizeCatalogQuery,
} from "@/lib/growth/catalog"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "全部商品",
  description: "按类目、价格与关键词筛选 SOFBiz 工业品目录，查看起订价、库存与批量报价入口。",
  alternates: { canonical: "/products" },
}

type SearchParams = Promise<{
  q?: string | string[]
  page?: string | string[]
  sort?: string | string[]
  collection?: string | string[]
  category?: string | string[]
  band?: string | string[]
  error?: string
}>

const PAGE_SIZE = 12
/** 受控工业品目录：先取上限集合，再在内存做店铺类目/价格带过滤与分页。 */
const CATALOG_FETCH_LIMIT = 48

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const raw = (await searchParams) as Record<string, unknown>
  const query = normalizeCatalogQuery(raw)
  const collection = query.collection ? await getCollectionByHandle(query.collection) : null
  const { products } = await listProducts({
    q: query.q,
    page: 1,
    limit: CATALOG_FETCH_LIMIT,
    sort: query.sort,
    collectionId: collection?.id,
  })

  const filtered = filterCatalogProducts(products ?? [], {
    category: query.category,
    band: query.band,
  })
  const totalCount = filtered.length
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
  const page = Math.min(Math.max(query.page, 1), totalPages)
  const pageProducts = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const collectionMissing = Boolean(query.collection && !collection)

  return (
    <div className="shell py-10 sm:py-12">
      {query.q ? (
        <TrackView
          event="search"
          metadata={{ query: query.q, result_count: totalCount }}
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
          {totalCount} 个商品 · 第 {page} / {totalPages} 页
        </p>
      </div>

      <div className="mt-5">
        <CatalogFilterChips query={query} />
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-7">
            <CatalogFilterNav query={query} />
            <CatalogHelpCard />
          </div>
        </aside>

        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CatalogSortBar query={query} />
            <Link
              href="/shop"
              className="text-xs font-semibold text-accent hover:text-accent-dark"
            >
              进入 SOFBiz 自营店铺 →
            </Link>
          </div>

          {collectionMissing ? (
            <p className="mt-5 border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              集合「{query.collection}」不存在或已下架，以下展示全部商品。
            </p>
          ) : null}

          {(raw.error as string | undefined) ? (
            <p className="mt-5 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
              {String(raw.error)}
            </p>
          ) : null}

          {pageProducts.length ? (
            <>
              <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
                {pageProducts.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>

              {totalPages > 1 ? (
                <div className="mt-12 flex items-center justify-between border-t border-line pt-6">
                  {page > 1 ? (
                    <Link href={catalogHref(query, { page: page - 1 })} className="btn-outline">
                      上一页
                    </Link>
                  ) : (
                    <span className="btn-outline pointer-events-none opacity-40">上一页</span>
                  )}
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                    {page} / {totalPages}
                  </span>
                  {page < totalPages ? (
                    <Link href={catalogHref(query, { page: page + 1 })} className="btn-outline">
                      下一页
                    </Link>
                  ) : (
                    <span className="btn-outline pointer-events-none opacity-40">下一页</span>
                  )}
                </div>
              ) : null}
            </>
          ) : (
            <div className="mt-8 border border-line bg-mist px-6 py-16 text-center">
              <p className="text-sm text-slate">
                {query.q
                  ? "没有匹配的商品，换个关键词或清除筛选试试。"
                  : "当前类目/价格带下暂无商品。"}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link href="/products" className="btn-outline">
                  查看全部商品
                </Link>
                <Link href="/quote" className="btn-primary">
                  提交批量询价
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
