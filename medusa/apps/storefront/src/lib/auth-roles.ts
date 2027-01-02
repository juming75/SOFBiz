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

/**
 * 登录后的默认落点：工厂/企业 -> ERP 工作台（按 SecurityGroup 岗位组细分）；商户 -> 商户后台；采购商 -> 商城账户中心。
 *
 * Phase 4 彻底版：FACTORY 不再统一落到 /webtools（系统管理），而是按员工的 SecurityGroup 岗位组
 * 选对应 ERP 模块工作台，多组并存按 FACILITY > MANUFACTURING > ACCOUNTING > HUMANRES > WEBTOOLS 优先级。
 */
export function landingPathForRole(
  role: SofbizRole,
  securityGroups: readonly string[] = []
): string {
  if (role === "FACTORY") {
    return erpLandingForGroups(securityGroups)
  }
  if (role === "MERCHANT") {
    const adminUrl = process.env.MEDUSA_ADMIN_URL?.trim()
    return adminUrl || "/account"
  }
  return "/account"
}

/**
 * FACTORY 员工按 SecurityGroup 岗位组选 ERP 模块工作台路径。
 * - FACILITY / CARPAI_FAC_ADMIN → /facility/control/main（仓库工作台）
 * - MANUFACTURING               → /manufacturing/control/main（生产/工单）
 * - ACCOUNTING                  → /accounting/control/main（财务/发票）
 * - HUMANRES                    → /humanres/control/main（人力）
 * - 仅 FULLADMIN / CARPAI_FACTORY 无岗位组 → /webtools/control/main（系统管理默认）
 */
export function erpLandingForGroups(securityGroups: readonly string[]): string {
  const set = new Set(securityGroups)
  if (set.has("FACILITY") || set.has("CARPAI_FAC_ADMIN")) {
    return "/facility/control/main"
  }
  if (set.has("MANUFACTURING")) {
    return "/manufacturing/control/main"
  }
  if (set.has("ACCOUNTING")) {
    return "/accounting/control/main"
  }
  if (set.has("HUMANRES")) {
    return "/humanres/control/main"
  }
  return "/webtools/control/main"
}

/** 角色切换/多角色提示：当账号同时命中多个业务组时按 MERCHANT > FACTORY > BUYER 取最高业务权限。 */
export function pickPrimaryRole(roles: readonly string[]): SofbizRole | null {
  const set = new Set(roles)
  if (set.has("MERCHANT")) return "MERCHANT"
  if (set.has("FACTORY")) return "FACTORY"
  if (set.has("BUYER")) return "BUYER"
  return null
}
