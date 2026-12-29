import Link from "next/link"
import {
  CATALOG_SORTS,
  CATALOG_SORT_LABELS,
  PRICE_BANDS,
  SHOP_CATEGORIES,
  catalogHref,
  type CatalogQuery,
} from "@/lib/growth/catalog"

type BrowserProps = {
  query: CatalogQuery
  /** 复用同一套 URL 状态的页面基路径：商品列表为 /products，店铺页为 /shop。 */
  basePath?: string
}

/** 淘宝式排序胶囊条：综合/最新 + 价格方向（仅放真实可用排序，不做无数据的“销量”）。 */
export function CatalogSortBar({ query, basePath = "/products" }: BrowserProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {CATALOG_SORTS.map((sort) => {
        const active = query.sort === sort
        return (
          <Link
            key={sort}
            href={catalogHref(query, { sort, page: 1 }, { basePath })}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-white"
                : "rounded-full border border-line bg-white px-3.5 py-1.5 text-xs text-ink transition-colors hover:border-ink"
            }
          >
            {CATALOG_SORT_LABELS[sort]}
          </Link>
        )
      })}
    </div>
  )
}

function FilterGroupTitle({ children }: { children: string }) {
  return (
    <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-slate/70">
      {children}
    </p>
  )
}

/** 桌面端左侧筛选栏：店铺类目 + 价格带，全部为 URL 链接，可分享/可后退。 */
export function CatalogFilterNav({ query, basePath = "/products" }: BrowserProps) {
  const activeCategory = query.category ?? "all"
  const activeBand = query.band ?? "all"
  return (
    <nav className="space-y-7" aria-label="商品筛选">
      <div>
        <FilterGroupTitle>商品类目</FilterGroupTitle>
        <ul className="space-y-0.5">
          {SHOP_CATEGORIES.map((category) => {
            const active = activeCategory === category.slug
            return (
              <li key={category.slug}>
                <Link
                  href={catalogHref(query, { category: category.slug, page: 1 }, { basePath })}
                  aria-current={active ? "true" : undefined}
                  className={
                    active
                      ? "block rounded-lg bg-accent/10 px-3 py-2 text-[13px] font-semibold text-accent-dark"
                      : "block rounded-lg px-3 py-2 text-[13px] text-slate transition-colors hover:bg-mist hover:text-ink"
                  }
                >
                  {category.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>

      <div>
        <FilterGroupTitle>价格区间</FilterGroupTitle>
        <ul className="space-y-0.5">
          {PRICE_BANDS.map((band) => {
            const active = activeBand === band.id
            return (
              <li key={band.id}>
                <Link
                  href={catalogHref(query, { band: band.id, page: 1 }, { basePath })}
                  aria-current={active ? "true" : undefined}
                  className={
                    active
                      ? "block rounded-lg bg-accent/10 px-3 py-2 text-[13px] font-semibold text-accent-dark"
                      : "block rounded-lg px-3 py-2 text-[13px] text-slate transition-colors hover:bg-mist hover:text-ink"
                  }
                >
                  {band.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}

/** 移动端横向滑动筛选 chips（类目 + 价格带两组），不占用纵向空间。 */
export function CatalogFilterChips({ query, basePath = "/products" }: BrowserProps) {
  const activeCategory = query.category ?? "all"
  const activeBand = query.band ?? "all"
  const chipClass = (active: boolean) =>
    active
      ? "shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-xs font-semibold text-white"
      : "shrink-0 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs text-ink"
  const scrollerClass =
    "-mx-5 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"

  return (
    <div className="space-y-2 lg:hidden">
      <div className={scrollerClass}>
        <div className="flex w-max gap-2">
          {SHOP_CATEGORIES.map((category) => (
            <Link
              key={category.slug}
              href={catalogHref(query, { category: category.slug, page: 1 }, { basePath })}
              className={chipClass(activeCategory === category.slug)}
            >
              {category.label}
            </Link>
          ))}
        </div>
      </div>
      <div className={scrollerClass}>
        <div className="flex w-max gap-2">
          {PRICE_BANDS.map((band) => (
            <Link
              key={band.id}
              href={catalogHref(query, { band: band.id, page: 1 }, { basePath })}
              className={chipClass(activeBand === band.id)}
            >
              {band.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}

/** 侧栏底部的 B2B 采购服务入口（真实页面，不做虚构优惠券）。 */
export function CatalogHelpCard() {
  return (
    <div className="rounded-xl border border-line bg-mist p-4">
      <p className="text-[13px] font-bold text-ink">批量采购 / 询价</p>
      <p className="mt-1.5 text-xs leading-relaxed text-slate">
        提交规格与数量，由 OFBiz 核算阶梯价、库存与交期，订单全链路可追溯。
      </p>
      <div className="mt-3 space-y-2">
        <Link
          href="/quote"
          className="block rounded-lg bg-accent px-3 py-2 text-center text-xs font-semibold text-white transition-colors hover:bg-accent-dark"
        >
          获取批量报价
        </Link>
        <Link
          href="/assistant"
          className="block rounded-lg border border-line bg-white px-3 py-2 text-center text-xs text-ink transition-colors hover:border-ink"
        >
          咨询 AI 导购
        </Link>
      </div>
    </div>
  )
}
