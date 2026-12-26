import { cookies } from "next/headers"
import type { HttpTypes } from "@medusajs/types"
import { CART_COOKIE } from "../config"
import { sdk } from "../medusa"

export const CART_FIELDS = [
  "*items",
  "*items.product",
  "*items.product.metadata",
  "*items.variant",
  "*items.variant.metadata",
  "*items.variant.product",
  "*items.variant.product.metadata",
  "*items.total",
  "*region",
  "*region.countries",
  "*shipping_methods",
  "*payment_collection",
].join(",")

export async function getCartId() {
  const store = await cookies()
  return store.get(CART_COOKIE)?.value ?? null
}

export async function getCart(): Promise<HttpTypes.StoreCart | null> {
  const id = await getCartId()
  if (!id) {
    return null
  }
  try {
    const { cart } = await sdk.store.cart.retrieve(id, {
      fields: CART_FIELDS,
    })
    return cart
  } catch {
    return null
  }
}

export function countCartItems(cart: HttpTypes.StoreCart | null) {
  if (!cart?.items) {
    return 0
  }
  return cart.items.reduce((total, item) => total + (item.quantity ?? 0), 0)
}

export interface CartLiveSource {
  liveSessionId: string
  liveRoomId: string | null
  anchorType: string
}

/** 读取购物车上的直播归因（来自直播间加购/直播袋结算写入的 cart.metadata） */
export function getCartLiveSource(cart: HttpTypes.StoreCart | null): CartLiveSource | null {
  const metadata = (cart?.metadata ?? {}) as Record<string, unknown>
  const liveSessionId = metadata.live_session_id
  if (typeof liveSessionId !== "string" || !liveSessionId) {
    return null
  }
  return {
    liveSessionId,
    liveRoomId: typeof metadata.live_room_id === "string" ? metadata.live_room_id : null,
    anchorType: typeof metadata.live_anchor_type === "string" ? metadata.live_anchor_type : "ROBOT",
  }
}
