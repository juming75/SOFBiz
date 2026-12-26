import type { MedusaContainer } from "@medusajs/framework/types"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import type { LiveOrderAttributionResult } from "../modules/ofbiz-adapter/live-types"
import { ensureOfbizOrderExists, toOfbizChannelOrderId } from "./erp-order-sync"

export { toOfbizChannelOrderId }

interface AdapterLike {
  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: { channelOrderId?: string; liveRoomId?: string; anchorType?: string }
  ): Promise<LiveOrderAttributionResult>
}

export interface LiveAttributionInput {
  orderId: string
  liveSessionId: string
  liveRoomId?: string | null
  anchorType?: string | null
}

/**
 * 直播归因桥接：订单创建/映射/幂等由通用 erp-order-sync 负责，
 * 本函数只在 OFBiz 销售订单确认存在后写直播属性与计数。
 */
export async function ensureOfbizOrderAndAttribution(
  container: MedusaContainer,
  input: LiveAttributionInput
): Promise<LiveOrderAttributionResult> {
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const payload = {
    channelOrderId: toOfbizChannelOrderId(input.orderId),
    ...(input.liveRoomId ? { liveRoomId: input.liveRoomId } : {}),
    anchorType: (input.anchorType || "ROBOT").toUpperCase(),
  }

  try {
    return await adapter.recordLiveOrderAttribution(input.liveSessionId, payload)
  } catch (error) {
    if (!isOrderNotFoundError(error)) {
      throw error
    }
  }

  await ensureOfbizOrderExists(container, input.orderId)
  return adapter.recordLiveOrderAttribution(input.liveSessionId, payload)
}

function isOrderNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const err = error as { code?: unknown; message?: unknown }
  if (Number(err.code) === 40401) return true
  const message = typeof err.message === "string" ? err.message : ""
  return message.includes("订单不存在")
}
