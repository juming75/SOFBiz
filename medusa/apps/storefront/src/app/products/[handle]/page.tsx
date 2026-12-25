import Link from "next/link"
import { notFound } from "next/navigation"
import { VariantForm } from "@/components/variant-form"
import { getProductByHandle } from "@/lib/data/products"
import { formatPrice } from "@/lib/format"
import { getProductFromPrice } from "@/lib/pricing"

export const dynamic = "force-dynamic"

type Params = Promise<{ handle: string }>

export default async function ProductDetailPage({ params }: { params: Params }) {
  const { handle } = await params
  const { product } = await getProductByHandle(handle)
  if (!product) {
    notFound()
  }

  const images = product.images ?? []
  const mainImage = product.thumbnail ?? images[0]?.url
  const price = getProductFromPrice(product)
  const variants = product.variants ?? []

  return (
    <div className="shell py-10 sm:py-14">
      <nav className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
        <Link href="/" className="hover:text-accent">首页</Link>
        <span>/</span>
        <Link href="/products" className="hover:text-accent">商品目录</Link>
        <span>/</span>
        <span className="truncate text-ink">{product.handle}</span>
      </nav>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
        <div>
          <div className="aspect-square overflow-hidden bg-mist">
            {mainImage ? (
              <img
                src={mainImage}
                alt={product.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center font-mono text-[10px] uppercase tracking-[0.2em] text-slate/50">
                No image
              </div>
            )}
          </div>
          {images.length > 1 ? (
            <div className="mt-3 grid grid-cols-4 gap-3">
              {images.slice(0, 4).map((image) => (
                <div key={image.id} className="aspect-square overflow-hidden bg-mist">
                  <img
                    src={image.url}
                    alt={product.title}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div>
          <p className="eyebrow">商品 / {product.handle}</p>
          <h1 className="mt-3 text-3xl font-black leading-tight tracking-tight sm:text-4xl">
            {product.title}
          </h1>
          <p className="mt-4 text-sm text-slate">
            {variants.length} 个可售规格 · 起订价{" "}
            <span className="font-semibold text-ink">
              {formatPrice(price.amount, price.currencyCode)}
            </span>
          </p>

          {product.description ? (
            <p className="mt-6 border-t border-line pt-6 text-sm leading-relaxed text-slate">
              {product.description}
            </p>
          ) : null}

          <div className="mt-8">
            <VariantForm variants={variants} returnTo={`/products/${product.handle}`} />
          </div>

          <div className="mt-10 border border-line">
            <p className="border-b border-line bg-mist px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              规格参数 / Specs
            </p>
            <dl className="divide-y divide-line text-sm">
              {(product.options ?? []).map((option) => (
                <div key={option.id} className="flex gap-6 px-4 py-3">
                  <dt className="w-24 shrink-0 text-slate">{option.title}</dt>
                  <dd className="text-ink">
                    {(option.values ?? []).map((value) => value.value).join(" / ") || "—"}
                  </dd>
                </div>
              ))}
              <div className="flex gap-6 px-4 py-3">
                <dt className="w-24 shrink-0 text-slate">商品编码</dt>
                <dd className="font-mono text-xs leading-6">{product.handle}</dd>
              </div>
            </dl>
          </div>

          <p className="mt-6 text-xs leading-relaxed text-slate">
            库存、交期与最终价格由 OFBiz 核算；提交订单后可在订单详情查看履约状态。
          </p>
        </div>
      </div>
    </div>
  )
}
