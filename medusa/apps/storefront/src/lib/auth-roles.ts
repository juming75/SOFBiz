/**
 * SOFBiz 统一业务角色与模块权限矩阵（Unified Auth Phase 1/3）。
 * 与 `.trae/specs/sofbiz-unified-auth/spec.md` §1.2/§1.3 保持一致；
 * 默认拒绝：未登记的 capability 一律不授权。
 */
export const SOFBIZ_ROLES = ["FACTORY", "MERCHANT", "BUYER"] as const
export type SofbizRole = (typeof SOFBIZ_ROLES)[number]

export const ROLE_LABELS: Record<SofbizRole, string> = {
  FACTORY: "工厂 / 企业（ERP）用户",
  MERCHANT: "商户销售",
  BUYER: "采购商 / 消费者",
}

export type Capability =
  | "erp.access"
  | "shop.browse"
  | "shop.checkout"
  | "merchant.admin"
  | "carpai.tools"
  | "account.manage"

export type PermissionLevel = "allow" | "conditional" | "deny"

/** 权限矩阵：allow=允许；conditional=需显式授权并受数据范围约束；deny=拒绝。 */
export const ROLE_PERMISSION_MATRIX: Record<SofbizRole, Record<Capability, PermissionLevel>> = {
  FACTORY: {
    "erp.access": "conditional",
    "shop.browse": "conditional",
    "shop.checkout": "conditional",
    "merchant.admin": "conditional",
    "carpai.tools": "conditional",
    "account.manage": "allow",
  },
  MERCHANT: {
    "erp.access": "conditional",
    "shop.browse": "allow",
    "shop.checkout": "allow",
    "merchant.admin": "allow",
    "carpai.tools": "conditional",
    "account.manage": "allow",
  },
  BUYER: {
    "erp.access": "deny",
    "shop.browse": "allow",
    "shop.checkout": "allow",
    "merchant.admin": "deny",
    "carpai.tools": "conditional",
    "account.manage": "allow",
  },
}

export function isSofbizRole(value: unknown): value is SofbizRole {
  return typeof value === "string" && (SOFBIZ_ROLES as readonly string[]).includes(value)
}

export function getCapabilityLevel(role: SofbizRole, capability: Capability): PermissionLevel {
  return ROLE_PERMISSION_MATRIX[role]?.[capability] ?? "deny"
}

export function hasCapability(role: SofbizRole, capability: Capability): boolean {
  return getCapabilityLevel(role, capability) !== "deny"
}

export function canAccessErp(role: SofbizRole): boolean {
  return hasCapability(role, "erp.access")
}

export function canAccessMerchantAdmin(role: SofbizRole): boolean {
  return hasCapability(role, "merchant.admin")
}

/** 登录后的默认落点：工厂/企业 -> ERP 工作台；商户 -> 商户后台；采购商 -> 商城账户中心。 */
export function landingPathForRole(role: SofbizRole): string {
  if (role === "FACTORY") {
    const erpUrl = process.env.OFBIZ_WEBTOOLS_URL?.trim()
    return erpUrl || "/account"
  }
  if (role === "MERCHANT") {
    const adminUrl = process.env.MEDUSA_ADMIN_URL?.trim()
    return adminUrl || "/account"
  }
  return "/account"
}

/** 角色切换/多角色提示：当账号同时命中多个业务组时按 MERCHANT > FACTORY > BUYER 取最高业务权限。 */
export function pickPrimaryRole(roles: readonly string[]): SofbizRole | null {
  const set = new Set(roles)
  if (set.has("MERCHANT")) return "MERCHANT"
  if (set.has("FACTORY")) return "FACTORY"
  if (set.has("BUYER")) return "BUYER"
  return null
}
