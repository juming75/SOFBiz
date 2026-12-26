/**
 * 增长域示例内容幂等种子（6 篇：2 指南 / 2 案例 / 2 FAQ）。
 *
 * 运行：npx medusa exec ./src/scripts/seed-growth-content.ts
 * 按 slug 幂等：已存在的内容不覆盖（保护运营编辑）；重复执行不产生重复记录。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { GROWTH_MODULE } from "../modules/growth"
import { GROWTH_SEED_CONTENTS } from "../lib/growth/seed-content"

interface SeedServiceLike {
  seedContent(input: Record<string, unknown>): Promise<{ created: boolean }>
}

export default async function seedGrowthContent({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const service = container.resolve(GROWTH_MODULE) as unknown as SeedServiceLike

  let created = 0
  let skipped = 0
  for (const content of GROWTH_SEED_CONTENTS) {
    const result = await service.seedContent(content as unknown as Record<string, unknown>)
    if (result.created) created += 1
    else skipped += 1
    logger.info(`[growth-seed] ${result.created ? "created" : "skipped"} ${content.slug}`)
  }
  logger.info(
    `[growth-seed] done: total=${GROWTH_SEED_CONTENTS.length}, created=${created}, skipped=${skipped}`
  )
}
