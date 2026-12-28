import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { resolveSofbizActor } from "../authz"
import { recordErpAdminAudit } from "../erp-admin-audit"

/**
 * 卖家数据决策层 scope 归属守卫（Task 10 独立评审 P1-1 第一阶段修复）。
 *
 * 背景：/admin/growth/* 的 metrics/health/thresholds 等端点接受客户端任意
 * scope_id，而 growth 行为表当前没有 scope/store 列，行级隔离需要新增迁移与
 * 写入链路（生产多商户前置，见 review.md 遗留台账）。本守卫先在入口堵住
 * 「任意商户传任意 scope_id」的水平越权：
 *
 * - 未配置 SELLER_SCOPE_PARTY_MAP：单商户部署模式，放行（与直播
 *   LIVE_ADMIN_STORE_MAP「未配置单店不限制」同口径），生产多商户必须配置；
 * - 配置后：FACTORY 平台角色放行；MERCHANT 仅当 scope 映射的 ofbizPartyId
 *   与统一登录绑定 partyId 一致时放行；未知 scope / 无角色 / 无主体 fail-closed。
 *
 * SELLER_SCOPE_PARTY_MAP 形如：{"default":"DemoCustCompany","store-9001":"PartyB"}。
 * 注意 SELLER_SCOPE_STORE_MAP（scopeId→OFBiz storeId，用于利润查询下推）职责不同，
 * 两者独立配置。
 */

export const SCOPE_PARTY_MAP_ENV = "SELLER_SCOPE_PARTY_MAP";

export interface SellerScopeDecision {
  allowed: boolean;
  statusCode: number;
  code: number;
  message: string;
  reason: string;
}

function allow(reason: string): SellerScopeDecision {
  return { allowed: true, statusCode: 200, code: 0, message: "ok", reason };
}

function deny(reason: string, message: string): SellerScopeDecision {
  return { allowed: false, statusCode: 403, code: 40303, message, reason };
}

/** 解析 scopeId→ofbizPartyId 映射；未配置/非法 JSON/空对象均返回 null（单商户模式）。 */
export function parseScopePartyMap(raw: string | undefined | null): Record<string, string> | null {
  if (!raw || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (key.trim() && typeof value === "string" && value.trim()) {
      out[key.trim()] = value.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function evaluateSellerScopeAccess(input: {
  roleTypeId: string | null | undefined;
  partyId: string | null | undefined;
  scopeId: string;
  partyMap: Record<string, string> | null;
}): SellerScopeDecision {
  const { roleTypeId, partyId, scopeId, partyMap } = input;
  if (!partyMap) {
    return allow("single_tenant_unconfigured");
  }
  if (roleTypeId === "FACTORY") {
    return allow("factory_platform");
  }
  const resourcePartyId = partyMap[scopeId];
  if (!resourcePartyId) {
    return deny("unknown_scope", `scope_id=${scopeId} 未在卖家主体映射中登记，拒绝访问`);
  }
  if (!roleTypeId) {
    return deny("missing_role", "当前账号未绑定统一登录业务角色，无法访问卖家数据");
  }
  if (!partyId) {
    return deny("missing_party", "当前商户账号未绑定所属主体，禁止访问卖家数据");
  }
  if (partyId !== resourcePartyId) {
    return deny("cross_scope", "当前账号无权访问其他卖家/店铺数据（跨店越权）");
  }
  return allow("party_match");
}

/**
 * 路由内守卫：拒绝时已写出 403 响应并记录 authz 审计，调用方应立即 return。
 * 守卫自身异常 fail-closed，避免配置/解析故障导致放行。
 */
export async function enforceGrowthScope(
  req: MedusaRequest,
  res: MedusaResponse,
  scopeId: string
): Promise<boolean> {
  try {
    const partyMap = parseScopePartyMap(process.env[SCOPE_PARTY_MAP_ENV]);
    if (!partyMap) {
      return true;
    }
    const actor = await resolveSofbizActor(req);
    const decision = evaluateSellerScopeAccess({
      roleTypeId: actor?.roleTypeId ?? null,
      partyId: actor?.partyId ?? null,
      scopeId,
      partyMap,
    });
    if (decision.allowed) {
      return true;
    }
    await recordErpAdminAudit(req, {
      action: "growth.scope_deny",
      targetType: "seller_scope",
      targetId: scopeId,
      result: "failure",
      statusCode: decision.statusCode,
      detail: {
        reason: decision.reason,
        roleTypeId: actor?.roleTypeId ?? null,
      },
    });
    if (!res.headersSent) {
      res.status(decision.statusCode).json({ code: decision.code, message: decision.message });
    }
    return false;
  } catch (error) {
    console.error("[seller-scope] growth scope guard failed", error);
    if (!res.headersSent) {
      res.status(403).json({ code: 40303, message: "卖家数据范围校验异常，已默认拒绝访问" });
    }
    return false;
  }
}
