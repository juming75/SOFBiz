/**
 * 多渠道协同渠道档案幂等种子（STOREFRONT 自营站 + PARK 园区平台试点）。
 *
 * 运行：npx medusa exec ./src/scripts/seed-channel-accounts.ts
 * 按 code 幂等：已存在的渠道档案不覆盖（保护运营已修改的配置与映射）；
 * 不写入任何真实密钥，PARK 仅写 credentialsRef 环境变量引用名。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHANNEL_HUB_MODULE } from "../modules/channel-hub"
import { CHANNEL_ACCOUNT_SEEDS } from "../lib/channel-hub/seed-accounts"

interface SeedServiceLike {
  seedChannelAccount(
    input: Record<string, unknown>
  ): Promise<{ created: boolean; account: { id: string; code: string } }>
}

export default async function seedChannelAccounts({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const service = container.resolve(CHANNEL_HUB_MODULE) as unknown as SeedServiceLike

  let created = 0
  let skipped = 0
  for (const seed of CHANNEL_ACCOUNT_SEEDS) {
    const result = await service.seedChannelAccount(seed as unknown as Record<string, unknown>)
    if (result.created) created += 1
    else skipped += 1
    logger.info(
      `[channel-seed] ${result.created ? "created" : "skipped"} ${seed.code} (${seed.platform_type}/${seed.adapter_key}/${seed.inventory_mode})`
    )
  }
  logger.info(
    `[channel-seed] done: total=${CHANNEL_ACCOUNT_SEEDS.length}, created=${created}, skipped=${skipped}`
  )
}
