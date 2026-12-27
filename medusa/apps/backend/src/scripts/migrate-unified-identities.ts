/**
 * 统一登录 Phase 3 历史账号批量迁移与冲突报告。
 *
 * 默认 dry-run（只读，输出计划与冲突报告）：
 *   npx medusa exec ./src/scripts/migrate-unified-identities.ts
 *
 * 显式 apply（写 CarpaiIdentityMap.medusaUserId + 创建 sofbiz provider_identity）：
 *   MIGRATE_UNIFIED_APPLY=1 npx medusa exec ./src/scripts/migrate-unified-identities.ts
 *
 * 可选：MIGRATE_REPORT_PATH=<file> 将 JSON 报告写入临时文件（勿提交到仓库）。
 * 安全约束：不使用真实明文邮箱匹配（OFBiz 仅返回脱敏邮箱与 sha256 哈希，Medusa 侧本地计算哈希）；
 * 不迁移 BUYER；重复/已绑定/缺少 auth_identity 等冲突只报告，不强制覆盖。
 */
import { createHash } from "crypto"
import { writeFileSync } from "fs"
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import type { ErpUnifiedAccount } from "../modules/ofbiz-adapter/types"
import {
  computeUnifiedMigrationPlan,
  type MigrationPlanItem,
} from "../lib/unified-auth-migration"

function sha256Lower(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex")
}

function maskEmail(email: string): string {
  const at = email.indexOf("@")
  if (at <= 0) return "***"
  const name = email.slice(0, at)
  return `${name.slice(0, 1)}***${email.slice(at)}`
}

export default async function migrateUnifiedIdentities({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const apply = ["1", "true", "yes"].includes(
    String(process.env.MIGRATE_UNIFIED_APPLY || "").toLowerCase()
  )
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as unknown as {
    listUnifiedAccounts: () => Promise<{ accounts: ErpUnifiedAccount[]; total: number }>
    bindMedusaIdentity: (payload: {
      userLoginId: string
      medusaUserId: string
    }) => Promise<{
      identityId: string
      userLoginId: string
      partyId?: string
      roleTypeId: string
      medusaUserId: string
    }>
  }
  const userModule = container.resolve(Modules.USER) as unknown as {
    listUsers: (
      filter: Record<string, unknown>,
      config?: Record<string, unknown>
    ) => Promise<Array<{ id: string; email?: string | null }>>
  }
  const authModule = container.resolve(Modules.AUTH) as unknown as {
    listAuthIdentities: (
      filter: Record<string, unknown>,
      config?: Record<string, unknown>
    ) => Promise<Array<{ id: string; app_metadata?: Record<string, unknown> | string | null }>>
    listProviderIdentities: (
      filter: Record<string, unknown>,
      config?: Record<string, unknown>
    ) => Promise<
      Array<{
        id: string
        provider?: string
        entity_id?: string
        auth_identity_id?: string
      }>
    >
    createProviderIdentities: (data: Record<string, unknown>[]) => Promise<unknown>
  }

  const accountsRes = await adapter.listUnifiedAccounts()
  const users = await userModule.listUsers({}, { take: 2000 })
  const identities = await authModule.listAuthIdentities({}, { take: 2000 })
  const providers = await authModule.listProviderIdentities(
    { provider: "sofbiz" },
    { take: 2000 }
  )

  const plan = computeUnifiedMigrationPlan({
    accounts: accountsRes.accounts ?? [],
    users: users
      .filter((user) => typeof user.email === "string" && user.email.trim())
      .map((user) => ({
        id: user.id,
        emailMasked: maskEmail(user.email as string),
        emailHash: sha256Lower(user.email as string),
      })),
    authIdentities: identities.map((identity) => {
      let metadata: Record<string, unknown> = {}
      if (typeof identity.app_metadata === "string") {
        try {
          metadata = JSON.parse(identity.app_metadata) as Record<string, unknown>
        } catch {
          metadata = {}
        }
      } else if (identity.app_metadata && typeof identity.app_metadata === "object") {
        metadata = identity.app_metadata
      }
      const userId = typeof metadata.user_id === "string" ? metadata.user_id : null
      return { id: identity.id, userId }
    }),
    providerIdentities: providers.map((provider) => ({
      id: provider.id,
      provider: provider.provider || "",
      entityId: provider.entity_id || "",
      authIdentityId: provider.auth_identity_id || "",
    })),
  })

  if (apply) {
    for (const item of plan.items) {
      if (item.action !== "MIGRATE") continue
      try {
        if (!item.medusaUserId || !item.authIdentityId) {
          throw new Error("迁移计划缺少 medusaUserId 或 authIdentityId")
        }
        const bound = await adapter.bindMedusaIdentity({
          userLoginId: item.userLoginId,
          medusaUserId: item.medusaUserId,
        })
        await authModule.createProviderIdentities([
          {
            entity_id: item.userLoginId,
            provider: "sofbiz",
            auth_identity_id: item.authIdentityId,
            user_metadata: {
              userLoginId: item.userLoginId,
              roleTypeId: bound.roleTypeId || item.roleTypeId,
              partyId: bound.partyId ?? item.partyId ?? null,
              boundByMedusaUserId: "migration-script",
              migratedAt: new Date().toISOString(),
            },
          },
        ])
        item.applied = true
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const failed: MigrationPlanItem = {
          ...item,
          action: "CONFLICT",
          conflictType: "apply_failed",
          reason: `apply 失败: ${message.slice(0, 300)}`,
          applied: false,
        }
        Object.assign(item, failed)
      }
    }
    plan.summary.migrate = plan.items.filter((item) => item.action === "MIGRATE").length
    plan.summary.conflicts = plan.items.filter((item) => item.action === "CONFLICT").length
  }

  const report = {
    dryRun: !apply,
    generatedAt: new Date().toISOString(),
    summary: plan.summary,
    items: plan.items,
  }
  const reportPath = process.env.MIGRATE_REPORT_PATH
  if (reportPath) {
    writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8")
  }
  logger.info(
    `[unified-auth-migration] dryRun=${report.dryRun} total=${plan.summary.totalAccounts} ` +
      `migrated=${plan.items.filter((item) => item.applied).length} ` +
      `wouldMigrate=${plan.summary.migrate} alreadyBound=${plan.summary.alreadyBound} ` +
      `excludedBuyer=${plan.summary.excludedBuyer} conflicts=${plan.summary.conflicts}`
  )
  console.log(`UNIFIED_AUTH_MIGRATION_REPORT ${JSON.stringify(report)}`)
  const conflicts = plan.items.filter((item) => item.action === "CONFLICT")
  for (const conflict of conflicts) {
    logger.warn(
      `[unified-auth-migration] conflict ${conflict.userLoginId} (${conflict.conflictType}): ${conflict.reason}`
    )
  }
}
