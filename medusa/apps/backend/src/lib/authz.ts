import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { STORE_PROFILE_MODULE } from "../modules/store-profile"
import { getErpAdminActor, recordErpAdminAudit } from "./erp-admin-audit"
import type { ChannelAccountRecord } from "./channel-hub/types"

/**
 * SOFBiz 统一业务角色与模块权限守卫（Unified Auth Phase 3）。
 * 与 Storefront `src/lib/auth-roles.ts` 和 `.trae/specs/sofbiz-unified-auth/spec.md` 保持一致；
 * 默认拒绝：未绑定统一登录角色、未登记 capability 或跨店铺/主体越权访问一律 40303。
 */

export const SOFBIZ_ROLES = ["FACTORY", "MERCHANT", "BUYER"] as const
export type SofbizRole = (typeof SOFBIZ_ROLES)[number]

export type Capability =
  | "erp.access"
  | "shop.browse"
  | "shop.checkout"
  | "merchant.admin"
  | "carpai.tools"
  | "account.manage"
  | "merchant.seller"
  | "merchant.onboarding.review"

export type PermissionLevel = "allow" | "conditional" | "deny"

export const ROLE_PERMISSION_MATRIX: Record<SofbizRole, Record<Capability, PermissionLevel>> = {
  FACTORY: {
    "erp.access": "conditional",
    "shop.browse": "conditional",
    "shop.checkout": "conditional",
    "merchant.admin": "conditional",
    "carpai.tools": "conditional",
    "account.manage": "allow",
    "merchant.seller": "conditional",
    "merchant.onboarding.review": "conditional",
  },
  MERCHANT: {
    "erp.access": "conditional",
    "shop.browse": "allow",
    "shop.checkout": "allow",
    "merchant.admin": "allow",
    "carpai.tools": "conditional",
    "account.manage": "allow",
    "merchant.seller": "allow",
    "merchant.onboarding.review": "deny",
  },
  BUYER: {
    "erp.access": "deny",
    "shop.browse": "allow",
    "shop.checkout": "allow",
    "merchant.admin": "deny",
    "carpai.tools": "conditional",
    "account.manage": "allow",
    "merchant.seller": "conditional",
    "merchant.onboarding.review": "deny",
  },
}

export function isSofbizRole(value: unknown): value is SofbizRole {
  return typeof value === "string" && (SOFBIZ_ROLES as readonly string[]).includes(value)
}

export function pickPrimaryRole(roles: readonly string[]): SofbizRole | null {
  const set = new Set(roles)
  if (set.has("MERCHANT")) return "MERCHANT"
  if (set.has("FACTORY")) return "FACTORY"
  if (set.has("BUYER")) return "BUYER"
  return null
}

export function getCapabilityLevel(role: SofbizRole, capability: Capability): PermissionLevel {
  return ROLE_PERMISSION_MATRIX[role]?.[capability] ?? "deny"
}

export function hasCapability(role: SofbizRole, capability: Capability): boolean {
  return getCapabilityLevel(role, capability) !== "deny"
}

export interface AdminModuleRule {
  module: string
  capability: Capability
}

export interface AuthzActor {
  actorId: string
  userLoginId: string | null
  roleTypeId: SofbizRole
  partyId: string | null
}

export interface AccessDecision {
  allowed: boolean
  statusCode: number
  code: number
  message: string
  capability?: Capability
  level?: PermissionLevel
  reason?: string
}

/** 引导绑定当前管理员账号的无角色接口（否则首次绑定会被角色守卫锁死）。 */
const BOOTSTRAP_ADMIN_PATHS = new Set(["/admin/erp/sso/bind"])

/**
 * 模块/路由级 capability 解析：
 * - `/admin/erp/*` → `erp.access`
 * - 其他 `/admin/*`（渠道/直播/增长/商户后台等写读接口）→ `merchant.admin`
 * - 未登记的 capability 默认拒绝由 evaluateModuleAccess 处理。
 */
export function resolveAdminModuleRule(path: string | null | undefined): AdminModuleRule | null {
  const clean = (path || "").split("?")[0].replace(/\/+$/, "") || "/"
  if (BOOTSTRAP_ADMIN_PATHS.has(clean)) return null
  if (clean === "/admin/erp" || clean.startsWith("/admin/erp/")) {
    return { module: "erp", capability: "erp.access" }
  }
  // ONB-1 商家入驻审核台：平台审核能力（FACTORY 条件放行，MERCHANT/BUYER 拒绝）；
  // OFBiz 侧另有 CARPAI_ONB_REVIEWER 组做服务端二次鉴权（BFF reviewer surface）。
  if (clean === "/admin/onboarding" || clean.startsWith("/admin/onboarding/")) {
    return { module: "merchant-onboarding", capability: "merchant.onboarding.review" }
  }
  if (clean === "/admin" || clean.startsWith("/admin/")) {
    return { module: "merchant-admin", capability: "merchant.admin" }
  }
  return null
}

export function evaluateModuleAccess(
  roleTypeId: string | null | undefined,
  capability: Capability
): AccessDecision {
  if (!isSofbizRole(roleTypeId)) {
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: "当前账号未绑定统一登录业务角色（或角色无效），默认拒绝访问管理端",
      capability,
      reason: "missing_or_invalid_role",
    }
  }
  const level = getCapabilityLevel(roleTypeId, capability)
  if (level === "deny") {
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: `统一登录角色 ${roleTypeId} 无权访问 ${capability}`,
      capability,
      level,
      reason: "role_capability_denied",
    }
  }
  return {
    allowed: true,
    statusCode: 200,
    code: 0,
    message: "ok",
    capability,
    level,
  }
}

export interface StoreScopeDecision {
  allowed: boolean
  statusCode: number
  code: number
  message: string
}

/**
 * 数据范围校验（店铺/主体）：
 * - 资源未绑定主体：允许；
 * - 操作者未绑定 party：仅 FACTORY（平台/企业级管理员）允许，MERCHANT 默认拒绝；
 * - 已绑定双方 party 必须一致，否则 40303。
 */
export function evaluateStoreScope(
  roleTypeId: SofbizRole | null | undefined,
  actorPartyId: string | null | undefined,
  resourcePartyId: string | null | undefined
): StoreScopeDecision {
  if (!resourcePartyId) {
    return { allowed: true, statusCode: 200, code: 0, message: "ok" }
  }
  if (!roleTypeId) {
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: "当前账号未绑定统一登录业务角色，无法访问店铺/主体数据",
    }
  }
  if (!actorPartyId) {
    if (roleTypeId === "FACTORY") {
      return { allowed: true, statusCode: 200, code: 0, message: "ok" }
    }
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: "当前商户账号未绑定所属主体，禁止访问店铺/主体数据",
    }
  }
  if (actorPartyId !== resourcePartyId) {
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: "当前账号无权访问其他店铺/主体数据（跨店越权）",
    }
  }
  return { allowed: true, statusCode: 200, code: 0, message: "ok" }
}

const actorCache = new WeakMap<object, AuthzActor | null>()

function asRecord(value: unknown): Record<string, unknown> {
  if (!value) return {}
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : {}
}

/**
 * 从 Medusa auth_identity → provider_identity(provider='sofbiz') 解析当前管理员的统一角色。
 * 无绑定或角色元数据缺失返回 null（fail-closed）。
 */
export async function resolveSofbizActor(req: MedusaRequest): Promise<AuthzActor | null> {
  const cacheKey = req as unknown as object
  if (actorCache.has(cacheKey)) {
    return actorCache.get(cacheKey) ?? null
  }
  const { actorId } = getErpAdminActor(req)
  if (!actorId || actorId === "unknown-admin") {
    actorCache.set(cacheKey, null)
    return null
  }
  try {
    const authModule = req.scope.resolve(Modules.AUTH) as {
      listAuthIdentities: (
        filter: Record<string, unknown>,
        config?: Record<string, unknown>
      ) => Promise<
        Array<{ id: string; app_metadata?: Record<string, unknown> | string | null }>
      >
      listProviderIdentities: (
        filter: Record<string, unknown>,
        config?: Record<string, unknown>
      ) => Promise<
        Array<{
          id: string
          provider?: string
          auth_identity_id?: string
          user_metadata?: Record<string, unknown> | string | null
        }>
      >
    }
    const identities = await authModule.listAuthIdentities({}, { take: 2000 })
    const actorIdentities = identities.filter((identity) => {
      const metadata = asRecord(identity.app_metadata)
      return metadata.user_id === actorId
    })
    for (const identity of actorIdentities) {
      const providers = await authModule.listProviderIdentities(
        { auth_identity_id: identity.id, provider: "sofbiz" },
        { take: 10 }
      )
      for (const provider of providers) {
        const metadata = asRecord(provider.user_metadata)
        const roleRaw = metadata.roleTypeId ?? metadata.role_type_id
        const role = typeof roleRaw === "string" ? roleRaw.toUpperCase() : null
        if (!isSofbizRole(role)) continue
        const userLoginId =
          typeof metadata.userLoginId === "string"
            ? metadata.userLoginId
            : typeof metadata.user_login_id === "string"
              ? metadata.user_login_id
              : null
        const partyId =
          typeof metadata.partyId === "string"
            ? metadata.partyId
            : typeof metadata.party_id === "string"
              ? metadata.party_id
              : null
        const actor: AuthzActor = {
          actorId,
          userLoginId,
          roleTypeId: role,
          partyId,
        }
        actorCache.set(cacheKey, actor)
        return actor
      }
    }
  } catch (error) {
    console.error("[authz] resolve sofbiz actor failed", error)
  }
  actorCache.set(cacheKey, null)
  return null
}

/** 渠道店铺/主体数据范围校验：channel.store_profile_id → store_profile.ofbiz_party_id。 */
export async function enforceChannelStoreScope(
  req: MedusaRequest,
  channel: Pick<ChannelAccountRecord, "store_profile_id">
): Promise<StoreScopeDecision> {
  if (!channel.store_profile_id) {
    return { allowed: true, statusCode: 200, code: 0, message: "ok" }
  }
  try {
    const profileService = req.scope.resolve(STORE_PROFILE_MODULE) as {
      listStoreProfiles?: (
        filter: Record<string, unknown>,
        config?: Record<string, unknown>
      ) => Promise<Array<{ id: string; ofbiz_party_id?: string | null }>>
      retrieveStoreProfile?: (id: string) => Promise<{
        id: string
        ofbiz_party_id?: string | null
      }>
    }
    let profile: { id: string; ofbiz_party_id?: string | null } | null = null
    if (typeof profileService.listStoreProfiles === "function") {
      const rows = await profileService.listStoreProfiles(
        { id: channel.store_profile_id },
        { take: 1 }
      )
      profile = rows[0] ?? null
    } else if (typeof profileService.retrieveStoreProfile === "function") {
      profile = await profileService.retrieveStoreProfile(channel.store_profile_id)
    }
    const resourcePartyId = profile?.ofbiz_party_id ?? null
    const actor = await resolveSofbizActor(req)
    if (!actor) {
      return {
        allowed: false,
        statusCode: 403,
        code: 40303,
        message: "当前账号未绑定统一登录业务角色，无法访问店铺/主体数据",
      }
    }
    return evaluateStoreScope(actor.roleTypeId, actor.partyId, resourcePartyId)
  } catch (error) {
    console.error("[authz] channel store scope check failed", error)
    return {
      allowed: false,
      statusCode: 403,
      code: 40303,
      message: "店铺/主体归属校验失败，已默认拒绝访问",
    }
  }
}

/**
 * `/admin/*` 全局角色守卫中间件：
 * 解析路由 capability → 校验统一登录角色 → 失败返回 403/40303 并写 ErpAdminAuditLog(authz.deny)。
 */
export async function sofbizAdminRoleGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: (error?: unknown) => void
): Promise<void> {
  try {
    const requestLike = req as unknown as {
      originalUrl?: string
      baseUrl?: string
      path?: string
      url?: string
    }
    // Express 在挂载式中间件中会剥离前缀改写 req.url/req.path，必须优先使用 originalUrl 还原完整路径。
    const rawPath =
      requestLike.originalUrl ??
      (requestLike.baseUrl && requestLike.path
        ? `${requestLike.baseUrl}${requestLike.path}`
        : requestLike.path ?? requestLike.url ?? "")
    const rule = resolveAdminModuleRule(rawPath)
    if (!rule) {
      next()
      return
    }
    const { actorId } = getErpAdminActor(req)
    // 未携带管理员登录上下文时交给 Medusa 内置 admin 认证中间件返回 401。
    if (!actorId || actorId === "unknown-admin") {
      next()
      return
    }
    const actor = await resolveSofbizActor(req)
    const decision = evaluateModuleAccess(actor?.roleTypeId ?? null, rule.capability)
    if (!decision.allowed) {
      await recordErpAdminAudit(req, {
        action: "authz.deny",
        targetType: "admin_route",
        targetId: null,
        result: "failure",
        statusCode: decision.statusCode,
        detail: {
          path: rawPath.split("?")[0],
          method: req.method,
          module: rule.module,
          capability: rule.capability,
          roleTypeId: actor?.roleTypeId ?? null,
          actorId,
          reason: decision.reason ?? "denied",
        },
      })
      if (!res.headersSent) {
        res.status(decision.statusCode).json({ code: decision.code, message: decision.message })
      }
      return
    }
    next()
  } catch (error) {
    console.error("[authz] role guard failed", error)
    if (!res.headersSent) {
      res.status(403).json({ code: 40303, message: "统一登录角色校验异常，已默认拒绝访问" })
    }
  }
}
