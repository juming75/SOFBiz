/**
 * 统一登录 Phase 3 历史账号迁移规划纯函数（不依赖数据库/容器/网络）。
 * 匹配顺序：已有 sofbiz provider_identity（已绑）→ 邮箱哈希匹配 Medusa 管理员 → 冲突检测。
 * 所有写操作由迁移脚本在 apply 模式显式执行；默认 dry-run 并输出冲突报告。
 */

export type MigrationAction =
  | "MIGRATE"
  | "ALREADY_BOUND"
  | "EXCLUDED_BUYER"
  | "SKIP_DISABLED"
  | "SKIP_NO_MATCH"
  | "CONFLICT"

export interface MigrationAccount {
  userLoginId: string
  roleTypeId: string
  partyId?: string | null
  enabled: boolean
  emailMasked?: string | null
  emailHash?: string | null
  medusaUserId?: string | null
}

export interface MigrationMedusaUser {
  id: string
  emailMasked?: string | null
  emailHash: string
}

export interface MigrationAuthIdentity {
  id: string
  userId: string | null
}

export interface MigrationProviderIdentity {
  id: string
  provider: string
  entityId: string
  authIdentityId: string
}

export interface MigrationPlanInput {
  accounts: MigrationAccount[]
  users: MigrationMedusaUser[]
  authIdentities: MigrationAuthIdentity[]
  providerIdentities: MigrationProviderIdentity[]
}

export interface MigrationPlanItem {
  userLoginId: string
  roleTypeId: string
  partyId: string | null
  medusaUserId: string | null
  medusaEmailMasked: string | null
  authIdentityId: string | null
  action: MigrationAction
  reason: string
  conflictType: string | null
  applied?: boolean
}

export interface MigrationPlanSummary {
  totalAccounts: number
  migrate: number
  alreadyBound: number
  excludedBuyer: number
  skippedDisabled: number
  skippedNoMatch: number
  conflicts: number
}

export interface MigrationPlan {
  items: MigrationPlanItem[]
  summary: MigrationPlanSummary
}

const SOFBIZ_PROVIDER = "sofbiz"
const ELIGIBLE_ROLES = new Set(["FACTORY", "MERCHANT"])

export function computeUnifiedMigrationPlan(input: MigrationPlanInput): MigrationPlan {
  const accounts = [...(input.accounts ?? [])].sort((a, b) =>
    a.userLoginId.localeCompare(b.userLoginId)
  )
  const users = input.users ?? []
  const authIdentities = input.authIdentities ?? []
  const providers = (input.providerIdentities ?? []).filter((item) => item.provider === SOFBIZ_PROVIDER)

  const providerByEntity = new Map<string, MigrationProviderIdentity>()
  const providersByAuthIdentity = new Map<string, MigrationProviderIdentity[]>()
  for (const provider of providers) {
    providerByEntity.set(provider.entityId, provider)
    const list = providersByAuthIdentity.get(provider.authIdentityId) ?? []
    list.push(provider)
    providersByAuthIdentity.set(provider.authIdentityId, list)
  }
  const authIdentityById = new Map(authIdentities.map((item) => [item.id, item]))
  const authIdentitiesByUser = new Map<string, MigrationAuthIdentity[]>()
  for (const identity of authIdentities) {
    if (!identity.userId) continue
    const list = authIdentitiesByUser.get(identity.userId) ?? []
    list.push(identity)
    authIdentitiesByUser.set(identity.userId, list)
  }
  const usersByHash = new Map<string, MigrationMedusaUser[]>()
  for (const user of users) {
    if (!user.emailHash) continue
    const list = usersByHash.get(user.emailHash) ?? []
    list.push(user)
    usersByHash.set(user.emailHash, list)
  }
  const eligibleAccountsByHash = new Map<string, MigrationAccount[]>()
  for (const account of accounts) {
    if (!ELIGIBLE_ROLES.has(account.roleTypeId) || !account.enabled || !account.emailHash) continue
    const list = eligibleAccountsByHash.get(account.emailHash) ?? []
    list.push(account)
    eligibleAccountsByHash.set(account.emailHash, list)
  }

  const items: MigrationPlanItem[] = []
  for (const account of accounts) {
    const base: MigrationPlanItem = {
      userLoginId: account.userLoginId,
      roleTypeId: account.roleTypeId,
      partyId: account.partyId ?? null,
      medusaUserId: account.medusaUserId ?? null,
      medusaEmailMasked: null,
      authIdentityId: null,
      action: "SKIP_NO_MATCH",
      reason: "",
      conflictType: null,
    }

    if (account.roleTypeId === "BUYER") {
      items.push({ ...base, action: "EXCLUDED_BUYER", reason: "buyer_not_admin" })
      continue
    }
    if (!ELIGIBLE_ROLES.has(account.roleTypeId)) {
      items.push({ ...base, action: "SKIP_NO_MATCH", reason: "unsupported_role" })
      continue
    }
    if (!account.enabled) {
      items.push({ ...base, action: "SKIP_DISABLED", reason: "account_disabled" })
      continue
    }

    const existingProvider = providerByEntity.get(account.userLoginId)
    if (existingProvider) {
      const linked = authIdentityById.get(existingProvider.authIdentityId)
      if (linked?.userId) {
        items.push({
          ...base,
          medusaUserId: linked.userId,
          action: "ALREADY_BOUND",
          reason: "provider_identity_exists",
        })
      } else {
        items.push({
          ...base,
          action: "CONFLICT",
          conflictType: "orphan_provider_identity",
          reason: "sofbiz provider_identity 未关联有效 auth_identity.user",
        })
      }
      continue
    }

    if (account.medusaUserId) {
      items.push({
        ...base,
        action: "CONFLICT",
        conflictType: "identity_map_bound_without_provider",
        reason: "CarpaiIdentityMap 已有 medusaUserId 但 Medusa 缺少 sofbiz provider_identity",
      })
      continue
    }

    if (!account.emailHash) {
      items.push({ ...base, action: "SKIP_NO_MATCH", reason: "missing_email" })
      continue
    }

    const sameEmailAccounts = eligibleAccountsByHash.get(account.emailHash) ?? []
    if (sameEmailAccounts.length > 1) {
      items.push({
        ...base,
        action: "CONFLICT",
        conflictType: "duplicate_ofbiz_email",
        reason: `多个 OFBiz 业务账号使用同一邮箱哈希（${sameEmailAccounts
          .map((item) => item.userLoginId)
          .join(",")}）`,
      })
      continue
    }

    const matchedUsers = usersByHash.get(account.emailHash) ?? []
    if (matchedUsers.length === 0) {
      items.push({ ...base, action: "SKIP_NO_MATCH", reason: "no_medusa_user" })
      continue
    }
    if (matchedUsers.length > 1) {
      items.push({
        ...base,
        action: "CONFLICT",
        conflictType: "duplicate_medusa_email",
        reason: `多个 Medusa 管理员使用同一邮箱（${matchedUsers.map((item) => item.id).join(",")}）`,
      })
      continue
    }
    const user = matchedUsers[0]
    const identities = authIdentitiesByUser.get(user.id) ?? []
    if (identities.length === 0) {
      items.push({
        ...base,
        medusaUserId: user.id,
        medusaEmailMasked: user.emailMasked ?? null,
        action: "CONFLICT",
        conflictType: "missing_auth_identity",
        reason: "匹配到的 Medusa 管理员缺少 auth_identity",
      })
      continue
    }
    if (identities.length > 1) {
      items.push({
        ...base,
        medusaUserId: user.id,
        medusaEmailMasked: user.emailMasked ?? null,
        action: "CONFLICT",
        conflictType: "ambiguous_auth_identity",
        reason: "匹配到的 Medusa 管理员存在多个 auth_identity",
      })
      continue
    }
    const identity = identities[0]
    const boundProviders = providersByAuthIdentity.get(identity.id) ?? []
    if (boundProviders.length > 0) {
      items.push({
        ...base,
        medusaUserId: user.id,
        medusaEmailMasked: user.emailMasked ?? null,
        authIdentityId: identity.id,
        action: "CONFLICT",
        conflictType: "user_already_bound",
        reason: `该 Medusa 管理员已绑定其他 OFBiz 账号（${boundProviders
          .map((item) => item.entityId)
          .join(",")}）`,
      })
      continue
    }
    items.push({
      ...base,
      medusaUserId: user.id,
      medusaEmailMasked: user.emailMasked ?? null,
      authIdentityId: identity.id,
      action: "MIGRATE",
      reason: "email_hash_matched",
    })
  }

  const summary: MigrationPlanSummary = {
    totalAccounts: items.length,
    migrate: items.filter((item) => item.action === "MIGRATE").length,
    alreadyBound: items.filter((item) => item.action === "ALREADY_BOUND").length,
    excludedBuyer: items.filter((item) => item.action === "EXCLUDED_BUYER").length,
    skippedDisabled: items.filter((item) => item.action === "SKIP_DISABLED").length,
    skippedNoMatch: items.filter((item) => item.action === "SKIP_NO_MATCH").length,
    conflicts: items.filter((item) => item.action === "CONFLICT").length,
  }
  return { items, summary }
}
