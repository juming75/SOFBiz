import type { HttpTypes } from "@medusajs/types"
import { authHeaders, getAuthToken } from "../auth"
import { sdk } from "../medusa"

export const ORDER_FIELDS = [
  "id",
  "display_id",
  "status",
  "payment_status",
  "fulfillment_status",
  "email",
  "currency_code",
  "subtotal",
  "shipping_total",
  "tax_total",
  "total",
  "created_at",
  "*items",
  "*items.variant",
  "*items.total",
  "*shipping_address",
  "*billing_address",
  "*shipping_methods",
].join(",")

export async function getOrder(
  id: string
): Promise<HttpTypes.StoreOrder | null> {
  if (!id.startsWith("order_")) {
    return null
  }
  try {
    const token = await getAuthToken()
    const { order } = await sdk.store.order.retrieve(
      id,
      { fields: ORDER_FIELDS },
      authHeaders(token)
    )
    return order
  } catch {
    return null
  }
}

export async function listCustomerOrders(
  limit = 20
): Promise<{ orders: HttpTypes.StoreOrder[]; count: number }> {
  const token = await getAuthToken()
  if (!token) {
    return { orders: [], count: 0 }
  }
  try {
    const { orders, count } = await sdk.store.order.list(
      { limit, fields: ORDER_FIELDS },
      authHeaders(token)
    )
    return { orders, count }
  } catch {
    return { orders: [], count: 0 }
  }
}
