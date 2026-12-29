import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import type { HttpTypes } from "@medusajs/types"
import { JsonLd } from "@/components/seo/json-ld"
import { ProductCard } from "@/components/product-card"
import { ProductGallery } from "@/components/product-gallery"
import { TrackView } from "@/components/growth/track-view"
import { VariantForm } from "@/components/variant-form"
import { getProductByHandle, listRelatedProducts } from "@/lib/data/products"
import { formatCny, formatDate } from "@/lib/format"
import { getProductFromPrice } from "@/lib/pricing"
import { getFacilityStock, getStockState } from "@/lib/shop"
import { productErpCode } from "@/lib/growth/catalog"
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
      const list = value.filter(
        (item): item is string => typeof item === "string" && Boolean(item.trim())
      )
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

const SERVICE_PROMISES = [
  { title: "OFBiz 主数据", detail: "价格与库存 ERP 同步" },
  { title: "批量报价", detail: "阶梯价 / 交期 1 对 1 核算" },
  { title: "订单可追溯", detail: "下单后履约状态可查" },
] as const

export default async function ProductDetailPage({ params }: { params: Params }) {
  const { handle } = await params
  const { product } = await getProductByHandle(handle)
  if (!product) {
    notFound()
  }

  const images = product.images ?? []
  const galleryImages = [
    ...(product.thumbnail ? [{ id: "thumbnail", url: product.thumbnail }] : []),
    ...images.filter((image) => image.url && image.url !== product.thumbnail),
  ]
  const mainImage = product.thumbnail ?? images[0]?.url
  const price = getProductFromPrice(product)
  const variants = product.variants ?? []
  const related = await listRelatedProducts(product, 4).catch(() => [])

  const stock = getStockState(product)
  const facilityStock = getFacilityStock(product)
  const erpCode = productErpCode(product)
  const metadata = (product.metadata ?? {}) as Record<string, unknown>
  const syncedAt =
    typeof metadata.ofbiz_synced_at === "string" ? metadata.ofbiz_synced_at : null

  const moq = metaValue(product, ["moq", "min_order_quantity", "minOrderQuantity"])
  const leadTime = metaValue(product, ["lead_time", "leadTime", "delivery_time"])
  const certifications = metaValue(product, ["certifications", "certification", "certificates"])
  const origin = metaValue(product, ["origin", "place_of_origin", "manufacturer_region"])

  const quoteParams = new URLSearchParams({
    source: "product",
    product: product.id,
    summary: product.title,
  })
  const priceText = formatCny(price.amount)

  return (
    <div className="pb-24 lg:pb-0">
      <div className="shell py-8 sm:py-12">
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
          <Link href="/" className="hover:text-accent">
            首页
          </Link>
          <span>/</span>
          <Link href="/products" className="hover:text-accent">
            商品目录
          </Link>
          <span>/</span>
          <span className="truncate text-ink">{product.handle}</span>
        </nav>

        {/* 店铺身份条：淘宝详情页顶部店铺卡的 B2B 版本（真实自营店）。 */}
        <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-line bg-white px-4 py-3">
          <Link href="/shop" className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-ink text-[13px] font-black tracking-tight text-white">
              S
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="truncate text-sm font-bold text-ink">SOFBiz 工业品自营店</span>
                <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent-dark">
                  自营
                </span>
              </span>
              <span className="mt-0.5 block truncate font-mono text-[10px] uppercase tracking-[0.12em] text-slate">
                OFBiz 主数据 · 价格 / 库存定时同步
              </span>
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/assistant"
              className="hidden items-center border border-ink/20 px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-ink sm:inline-flex"
            >
              客服
            </Link>
            <Link
              href="/shop"
              className="inline-flex items-center bg-ink px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-steel"
            >
              进店逛逛
            </Link>
          </div>
        </div>

        <div className="mt-8 grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <ProductGallery
              images={galleryImages}
              title={product.title}
              code={productErpCode(product) || product.handle}
            />
          </div>

          <div className="min-w-0">
            <p className="eyebrow">商品 / {erpCode || product.handle}</p>
            <h1 className="mt-3 text-2xl font-black leading-tight tracking-tight sm:text-[34px]">
              {product.title}
            </h1>

            {/* 淘宝式价格面板：橙价唯一强信号 + 真实库存/同步口径。 */}
            <div className="mt-5 rounded-2xl bg-mist px-5 py-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex items-baseline gap-1 text-accent">
                  <span className="text-base font-bold">¥</span>
                  <span className="text-[34px] font-black leading-none tracking-tight">
                    {price.amount !== null ? price.amount.toFixed(2) : "--"}
                  </span>
                  <span className="ml-2 text-xs font-normal text-slate">
                    起订价 · {price.currencyCode ?? "CNY"}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    stock.tone === "ok"
                      ? "bg-emerald-50 text-emerald-700"
                      : stock.tone === "low"
                        ? "bg-amber-50 text-amber-700"
                        : stock.tone === "make"
                          ? "bg-accent/10 text-accent-dark"
                          : "bg-white text-slate"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      stock.tone === "ok"
                        ? "bg-emerald-500"
                        : stock.tone === "low"
                          ? "bg-amber-500"
                          : stock.tone === "make"
                            ? "bg-accent"
                            : "bg-slate/40"
                    }`}
                  />
                  {stock.label}
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate">
                价格为 OFBiz CARPAI_SALES 销售价同步结果；批量/阶梯价请提交询价，最终以订单确认为准。
                {syncedAt ? ` 最近同步 ${formatDate(syncedAt)}。` : ""}
              </p>
            </div>

            {/* 真实服务承诺行（不虚构包邮/七天无理由）。 */}
            <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {SERVICE_PROMISES.map((promise) => (
                <li
                  key={promise.title}
                  className="rounded-lg border border-line px-3 py-2.5"
                >
                  <p className="text-xs font-bold text-ink">{promise.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate">{promise.detail}</p>
                </li>
              ))}
            </ul>

            {product.description ? (
              <p className="mt-6 border-t border-line pt-6 text-sm leading-relaxed text-slate">
                {product.description}
              </p>
            ) : null}

            <div id="purchase" className="mt-8 scroll-mt-28">
              <VariantForm variants={variants} returnTo={`/products/${product.handle}`} />
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Link href={`/quote?${quoteParams.toString()}`} className="btn-primary">
                获取批量报价
              </Link>
              <Link href="/guides" className="btn-outline">
                采购指南
              </Link>
              <Link href="/live" className="btn-outline">
                直播讲解
              </Link>
            </div>

            <p className="mt-6 text-xs leading-relaxed text-slate">
              库存、交期与最终价格由 OFBiz 核算；提交订单后可在订单详情查看履约状态。
              页面展示的规格与认证信息来自商品资料，未标注的信息不构成承诺。
            </p>
          </div>
        </div>

        {/* 淘宝详情式 Tab 区：详情 / 规格参数 / 库存履约（锚点）。 */}
        <div className="mt-14">
          <div
            role="tablist"
            aria-label="商品信息分区"
            className="flex gap-7 overflow-x-auto border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {[
              { href: "#pdp-detail", label: "商品详情" },
              { href: "#pdp-specs", label: "规格参数" },
              { href: "#pdp-stock", label: "库存与履约" },
            ].map((tab) => (
              <a
                key={tab.href}
                href={tab.href}
                role="tab"
                className="-mb-px shrink-0 border-b-2 border-transparent pb-3 pt-1 text-sm font-semibold text-slate transition-colors hover:border-accent hover:text-accent"
              >
                {tab.label}
              </a>
            ))}
          </div>

          <section id="pdp-detail" className="scroll-mt-24 py-8">
            <h2 className="text-lg font-black tracking-tight">商品详情</h2>
            {product.description ? (
              <p className="mt-4 max-w-3xl whitespace-pre-line text-sm leading-7 text-slate">
                {product.description}
              </p>
            ) : (
              <p className="mt-4 max-w-3xl text-sm leading-7 text-slate">
                该工业品的图文详情与规格书待补充；如需图纸、材质证明或检测报告，请通过批量报价或
                AI 导购索取。
              </p>
            )}
          </section>

          <section id="pdp-specs" className="scroll-mt-24 border-t border-line py-8">
            <h2 className="text-lg font-black tracking-tight">规格参数</h2>
            <div className="mt-5 overflow-hidden rounded-xl border border-line">
              <dl className="divide-y divide-line text-sm">
                {(product.options ?? []).map((option) => (
                  <div key={option.id} className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                    <dt className="shrink-0 text-slate">{option.title}</dt>
                    <dd className="text-ink">
                      {(option.values ?? []).map((value) => value.value).join(" / ") || "—"}
                    </dd>
                  </div>
                ))}
                {moq ? (
                  <div className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                    <dt className="text-slate">最小起订</dt>
                    <dd className="text-ink">{moq}</dd>
                  </div>
                ) : null}
                {leadTime ? (
                  <div className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                    <dt className="text-slate">交期</dt>
                    <dd className="text-ink">{leadTime}</dd>
                  </div>
                ) : null}
                {certifications ? (
                  <div className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                    <dt className="text-slate">认证</dt>
                    <dd className="text-ink">{certifications}</dd>
                  </div>
                ) : null}
                {origin ? (
                  <div className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                    <dt className="text-slate">产地</dt>
                    <dd className="text-ink">{origin}</dd>
                  </div>
                ) : null}
                <div className="grid grid-cols-[7rem_1fr] gap-4 bg-mist/60 px-4 py-3">
                  <dt className="text-slate">ERP 商品编码</dt>
                  <dd className="font-mono text-xs leading-6 text-ink">
                    {erpCode || product.handle}
                  </dd>
                </div>
                <div className="grid grid-cols-[7rem_1fr] gap-4 px-4 py-3">
                  <dt className="text-slate">前台 Handle</dt>
                  <dd className="font-mono text-xs leading-6 text-slate">{product.handle}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section id="pdp-stock" className="scroll-mt-24 border-t border-line py-8">
            <h2 className="text-lg font-black tracking-tight">库存与履约</h2>
            <div className="mt-5 grid gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-line p-5">
                <p className="text-xs text-slate">OFBiz 可承诺总量（ATP 快照）</p>
                <p
                  className={`mt-2 text-3xl font-black tracking-tight ${
                    stock.tone === "ok"
                      ? "text-emerald-600"
                      : stock.tone === "low"
                        ? "text-amber-600"
                        : stock.tone === "make"
                          ? "text-accent"
                          : "text-slate"
                  }`}
                >
                  {stock.atp !== null ? stock.atp.toLocaleString("zh-CN") : "—"}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate">
                  {stock.label}。库存按仓库/设施分仓展示如下，下单时由 OFBiz 重新校验占用。
                </p>
              </div>
              <div className="overflow-hidden rounded-xl border border-line">
                {facilityStock.length ? (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line bg-mist/70 text-left font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
                        <th className="px-4 py-2.5 font-medium">仓库 / 设施</th>
                        <th className="px-4 py-2.5 text-right font-medium">可承诺量</th>
                      </tr>
                    </thead>
                    <tbody>
                      {facilityStock.map((row) => (
                        <tr key={row.facilityId} className="border-b border-line/60 last:border-0">
                          <td className="px-4 py-2.5 font-mono text-xs text-ink">
                            {row.facilityId}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-ink">
                            {row.atp.toLocaleString("zh-CN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-slate">暂无分仓库存快照。</p>
                )}
              </div>
            </div>
          </section>
        </div>

        {related.length ? (
          <section className="mt-10 border-t border-line pt-10">
            <div className="flex items-end justify-between">
              <div>
                <p className="eyebrow">相关推荐 / Related</p>
                <h2 className="mt-2 text-2xl font-black tracking-tight">同类商品</h2>
              </div>
              <Link
                href="/products"
                className="text-xs text-slate underline underline-offset-4 hover:text-ink"
              >
                查看全部
              </Link>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {related.map((item) => (
                <ProductCard key={item.id} product={item} />
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {/* 移动端淘宝式 sticky 购买条：锚定到真实 VariantForm，不复制表单状态。 */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 shrink-0">
            <p className="text-[10px] leading-none text-slate">起订价</p>
            <p className="mt-1 truncate text-lg font-black leading-none text-accent">
              {priceText ?? "待询价"}
            </p>
          </div>
          <a
            href={`/quote?${quoteParams.toString()}`}
            className="shrink-0 rounded-full border border-accent px-4 py-2.5 text-xs font-bold text-accent"
          >
            询价
          </a>
          <a
            href="#purchase"
            className="flex-1 rounded-full bg-accent px-4 py-2.5 text-center text-xs font-bold text-white"
          >
            选择规格 / 加购
          </a>
        </div>
      </div>
    </div>
  )
}
