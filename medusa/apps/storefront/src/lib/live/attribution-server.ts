import { cookies } from "next/headers"
import { sdk } from "@/lib/medusa"
import {
  decodeLiveAttribution,
  LIVE_ATTR_COOKIE,
  type LiveAttribution,
} from "./attribution"

/** 服务端读取直播归因 cookie（仅 Server Action / RSC 使用） */
export async function readLiveAttribution(): Promise<LiveAttribution | null> {
  const store = await cookies()
  return decodeLiveAttribution(store.get(LIVE_ATTR_COOKIE)?.value)
}

/** 把直播归因写入购物车 metadata 的键（与 Medusa 订阅器 LIVE_META_KEYS 对齐） */
export const LIVE_CART_META = {
  sessionId: "live_session_id",
  roomId: "live_room_id",
  anchorType: "live_anchor_type",
  cartId: "live_cart_id",
} as const

/**
 * 把直播归因并入购物车 metadata（幂等）。
 * 失败只告警不抛错：归因缺失不应阻断加购主流程，可在管理端对账时排查。
 */
export async function attachLiveAttributionToCart(
  cartId: string,
  attr?: LiveAttribution | null
): Promise<void> {
  const liveAttr = attr ?? (await readLiveAttribution())
  if (!liveAttr) return
  try {
    const { cart } = await sdk.store.cart.retrieve(cartId)
    const metadata = {
      ...(cart.metadata ?? {}),
      [LIVE_CART_META.sessionId]: liveAttr.liveSessionId,
      ...(liveAttr.liveRoomId ? { [LIVE_CART_META.roomId]: liveAttr.liveRoomId } : {}),
      [LIVE_CART_META.anchorType]: (liveAttr.anchorType ?? "ROBOT").toUpperCase(),
      [LIVE_CART_META.cartId]: cartId,
    }
    await sdk.store.cart.update(cartId, { metadata })
  } catch (e) {
    console.warn(
      `[live-attribution] attach to cart failed | cart=${cartId}`,
      e instanceof Error ? e.message : String(e)
    )
  }
}
