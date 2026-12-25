import { sdk } from "../medusa"
import { getDefaultRegion } from "./regions"

export const PRODUCT_FIELDS = [
  "id",
  "title",
  "handle",
  "description",
  "thumbnail",
  "*images",
  "*options",
  "*variants",
  "*variants.options",
  "*variants.calculated_price",
].join(",")

export async function listProducts(params: {
  q?: string
  page?: number
  limit?: number
}) {
  const region = await getDefaultRegion()
  const limit = params.limit ?? 12
  const page = Math.max(1, params.page ?? 1)
  const { products, count } = await sdk.store.product.list({
    region_id: region.id,
    limit,
    offset: (page - 1) * limit,
    q: params.q || undefined,
    fields: PRODUCT_FIELDS,
  })
  return { products, count, page, limit, region }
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
