import Link from "next/link"
import { ProductCard } from "@/components/product-card"
import { listProducts } from "@/lib/data/products"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "全部商品",
}

type SearchParams = Promise<{ q?: string; page?: string; error?: string }>

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { q = "", page: pageParam, error } = await searchParams
  const page = Math.max(1, Number(pageParam) || 1)
  const { products, count, limit } = await listProducts({ q, page, limit: 12 })
  const totalPages = Math.max(1, Math.ceil(count / limit))

  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams()
    if (q) params.set("q", q)
    if (targetPage > 1) params.set("page", String(targetPage))
    const query = params.toString()
    return query ? `/products?${query}` : "/products"
  }

  return (
    <div className="shell py-14">
      <div className="flex flex-col gap-3 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">商品目录 / Catalog</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">
            {q ? `搜索「${q}」` : "全部商品"}
          </h1>
        </div>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
          {count} 个商品 · 第 {page} / {totalPages} 页
        </p>
      </div>

      {error ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {error}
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
              {page > 1 ? (
                <Link href={buildHref(page - 1)} className="btn-outline">
                  上一页
                </Link>
              ) : (
                <span className="btn-outline pointer-events-none opacity-40">上一页</span>
              )}
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                {page} / {totalPages}
              </span>
              {page < totalPages ? (
                <Link href={buildHref(page + 1)} className="btn-outline">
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
            {q ? "没有匹配的商品，换个关键词试试。" : "目录暂无商品。"}
          </p>
          <Link href="/products" className="btn-outline mt-6">
            查看全部商品
          </Link>
        </div>
      )}
    </div>
  )
}
