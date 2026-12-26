/**
 * 商品目录查询参数与排序的纯函数（无 React/Next 依赖，便于表驱动测试）。
 */

export const CATALOG_SORTS = ["newest", "price_asc", "price_desc", "name"] as const
export type CatalogSort = (typeof CATALOG_SORTS)[number]

export const CATALOG_SORT_LABELS: Record<CatalogSort, string> = {
  newest: "最新上架",
  price_asc: "价格从低到高",
  price_desc: "价格从高到低",
  name: "名称排序",
}

const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/

export interface CatalogQuery {
  q: string
  page: number
  sort: CatalogSort
  collection?: string
  type?: string
}

function firstValue(value: unknown): string | undefined {
  if (typeof value === "string") return value
  if (Array.isArray(value) && typeof value[0] === "string") return value[0]
  return undefined
}

/** 服务端参数校验：非法值回退默认，不抛错、不 500 */
export function normalizeCatalogQuery(raw: Record<string, unknown>): CatalogQuery {
  const q = (firstValue(raw.q) ?? "").trim().slice(0, 80)

  const pageRaw = Number.parseInt(firstValue(raw.page) ?? "", 10)
  const page = Number.isFinite(pageRaw) ? Math.min(Math.max(pageRaw, 1), 500) : 1

  const sortRaw = firstValue(raw.sort) as CatalogSort | undefined
  const sort: CatalogSort =
    sortRaw && (CATALOG_SORTS as readonly string[]).includes(sortRaw) ? sortRaw : "newest"

  const collectionRaw = (firstValue(raw.collection) ?? "").trim().toLowerCase()
  const collection = HANDLE_PATTERN.test(collectionRaw) ? collectionRaw : undefined

  const typeRaw = (firstValue(raw.type) ?? "").trim().toUpperCase()
  const type = typeRaw === "GUIDE" || typeRaw === "CASE" || typeRaw === "FAQ" ? typeRaw : undefined

  return { q, page, sort, collection, type }
}

interface SortableProduct {
  title: string
  created_at?: string | Date | null
  variants?: Array<{ calculated_price?: { calculated_amount?: number | null } | null }> | null
}

/** 商品最低起订价（无有效价格返回 null） */
export function minVariantPrice(product: SortableProduct): number | null {
  const amounts = (product.variants ?? [])
    .map((variant) => variant.calculated_price?.calculated_amount)
    .filter((amount): amount is number => typeof amount === "number" && Number.isFinite(amount))
  return amounts.length ? Math.min(...amounts) : null
}

function timeValue(value: string | Date | null | undefined): number {
  if (!value) return 0
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? 0 : date.getTime()
}

/** 对已取回的商品列表排序；无价格/无时间的条目排在最后 */
export function sortProductList<T extends SortableProduct>(products: T[], sort: CatalogSort): T[] {
  const list = [...products]
  if (sort === "name") {
    return list.sort((left, right) => left.title.localeCompare(right.title, "zh-CN"))
  }
  if (sort === "newest") {
    return list.sort((left, right) => timeValue(right.created_at) - timeValue(left.created_at))
  }
  const direction = sort === "price_asc" ? 1 : -1
  return list.sort((left, right) => {
    const leftPrice = minVariantPrice(left)
    const rightPrice = minVariantPrice(right)
    if (leftPrice === null && rightPrice === null) return 0
    if (leftPrice === null) return 1
    if (rightPrice === null) return -1
    return (leftPrice - rightPrice) * direction
  })
}

/** 构造保留筛选条件的翻页链接 */
export function catalogHref(
  params: CatalogQuery,
  overrides: Partial<Pick<CatalogQuery, "page">> = {}
): string {
  const search = new URLSearchParams()
  if (params.q) search.set("q", params.q)
  if (params.collection) search.set("collection", params.collection)
  if (params.sort !== "newest") search.set("sort", params.sort)
  const page = overrides.page ?? params.page
  if (page > 1) search.set("page", String(page))
  const query = search.toString()
  return query ? `/products?${query}` : "/products"
}
