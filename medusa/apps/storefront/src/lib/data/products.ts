import type { HttpTypes } from "@medusajs/types"
import { sdk } from "../medusa"
import { sortProductList, type CatalogSort } from "../growth/catalog"
import { getDefaultRegion } from "./regions"

export const PRODUCT_FIELDS = [
  "id",
  "title",
  "handle",
  "description",
  "thumbnail",
  "collection_id",
  "metadata",
  "created_at",
  "*images",
  "*options",
  "*variants",
  "*variants.options",
  "*variants.calculated_price",
].join(",")

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export async function listProducts(params: {
  q?: string
  page?: number
  limit?: number
  collectionId?: string
  sort?: CatalogSort
}) {
  const region = await getDefaultRegion()
  const limit = clamp(params.limit ?? 12, 1, 48)
  const page = Math.max(1, Math.min(params.page ?? 1, 500))
  const sort: CatalogSort = params.sort ?? "newest"
  const base = {
    region_id: region.id,
    limit,
    fields: PRODUCT_FIELDS,
    q: params.q || undefined,
    collection_id: params.collectionId || undefined,
  }

  // Medusa 不支持按计算价格排序：价格排序时取回上限集合后在内存排序再分页（目录规模受控）
  if (sort === "price_asc" || sort === "price_desc") {
    const { products, count } = await sdk.store.product.list({ ...base, limit: 200 })
    const sorted = sortProductList(products ?? [], sort)
    return {
      products: sorted.slice((page - 1) * limit, page * limit),
      count,
      page,
      limit,
      region,
    }
  }

  const order = sort === "name" ? "title" : "-created_at"
  const { products, count } = await sdk.store.product.list({
    ...base,
    offset: (page - 1) * limit,
    order,
  })
  return { products: products ?? [], count, page, limit, region }
}

/** sitemap 用：分页拉取全部商品 handle */
export async function listAllProductHandles(limit = 100): Promise<
  Array<{ handle: string; updated_at?: string | null }>
> {
  const region = await getDefaultRegion()
  const result: Array<{ handle: string; updated_at?: string | null }> = []
  for (let page = 1; page <= 10; page += 1) {
    const { products, count } = await sdk.store.product.list({
      region_id: region.id,
      limit,
      offset: (page - 1) * limit,
      fields: "id,handle,updated_at",
      order: "-created_at",
    })
    for (const product of products ?? []) {
      if (product.handle) result.push({ handle: product.handle, updated_at: product.updated_at })
    }
    if (result.length >= count || (products ?? []).length < limit) break
  }
  return result
}

export async function getProductByHandle(handle: string) {
  const region = await getDefaultRegion()
  const { products } = await sdk.store.product.list({
    handle,
    region_id: region.id,
    limit: 1,
    fields: PRODUCT_FIELDS,
  })
  return { product: products[0] ?? null, region }
}

export async function listProductsByIds(ids: string[]) {
  if (!ids.length) return []
  const region = await getDefaultRegion()
  const { products } = await sdk.store.product.list({
    id: ids.slice(0, 20),
    region_id: region.id,
    limit: 20,
    fields: PRODUCT_FIELDS,
  })
  return products ?? []
}

/** 相关推荐：优先同集合，其次最新商品，排除当前商品 */
export async function listRelatedProducts(
  product: HttpTypes.StoreProduct,
  limit = 4
): Promise<HttpTypes.StoreProduct[]> {
  const region = await getDefaultRegion()
  const collectionId = (product as { collection_id?: string | null }).collection_id
  const { products } = await sdk.store.product.list({
    region_id: region.id,
    limit: limit + 4,
    fields: PRODUCT_FIELDS,
    order: "-created_at",
    ...(collectionId ? { collection_id: collectionId } : {}),
  })
  return (products ?? []).filter((item) => item.id !== product.id).slice(0, limit)
}

export async function listCollections(limit = 50): Promise<HttpTypes.StoreCollection[]> {
  const { collections } = await sdk.store.collection.list({ limit })
  return collections ?? []
}

export async function getCollectionByHandle(handle: string): Promise<HttpTypes.StoreCollection | null> {
  const { collections } = await sdk.store.collection.list({ handle, limit: 1 })
  return collections?.[0] ?? null
}
