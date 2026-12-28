import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ensureOfbizOrderExists } from "../lib/erp-order-sync"
import { syncConversionOfbizOrder } from "../lib/seller/attribution-sync"

/**
 * 所有 Medusa 订单成立后可靠回写 OFBiz。
 * 失败只记录 erp_order_sync.failed，不影响已成立订单；管理端/定时任务负责补偿。
 */
export default async function ofbizOrderSyncHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event?.data?.id
  if (!orderId) return

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const result = await ensureOfbizOrderExists(container, orderId)
    logger.info(
      `[erp-order-sync] order=${orderId} ofbiz=${result.orderId} reused=${result.reused}`
    )
    try {
      await syncConversionOfbizOrder(container, orderId, result.orderId)
    } catch (syncError) {
      logger.warn(
        `[growth-attribution] backfill ofbiz_order_id failed: ${
          syncError instanceof Error ? syncError.message : String(syncError)
        }`
      )
    }
  } catch (error) {
    logger.warn(
      `[erp-order-sync] order=${orderId} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
