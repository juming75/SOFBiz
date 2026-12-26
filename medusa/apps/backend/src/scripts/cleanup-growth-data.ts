/**
 * 增长域数据保留清理脚本（默认 dry-run，不删除任何数据）。
 *
 * 运行：npx medusa exec ./src/scripts/cleanup-growth-data.ts
 * 实际执行：设置环境变量 GROWTH_CLEANUP_APPLY=1 后再运行（或在命令参数传 --apply）。
 * 保留期：GROWTH_EVENT_RETENTION_DAYS 默认 180；GROWTH_ASSISTANT_RETENTION_DAYS 默认 90。
 * 仅软删除超期的匿名事件与助手消息/会话；RFQ、内容、切片不在此脚本清理范围。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { GROWTH_MODULE } from "../modules/growth"

interface CleanupServiceLike {
  listGrowthEvents(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<{ id: string }>>
  listGrowthAssistantMessages(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<{ id: string }>>
  listGrowthAssistantConversations(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<{ id: string }>>
  deleteGrowthEvents(ids: string[]): Promise<unknown>
  deleteGrowthAssistantMessages(ids: string[]): Promise<unknown>
  deleteGrowthAssistantConversations(ids: string[]): Promise<unknown>
}

function retentionDays(envKey: string, fallback: number): number {
  const parsed = Number(process.env[envKey])
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

export default async function cleanupGrowthData({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const service = container.resolve(GROWTH_MODULE) as unknown as CleanupServiceLike
  const apply =
    process.env.GROWTH_CLEANUP_APPLY === "1" ||
    (Array.isArray(args) && args.includes("--apply"))

  const now = Date.now()
  const eventCutoff = new Date(now - retentionDays("GROWTH_EVENT_RETENTION_DAYS", 180) * 86400000)
  const assistantCutoff = new Date(now - retentionDays("GROWTH_ASSISTANT_RETENTION_DAYS", 90) * 86400000)

  const events = await service.listGrowthEvents({ created_at: { $lt: eventCutoff } }, { take: 20000 })
  const messages = await service.listGrowthAssistantMessages(
    { created_at: { $lt: assistantCutoff } },
    { take: 20000 }
  )
  const conversations = await service.listGrowthAssistantConversations(
    { created_at: { $lt: assistantCutoff } },
    { take: 20000 }
  )

  logger.info(
    `[growth-cleanup] apply=${apply} events=${events.length} messages=${messages.length} conversations=${conversations.length}`
  )

  if (!apply) {
    logger.info("[growth-cleanup] dry-run：未删除任何数据（设置 GROWTH_CLEANUP_APPLY=1 或传 --apply 才执行）")
    return
  }

  if (events.length) {
    await service.deleteGrowthEvents(events.map((row) => row.id))
  }
  if (messages.length) {
    await service.deleteGrowthAssistantMessages(messages.map((row) => row.id))
  }
  if (conversations.length) {
    await service.deleteGrowthAssistantConversations(conversations.map((row) => row.id))
  }
  logger.info("[growth-cleanup] done: 超期匿名数据已软删除")
}
