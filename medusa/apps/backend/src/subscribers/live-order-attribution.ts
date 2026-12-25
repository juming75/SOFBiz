import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { LIVE_ATTRIBUTION_MODULE } from "../modules/live-attribution"
import { ensureOfbizOrderAndAttribution } from "../lib/live-attribution-bridge"

/** 直播归因在 cart/order metadata 中的键（storefront 写入 cart，completeCart 原样复制到 order） */
export const LIVE_META_KEYS = {
  sessionId: "live_session_id",
  roomId: "live_room_id",
  anchorType: "live_anchor_type",
  cartId: "live_cart_id",
} as const

interface AttributionRecord {
  id: string
  order_id: string
  live_session_id: string
  status: "pending" | "synced" | "failed"
}

interface AttributionServiceLike {
  recordAttribution(input: {
    order_id: string
    cart_id?: string | null
    live_session_id: string
    live_room_id?: string | null
    anchor_type?: string
    payload?: Record<string, unknown> | null
  }): Promise<{ record: AttributionRecord; created: boolean }>
  updateLiveOrderAttributions(input: Record<string, unknown>): Promise<unknown>
}

function pickString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/**
 * 订单成立后回写直播归因（T8 方案 B）：
 * 1) 仅处理 cart metadata 带 live_session_id 的订单，普通订单直接返回；
 * 2) 归因先落 Medusa live_order_attribution（order_id 唯一，幂等）；
 * 3) 回写 OFBiz 前若 OFBiz 尚无对应外部订单，先按订单快照创建 OFBiz 销售订单（外键 = Medusa order.id），
 *    再写 OrderAttribute 并累加小黄车计数；失败只标 failed + 告警，
 *    不影响已成立订单，由管理端「重试」或「对账校准」补偿。
 */
export default async function liveOrderAttributionHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event?.data?.id
  if (!orderId) return

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

  try {
    const orderModule = container.resolve(Modules.ORDER)
    const order = await orderModule.retrieveOrder(orderId)
    const metadata = (order?.metadata ?? {}) as Record<string, unknown>
    const liveSessionId =
      pickString(metadata[LIVE_META_KEYS.sessionId]) ?? pickString(metadata.liveSessionId)
    if (!liveSessionId) return

    const liveRoomId =
      pickString(metadata[LIVE_META_KEYS.roomId]) ?? pickString(metadata.liveRoomId)
    const anchorType =
      pickString(metadata[LIVE_META_KEYS.anchorType]) ?? pickString(metadata.anchorType) ?? "ROBOT"
    const cartId = pickString(metadata[LIVE_META_KEYS.cartId])

    const attributionService = container.resolve(
      LIVE_ATTRIBUTION_MODULE
    ) as AttributionServiceLike
    const { record } = await attributionService.recordAttribution({
      order_id: orderId,
      cart_id: cartId,
      live_session_id: liveSessionId,
      live_room_id: liveRoomId,
      anchor_type: anchorType,
      payload: { cart_metadata: metadata },
    })
    if (record.status === "synced") return

    try {
      const result = await ensureOfbizOrderAndAttribution(container, {
        orderId,
        liveSessionId,
        liveRoomId,
        anchorType,
      })
      await attributionService.updateLiveOrderAttributions({
        id: record.id,
        status: "synced",
        ofbiz_order_id: result?.orderId ?? null,
        ofbiz_synced_at: new Date(),
        last_error: null,
      })
      logger.info(
        `[live-attribution] synced order=${orderId} session=${liveSessionId} ofbiz=${result?.orderId}`
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await attributionService.updateLiveOrderAttributions({
        id: record.id,
        status: "failed",
        last_error: message.slice(0, 500),
      })
      logger.warn(
        `[live-attribution] OFBiz attribution write failed, order=${orderId} session=${liveSessionId}: ${message}`
      )
    }
  } catch (error) {
    // 归因链路异常不得反噬下单主流程
    logger.error(
      `[live-attribution] order.placed handler failed, order=${orderId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
