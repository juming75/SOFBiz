import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import type { HttpTypes } from "@medusajs/types"
import { JsonLd } from "@/components/seo/json-ld"
import { ProductCard } from "@/components/product-card"
import { TrackView } from "@/components/growth/track-view"
import { VariantForm } from "@/components/variant-form"
import { getProductByHandle, listRelatedProducts } from "@/lib/data/products"
import { formatPrice } from "@/lib/format"
import { getProductFromPrice } from "@/lib/pricing"
import { absoluteUrl, breadcrumbJsonLd, productJsonLd } from "@/lib/seo"

export const dynamic = "force-dynamic"

type Params = Promise<{ handle: string }>

function metaValue(product: HttpTypes.StoreProduct, keys: string[]): string | null {
  const metadata = (product.metadata ?? {}) as Record<string, unknown>
  for (const key of keys) {
    const value = metadata[key]
    if (typeof value === "string" && value.trim()) return value.trim()
    if (typeof value === "number") return String(value)
    if (Array.isArray(value)) {
      const list = value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      if (list.length) return list.join(" / ")
    }
  }
  return null
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { handle } = await params
  const { product } = await getProductByHandle(handle)
  if (!product) {
    return { title: "商品不存在", robots: { index: false, follow: false } }
  }
  const description =
    product.description?.trim().slice(0, 160) ||
    `${product.title}：查看规格、起订价与询价入口。`
  const image = product.thumbnail ?? product.images?.[0]?.url ?? null
  return {
    title: product.title,
    description,
    alternates: { canonical: `/products/${product.handle}` },
    openGraph: {
      title: product.title,
      description,
      url: `/products/${product.handle}`,
      type: "website",
      ...(image ? { images: [{ url: absoluteUrl(image), alt: product.title }] } : {}),
    },
  }
}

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
  const related = await listRelatedProducts(product, 4).catch(() => [])

  const moq = metaValue(product, ["moq", "min_order_quantity", "minOrderQuantity"])
  const leadTime = metaValue(product, ["lead_time", "leadTime", "delivery_time"])
  const certifications = metaValue(product, ["certifications", "certification", "certificates"])
  const origin = metaValue(product, ["origin", "place_of_origin", "manufacturer_region"])

  const quoteParams = new URLSearchParams({
    source: "product",
    product: product.id,
    summary: product.title,
  })

  return (
    <div className="shell py-10 sm:py-14">
      <TrackView event="product_view" objectType="product" objectId={product.id} />
      <JsonLd
        data={productJsonLd({
          name: product.title,
          description: product.description,
          image: mainImage,
          handle: product.handle,
          sku: product.handle,
          price: price.amount,
          currency: price.currencyCode,
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "首页", path: "/" },
          { name: "商品目录", path: "/products" },
          { name: product.title, path: `/products/${product.handle}` },
        ])}
      />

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

          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={`/quote?${quoteParams.toString()}`} className="btn-outline">
              获取批量报价
            </Link>
            <Link href="/guides" className="btn-outline">
              查看采购指南
            </Link>
            <Link href="/live" className="btn-outline">
              进入直播讲解
            </Link>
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
              {moq ? (
                <div className="flex gap-6 px-4 py-3">
                  <dt className="w-24 shrink-0 text-slate">最小起订</dt>
                  <dd className="text-ink">{moq}</dd>
                </div>
              ) : null}
              {leadTime ? (
                <div className="flex gap-6 px-4 py-3">
                  <dt className="w-24 shrink-0 text-slate">交期</dt>
                  <dd className="text-ink">{leadTime}</dd>
                </div>
              ) : null}
              {certifications ? (
                <div className="flex gap-6 px-4 py-3">
                  <dt className="w-24 shrink-0 text-slate">认证</dt>
                  <dd className="text-ink">{certifications}</dd>
                </div>
              ) : null}
              {origin ? (
                <div className="flex gap-6 px-4 py-3">
                  <dt className="w-24 shrink-0 text-slate">产地</dt>
                  <dd className="text-ink">{origin}</dd>
                </div>
              ) : null}
              <div className="flex gap-6 px-4 py-3">
                <dt className="w-24 shrink-0 text-slate">商品编码</dt>
                <dd className="font-mono text-xs leading-6">{product.handle}</dd>
              </div>
            </dl>
          </div>

          <p className="mt-6 text-xs leading-relaxed text-slate">
            库存、交期与最终价格由 OFBiz 核算；提交订单后可在订单详情查看履约状态。
            页面展示的规格与认证信息来自商品资料，未标注的信息不构成承诺。
          </p>
        </div>
      </div>

      {related.length ? (
        <section className="mt-16 border-t border-line pt-10">
          <div className="flex items-end justify-between">
            <div>
              <p className="eyebrow">相关推荐 / Related</p>
              <h2 className="mt-2 text-2xl font-black tracking-tight">同类商品</h2>
            </div>
            <Link href="/products" className="text-xs text-slate underline underline-offset-4 hover:text-ink">
              查看全部
            </Link>
          </div>
          <div className="mt-6 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
