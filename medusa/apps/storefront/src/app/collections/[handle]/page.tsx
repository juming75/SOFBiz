import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ProductCard } from "@/components/product-card"
import { getCollectionByHandle, listProducts } from "@/lib/data/products"
import { catalogHref, normalizeCatalogQuery } from "@/lib/growth/catalog"
import { absoluteUrl } from "@/lib/seo"

export const dynamic = "force-dynamic"

type Params = Promise<{ handle: string }>
type SearchParams = Promise<{ page?: string | string[]; sort?: string | string[] }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { handle } = await params
  const collection = await getCollectionByHandle(handle).catch(() => null)
  if (!collection) {
    return { title: "集合不存在", robots: { index: false, follow: false } }
  }
  const description =
    typeof collection.metadata?.description === "string"
      ? collection.metadata.description
      : `${collection.title}：查看集合内商品、起订价与询价入口。`
  return {
    title: collection.title,
    description,
    alternates: { canonical: `/collections/${collection.handle}` },
    openGraph: {
      title: collection.title,
      description,
      url: absoluteUrl(`/collections/${collection.handle}`),
      type: "website",
    },
  }
}

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Params
  searchParams: SearchParams
}) {
  const { handle } = await params
  const raw = (await searchParams) as Record<string, unknown>
  const query = normalizeCatalogQuery({ ...raw, collection: handle })
  const collection = await getCollectionByHandle(handle)
  if (!collection) notFound()

  const { products, count, limit } = await listProducts({
    page: query.page,
    limit: 12,
    sort: query.sort,
    collectionId: collection.id,
  })
  const totalPages = Math.max(1, Math.ceil(count / limit))
  const baseQuery = { ...query, collection: collection.handle }

  return (
    <div className="shell py-14">
      <div className="flex flex-col gap-3 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">集合 / Collection</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">{collection.title}</h1>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
            {collection.handle}
          </p>
        </div>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
          {count} 个商品 · 第 {query.page} / {totalPages} 页
        </p>
      </div>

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
                <Link href={catalogHref(baseQuery, { page: query.page - 1 })} className="btn-outline">
                  上一页
                </Link>
              ) : (
                <span className="btn-outline pointer-events-none opacity-40">上一页</span>
              )}
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                {query.page} / {totalPages}
              </span>
              {query.page < totalPages ? (
                <Link href={catalogHref(baseQuery, { page: query.page + 1 })} className="btn-outline">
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
          <p className="text-sm text-slate">该集合暂无商品。</p>
          <Link href="/products" className="btn-outline mt-6">
            浏览全部商品
          </Link>
        </div>
      )}
    </div>
  )
}
