import type { Metadata } from "next"
import Link from "next/link"
import { ProductCard } from "@/components/product-card"
import { ShopBanner } from "@/components/shop-banner"
import {
  CatalogFilterChips,
  CatalogFilterNav,
  CatalogHelpCard,
  CatalogSortBar,
} from "@/components/catalog-browser"
import { listProducts } from "@/lib/data/products"
import {
  SHOP_CATEGORIES,
  catalogHref,
  filterCatalogProducts,
  isErpLinkedProduct,
  normalizeCatalogQuery,
  shopCategoryOf,
} from "@/lib/growth/catalog"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "SOFBiz 工业品自营店",
  description:
    "SOFBiz 官方工业品自营店铺：包装耗材、连接线缆、传感检测等商品，价格与库存由 OFBiz 主数据同步，支持批量报价与订单履约追溯。",
  alternates: { canonical: "/shop" },
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>

const PAGE_SIZE = 20
const CATALOG_FETCH_LIMIT = 48

const BANNER_PROMPT =
  "Wide cinematic panoramic banner of a modern industrial wholesale warehouse, stacked corrugated cardboard boxes, coiled black electrical cables, industrial sensors and steel coils on wooden pallets, clean teal grey atmosphere with subtle safety orange accents, soft overhead light, photorealistic, depth of field, no people, no text, no logos"

const PROCUREMENT_STEPS = [
  {
    title: "选型与询价",
    detail: "按类目或 ERP 编码定位工业品，提交采购数量、规格与交期要求。",
  },
  {
    title: "OFBiz 核算",
    detail: "ERP 返回阶梯价格、分仓可承诺库存（ATP）与预计交期。",
  },
  {
    title: "确认报价并下单",
    detail: "确认报价后加购下单，结算与开票信息按订单流程采集。",
  },
  {
    title: "仓储履约与追溯",
    detail: "OFBiz 分仓发货，库存扣减与订单履约状态全程可查。",
  },
] as const

export default async function ShopPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = (await searchParams) as Record<string, unknown>
  const query = normalizeCatalogQuery(raw)

  const { products } = await listProducts({
    q: query.q,
    page: 1,
    limit: CATALOG_FETCH_LIMIT,
    sort: query.sort,
  })

  // 店铺货架只放 OFBiz 挂接的官方自营工业品；演示 seed 商品不进店铺。
  const shopProducts = (products ?? []).filter(isErpLinkedProduct)
  const filtered = filterCatalogProducts(shopProducts, {
    category: query.category,
    band: query.band,
  })

  const totalCount = filtered.length
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
  const page = Math.min(Math.max(query.page, 1), totalPages)
  const pageProducts = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const categoryCount = new Set(shopProducts.map((product) => shopCategoryOf(product))).size
  const activeCategory = query.category ?? "all"
  const bannerSrc = `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=${encodeURIComponent(
    BANNER_PROMPT
  )}&image_size=landscape_16_9`

  const metrics = [
    { value: String(shopProducts.length), label: "在售宝贝" },
    { value: String(categoryCount), label: "经营类目" },
    { value: "30 min", label: "价格库存同步" },
    { value: "OFBiz", label: "订单履约" },
  ]

  return (
    <div className="pb-16">
      {/* 店招：全宽氛围图 + 品牌主张 + 主行动。 */}
      <section className="relative flex min-h-[300px] items-end overflow-hidden sm:min-h-[360px]">
        <ShopBanner src={bannerSrc} alt="SOFBiz 工业品自营店仓库氛围图" />
        <div className="shell relative w-full pb-14 pt-28">
          <p className="font-mono text-[11px] uppercase tracking-[0.32em] text-white/75 [text-shadow:0_1px_10px_rgba(0,0,0,0.6)]">
            SOFBiz Official Industrial Store
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight text-white [text-shadow:0_2px_18px_rgba(0,0,0,0.55)] sm:text-5xl">
            SOFBiz 工业品自营店
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/90 [text-shadow:0_1px_12px_rgba(0,0,0,0.75)] sm:text-base">
            包装耗材 · 连接线缆 · 传感检测 —— 商品、价格、库存与结算全部来自 OFBiz
            主数据的官方自营货架。
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a
              href="#shop-goods"
              className="rounded-full bg-accent px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-accent-dark"
            >
              逛全部宝贝
            </a>
            <Link
              href="/quote"
              className="rounded-full border border-white/40 bg-white/10 px-6 py-3 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/20"
            >
              批量询价
            </Link>
          </div>
        </div>
      </section>

      <div className="shell">
        {/* 店铺身份条：淘宝店铺头部信息区的 B2B 版本（无虚构评分/粉丝）。 */}
        <div className="relative z-10 -mt-10 rounded-2xl border border-line bg-white p-5 shadow-[0_24px_60px_-36px_rgba(15,23,42,0.45)] sm:p-6">
          <div className="flex flex-col gap-6 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-ink text-2xl font-black tracking-tight text-white">
                S
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-black tracking-tight text-ink">
                    SOFBiz 工业品自营店
                  </h2>
                  <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-bold text-accent-dark">
                    官方自营
                  </span>
                  <span className="rounded bg-mist px-1.5 py-0.5 text-[10px] font-semibold text-slate">
                    OFBiz 履约
                  </span>
                </div>
                <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-slate">
                  当前为单一官方店铺；后续将按供应商 / 服务商扩展为多店铺模型，商品归属与店铺评分届时接入。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
              <dl className="flex flex-wrap gap-x-8 gap-y-3">
                {metrics.map((metric) => (
                  <div key={metric.label}>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
                      {metric.label}
                    </dt>
                    <dd className="mt-1 text-xl font-black leading-none tracking-tight text-ink">
                      {metric.value}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="flex gap-2">
                <Link
                  href="/assistant"
                  className="inline-flex items-center rounded-lg border border-ink/20 px-4 py-2.5 text-xs font-bold text-ink transition-colors hover:border-ink"
                >
                  联系客服
                </Link>
                <Link
                  href="/quote"
                  className="inline-flex items-center rounded-lg bg-accent px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-accent-dark"
                >
                  批量询价
                </Link>
              </div>
            </div>
          </div>
        </div>

        <div id="shop-goods" className="mt-9 scroll-mt-24">
          <CatalogFilterChips query={query} basePath="/shop" />

          <div className="mt-6 grid gap-8 lg:grid-cols-[210px_minmax(0,1fr)]">
            <aside className="hidden lg:block">
              <div className="sticky top-24 space-y-7">
                <CatalogFilterNav query={query} basePath="/shop" />
                <CatalogHelpCard />
              </div>
            </aside>

            <section className="min-w-0">
              {/* 店铺内分类 Tab（淘宝店铺页分类条）+ 排序胶囊。 */}
              <div className="flex flex-col gap-3 border-b border-line pb-3 2xl:flex-row 2xl:items-center 2xl:justify-between">
                <div className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {SHOP_CATEGORIES.map((category) => {
                    const active = activeCategory === category.slug
                    return (
                      <Link
                        key={category.slug}
                        href={catalogHref(query, { category: category.slug, page: 1 }, { basePath: "/shop" })}
                        aria-current={active ? "page" : undefined}
                        className={
                          active
                            ? "shrink-0 border-b-2 border-accent px-4 py-2 text-sm font-bold text-accent"
                            : "shrink-0 border-b-2 border-transparent px-4 py-2 text-sm font-medium text-slate transition-colors hover:text-ink"
                        }
                      >
                        {category.label}
                      </Link>
                    )
                  })}
                </div>
                <CatalogSortBar query={query} basePath="/shop" />
              </div>

              <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                共 {totalCount} 件宝贝 · 第 {page} / {totalPages} 页
              </p>

              {pageProducts.length ? (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                  {pageProducts.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              ) : (
                <div className="mt-6 border border-line bg-mist px-6 py-16 text-center">
                  <p className="text-sm text-slate">该分类或价格带内暂无宝贝。</p>
                  <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <Link href="/shop" className="btn-outline">
                      查看全部宝贝
                    </Link>
                    <Link href="/quote" className="btn-primary">
                      提交采购需求
                    </Link>
                  </div>
                </div>
              )}

              {totalPages > 1 ? (
                <div className="mt-12 flex items-center justify-between border-t border-line pt-6">
                  {page > 1 ? (
                    <Link href={catalogHref(query, { page: page - 1 }, { basePath: "/shop" })} className="btn-outline">
                      上一页
                    </Link>
                  ) : (
                    <span className="btn-outline pointer-events-none opacity-40">上一页</span>
                  )}
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
                    {page} / {totalPages}
                  </span>
                  {page < totalPages ? (
                    <Link href={catalogHref(query, { page: page + 1 }, { basePath: "/shop" })} className="btn-outline">
                      下一页
                    </Link>
                  ) : (
                    <span className="btn-outline pointer-events-none opacity-40">下一页</span>
                  )}
                </div>
              ) : null}
            </section>
          </div>
        </div>

        {/* 采购流程：把淘宝店铺的“服务承诺/攻略”替换为真实 B2B 履约链路。 */}
        <section className="mt-16 border-t border-line pt-10">
          <p className="eyebrow">B2B Procurement</p>
          <h2 className="mt-2 text-2xl font-black tracking-tight">店铺采购流程</h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {PROCUREMENT_STEPS.map((step, index) => (
              <li key={step.title} className="border-t-2 border-ink pt-4">
                <span className="font-mono text-[11px] font-bold tracking-[0.2em] text-accent">
                  0{index + 1}
                </span>
                <p className="mt-2 text-sm font-bold text-ink">{step.title}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate">{step.detail}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
