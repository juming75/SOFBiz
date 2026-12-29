/**
 * 手动触发一次 OFBiz 目录/价格同步（等价于 ofbiz-catalog-sync 定时任务立即执行）：
 *
 *   npx medusa exec ./src/scripts/sync-ofbiz-catalog.ts
 *
 * 定时任务定义见 src/jobs/ofbiz-sync.ts（每 30 分钟一次）。
 * 用于价格链路修复后的即时补数，以及本地/预发环境的手工对账同步。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import ofbizCatalogSync from "../jobs/ofbiz-sync"

export default async function syncOfbizCatalog({ container }: ExecArgs) {
  await ofbizCatalogSync(container)
}
