import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { ensureOfbizOrderExists } from "../lib/erp-order-sync"
import { pushAfterSalesCase } from "../lib/erp-after-sales-sync"
import { syncConversionOfbizOrder } from "../lib/seller/attribution-sync"

const MAX_ATTEMPTS = 8

interface OrderSyncRow {
  id: string
  order_id: string
  status: string
  attempts: number
}

interface AfterSaleRow {
  id: string
  status: string
  sync_status: string
  attempts: number
}

interface IntegrationLike {
  listErpOrderSyncs(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<OrderSyncRow[]>
  listErpAfterSalesCases(filter?: Record<string, unknown>, config?: Record<string, unknown>): Promise<AfterSaleRow[]>
}

/** 补偿 OFBiz 短暂不可用导致的订单/售后同步失败；单条失败隔离。 */
export default async function erpIntegrationRetry(container: MedusaContainer) {
  if (!process.env.OFBIZ_REST_URL) return
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const service = container.resolve(ERP_INTEGRATION_MODULE) as IntegrationLike

  const [orderSyncs, afterSales] = await Promise.all([
    service.listErpOrderSyncs({}, { order: { updated_at: "ASC" }, take: 100 }),
    service.listErpAfterSalesCases({}, { order: { updated_at: "ASC" }, take: 100 }),
  ])

  for (const row of orderSyncs) {
    if (row.status === "synced" || row.attempts >= MAX_ATTEMPTS) continue
    try {
      const result = await ensureOfbizOrderExists(container, row.order_id)
      try {
        await syncConversionOfbizOrder(container, row.order_id, result.orderId)
      } catch (syncError) {
        logger.warn(
          `[erp-retry] growth attribution backfill failed for order ${row.order_id}: ${
            syncError instanceof Error ? syncError.message : String(syncError)
          }`
        )
      }
    } catch (error) {
      logger.warn(
        `[erp-retry] order ${row.order_id} failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  for (const row of afterSales) {
    if (row.sync_status === "synced" || row.attempts >= MAX_ATTEMPTS) continue
    try {
      await pushAfterSalesCase(container, row.id)
    } catch (error) {
      logger.warn(
        `[erp-retry] after-sale ${row.id} failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }
}

export const config = {
  name: "erp-integration-retry",
  schedule: "*/5 * * * *",
}
