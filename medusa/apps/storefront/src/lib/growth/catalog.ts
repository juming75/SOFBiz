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

interface ErpLinkedProduct {
  metadata?: Record<string, unknown> | null
}

/**
 * 首页/ERP 货架只展示已与 OFBiz 挂接（metadata.ofbiz_product_id）的商品。
 * 演示 seed 商品即使仍为 published 也不会占据首页前四席。
 */
export function isErpLinkedProduct(product: ErpLinkedProduct): boolean {
  const erpProductId = product.metadata?.ofbiz_product_id
  return typeof erpProductId === "string" && erpProductId.length > 0
}

/**
 * 店铺类目：工业品按 ERP 编码前缀归并出的店内分类（单一自营店模型）。
 * 后台将来写入 metadata.shop_category 时优先使用显式值。
 */
export const SHOP_CATEGORIES = [
  { slug: "all", label: "全部宝贝" },
  { slug: "packaging", label: "包装耗材" },
  { slug: "cable", label: "连接线缆" },
  { slug: "sensor", label: "传感检测" },
  { slug: "steel", label: "钢材原料" },
  { slug: "industrial", label: "其他工业品" },
] as const

export type ShopCategorySlug = Exclude<(typeof SHOP_CATEGORIES)[number]["slug"], "all">

const SHOP_CATEGORY_SLUGS = SHOP_CATEGORIES.map((item) => item.slug)

const CATEGORY_BY_CODE: Array<{ pattern: RegExp; slug: ShopCategorySlug }> = [
  { pattern: /^(CTN|BOX|CARTON)/i, slug: "packaging" },
  { pattern: /^(CBL|CABLE)/i, slug: "cable" },
  { pattern: /^(SEN|SENSOR)/i, slug: "sensor" },
  { pattern: /^(STL|STEEL)/i, slug: "steel" },
]

/** 列表页/店铺页共用的价格带（CNY 主单位，与 calculated_amount 同口径）。 */
export const PRICE_BANDS = [
  { id: "all", label: "全部价格", min: null, max: null },
  { id: "under50", label: "¥50 以下", min: null, max: 50 },
  { id: "50to200", label: "¥50 - 200", min: 50, max: 200 },
  { id: "over200", label: "¥200 以上", min: 200, max: null },
] as const

export type PriceBandId = (typeof PRICE_BANDS)[number]["id"]

const PRICE_BAND_IDS = PRICE_BANDS.map((band) => band.id)

export interface CatalogQuery {
  q: string
  page: number
  sort: CatalogSort
  collection?: string
  type?: string
  category?: (typeof SHOP_CATEGORIES)[number]["slug"]
  band?: PriceBandId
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

  const categoryRaw = (firstValue(raw.category) ?? "").trim().toLowerCase()
  const category = (SHOP_CATEGORY_SLUGS as readonly string[]).includes(categoryRaw)
    ? (categoryRaw as CatalogQuery["category"])
    : "all"

  const bandRaw = (firstValue(raw.band) ?? "").trim().toLowerCase()
  const band = (PRICE_BAND_IDS as readonly string[]).includes(bandRaw)
    ? (bandRaw as PriceBandId)
    : "all"

  return { q, page, sort, collection, type, category, band }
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

/** 构造保留筛选条件的翻页/排序链接；店铺页可传 basePath=/shop 复用同一套状态。 */
export function catalogHref(
  params: CatalogQuery,
  overrides: Partial<Pick<CatalogQuery, "page" | "sort" | "category" | "band">> = {},
  options: { basePath?: string } = {}
): string {
  const search = new URLSearchParams()
  if (params.q) search.set("q", params.q)
  if (params.collection) search.set("collection", params.collection)
  const sort = overrides.sort ?? params.sort
  if (sort && sort !== "newest") search.set("sort", sort)
  const category = overrides.category ?? params.category
  if (category && category !== "all") search.set("category", category)
  const band = overrides.band ?? params.band
  if (band && band !== "all") search.set("band", band)
  const page = overrides.page ?? params.page
  if (page > 1) search.set("page", String(page))
  const query = search.toString()
  const basePath = options.basePath ?? "/products"
  return query ? `${basePath}?${query}` : basePath
}

export interface CatalogProductLike {
  title: string
  handle?: string | null
  metadata?: Record<string, unknown> | null
  variants?: Array<{
    sku?: string | null
    calculated_price?: { calculated_amount?: number | null } | null
  }> | null
}

/** 取商品对外展示的 ERP/商品编码：商品级挂接 → 首个变体 SKU → handle 大写。 */
export function productErpCode(product: CatalogProductLike): string {
  const linked = product.metadata?.ofbiz_product_id
  if (typeof linked === "string" && linked.trim()) return linked.trim()
  const sku = product.variants?.find((variant) => variant?.sku)?.sku
  if (sku) return sku
  return product.handle ? product.handle.toUpperCase() : ""
}

/** 推断商品的店铺类目：显式 metadata.shop_category 优先，否则按 ERP 编码前缀。 */
export function shopCategoryOf(product: CatalogProductLike): ShopCategorySlug {
  const explicit = product.metadata?.shop_category
  if (
    typeof explicit === "string" &&
    (SHOP_CATEGORY_SLUGS as readonly string[]).includes(explicit) &&
    explicit !== "all"
  ) {
    return explicit as ShopCategorySlug
  }
  const code = productErpCode(product)
  return CATEGORY_BY_CODE.find((entry) => entry.pattern.test(code))?.slug ?? "industrial"
}

/** 类目 + 价格带过滤；无价格商品在具体价格带中不展示，在“全部价格”中保留。 */
export function filterCatalogProducts<T extends CatalogProductLike>(
  products: T[],
  filters: { category?: string | null; band?: string | null }
): T[] {
  const category = filters.category && filters.category !== "all" ? filters.category : null
  const band = filters.band && filters.band !== "all" ? filters.band : null
  const bandDef = band ? PRICE_BANDS.find((item) => item.id === band) : undefined
  return products.filter((product) => {
    if (category && shopCategoryOf(product) !== category) return false
    if (band && bandDef) {
      const amount = minVariantPrice(product)
      if (amount === null) return false
      if (bandDef.min !== null && amount < bandDef.min) return false
      if (bandDef.max !== null && amount >= bandDef.max) return false
    }
    return true
  })
}
