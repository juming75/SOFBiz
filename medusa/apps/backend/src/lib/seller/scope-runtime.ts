import { isValidScopeId } from "../growth/attribution"
import { DEFAULT_GROWTH_SCOPE_ID } from "../growth/validation"

/**
 * 行级 scope 隔离的运行时解析（Task 10 R1）。
 *
 * - 管理端：query/body/header 中的 scope_id 只做格式归一与默认值；
 *   授权（该登录主体能否访问该 scope）由 scope-guard.enforceGrowthScope 负责。
 * - 公开写入端（/store/growth/*）：访客无登录态，scope 是「店铺/站点渠道」标识而非
 *   租户授权。为防止匿名请求把事件/线索写入他人 scope，写入 scope 必须落在
 *   GROWTH_PUBLIC_SCOPE_IDS 白名单（始终包含 GROWTH_DEFAULT_SCOPE_ID，默认 default）；
 *   未配置白名单时公开端只能写 default，客户端传入的其他 scope 一律 403。
 */

export const SCOPE_ID_HEADER = "x-growth-scope"

export function resolveDefaultScopeId(
  raw: string | undefined | null = process.env.GROWTH_DEFAULT_SCOPE_ID
): string {
  const value = typeof raw === "string" ? raw.trim() : ""
  return value && isValidScopeId(value) ? value : DEFAULT_GROWTH_SCOPE_ID
}

function firstNonEmptyString(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim()
  }
  return null
}

export type AdminScopeResolution =
  | { ok: true; scopeId: string }
  | { ok: false; message: string }

/** 管理端 scope 解析：优先 query.scope_id，其次 body.scope_id，再次 x-growth-scope 头；缺省 default。 */
export function resolveAdminScopeId(input: {
  queryScope?: unknown
  bodyScope?: unknown
  headerScope?: unknown
}): AdminScopeResolution {
  const raw = firstNonEmptyString(input.queryScope, input.bodyScope, input.headerScope)
  if (!raw) return { ok: true, scopeId: resolveDefaultScopeId() }
  if (!isValidScopeId(raw)) {
    return { ok: false, message: "scope_id 需为 1-64 位字母/数字/下划线/连字符" }
  }
  return { ok: true, scopeId: raw }
}

export interface PublicScopeAllowlist {
  defaultScope: string
  allowed: Set<string>
}

/** 解析公开写入白名单：GROWTH_PUBLIC_SCOPE_IDS 逗号分隔，非法项忽略，始终含默认 scope。 */
export function parsePublicScopeAllowlist(
  raw: string | undefined | null = process.env.GROWTH_PUBLIC_SCOPE_IDS,
  defaultScope: string = resolveDefaultScopeId()
): PublicScopeAllowlist {
  const allowed = new Set<string>([defaultScope])
  if (raw) {
    for (const part of raw.split(",")) {
      const value = part.trim()
      if (value && isValidScopeId(value)) allowed.add(value)
    }
  }
  return { defaultScope, allowed }
}

export type PublicWriteScopeResolution =
  | { ok: true; scopeId: string }
  | { ok: false; statusCode: 400 | 403; code: 40003 | 40303; message: string }

/**
 * 公开写入 scope 解析。
 * @param bodyScope 顶层 body.scope_id（events 批量请求只有一个公共 scope）
 */
export function resolvePublicWriteScope(input: {
  bodyScope?: unknown
  headerScope?: unknown
  allowlist?: PublicScopeAllowlist
}): PublicWriteScopeResolution {
  const allowlist = input.allowlist ?? parsePublicScopeAllowlist()
  const raw = firstNonEmptyString(input.bodyScope, input.headerScope)
  if (!raw) return { ok: true, scopeId: allowlist.defaultScope }
  if (!isValidScopeId(raw)) {
    return {
      ok: false,
      statusCode: 400,
      code: 40003,
      message: "scope_id 需为 1-64 位字母/数字/下划线/连字符",
    }
  }
  if (!allowlist.allowed.has(raw)) {
    return {
      ok: false,
      statusCode: 403,
      code: 40303,
      message: "scope_id 不在公开写入白名单内，禁止向其他店铺/站点写入增长数据",
    }
  }
  return { ok: true, scopeId: raw }
}
