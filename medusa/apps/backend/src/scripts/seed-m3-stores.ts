/**
 * M3-A 店铺主数据幂等种子。
 *
 * 运行：npx medusa exec ./src/scripts/seed-m3-stores.ts
 * 重复执行按 code upsert，不会创建重复店铺。OFBiz ProductStore 由
 * plugins/carpai-erp/data/CarpaiErpSeedData.xml 的 M3_* 种子提供。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { STORE_PROFILE_MODULE } from "../modules/store-profile"
import { M3_STORES } from "../lib/m3-multi-store"

interface StoreProfileServiceLike {
  listStoreProfiles(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<{ id: string; code: string }>>
  createStoreProfiles(input: Record<string, unknown>): Promise<unknown>
  updateStoreProfiles(input: Record<string, unknown>): Promise<unknown>
}

export default async function seedM3Stores({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const service = container.resolve(STORE_PROFILE_MODULE) as StoreProfileServiceLike

  let created = 0
  let updated = 0

  for (const store of M3_STORES) {
    const [existing] = await service.listStoreProfiles({ code: store.code }, { take: 1 })
    const payload = {
      code: store.code,
      name: store.name,
      ofbiz_store_id: store.ofbizStoreId,
      ofbiz_facility_id: store.ofbizFacilityId ?? null,
      ofbiz_party_id: store.ofbizPartyId ?? null,
      currency_code: store.currencyCode,
      status: store.status,
      metadata: {
        m3_seed: true,
        industry: store.industry ?? null,
      },
    }

    if (existing) {
      await service.updateStoreProfiles({ id: existing.id, ...payload })
      updated += 1
      logger.info(`[m3-stores] updated ${store.code} -> OFBiz ${store.ofbizStoreId}`)
    } else {
      await service.createStoreProfiles(payload)
      created += 1
      logger.info(`[m3-stores] created ${store.code} -> OFBiz ${store.ofbizStoreId}`)
    }
  }

  logger.info(`[m3-stores] done: ${M3_STORES.length} stores, created=${created}, updated=${updated}`)
}
