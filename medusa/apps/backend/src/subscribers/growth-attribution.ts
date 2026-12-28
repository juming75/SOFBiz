import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework/subscribers"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { recordOrderConversion } from "../lib/seller/attribution-sync"

/**
 * 订单成立后记录卖家数据决策层的转化与身份关联（幂等，失败不影响下单）。
 * 与 ofbiz-order-sync 订阅器并行执行，OFBiz 订单号由同步成功后回填。
 */
export default async function growthAttributionHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event?.data?.id
  if (!orderId) return
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const result = await recordOrderConversion(container, orderId)
    if (result.recorded) {
      logger.info(
        `[growth-attribution] order=${orderId} conversion=${result.conversionId} created=${result.created}`
      )
    }
  } catch (error) {
    logger.warn(
      `[growth-attribution] order=${orderId} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
