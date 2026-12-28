import { OfbizApiError } from "../../modules/ofbiz-adapter/client"
import type { ComplianceGateCheckResult } from "../../modules/ofbiz-adapter/seller-compliance-types"

export interface ComplianceGateAdapterLike {
  checkComplianceGate(payload: Record<string, unknown>): Promise<ComplianceGateCheckResult>
}

export interface ListingComplianceContext {
  channelId: string
  listingId: string
  productId?: string | null
  channelCode?: string | null
  channelConfig?: Record<string, unknown> | null
  attributeOverrides?: unknown
  requestBody?: Record<string, unknown> | null
  listingVersion?: number | string | null
}

export interface ListingComplianceOutcome {
  /** BLOCK 才会阻断发布预检；WARN/PASS 不阻断（未复核/过期/暂无规则仅为提示性警告） */
  result: "PASS" | "WARN" | "BLOCK"
  summary: string
  warnings: Array<{ code: string; message: string }>
  gaps: Array<Record<string, unknown>>
  gateCheckId?: string | null
  lookupStatus?: string | null
  replayed?: boolean
  context: { categoryCode?: string; marketCode?: string; requestId?: string }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value.trim()
  }
  return undefined
}

export function resolveComplianceContext(ctx: ListingComplianceContext): {
  categoryCode?: string
  marketCode?: string
  requestId: string
} {
  const config = asRecord(ctx.channelConfig) ?? {}
  const overrides = asRecord(ctx.attributeOverrides) ?? {}
  const body = asRecord(ctx.requestBody) ?? {}
  const categoryCode = pickString(
    body.categoryCode,
    config.complianceCategoryCode,
    overrides.sellerCategoryCode,
    overrides.categoryCode,
  )?.toUpperCase()
  const marketCode = pickString(
    body.marketCode,
    config.complianceMarketCode,
    config.marketCode,
    overrides.marketCode,
  )?.toUpperCase()
  const version = ctx.listingVersion === undefined || ctx.listingVersion === null ? "0" : String(ctx.listingVersion)
  const rawRequestId = pickString(body.requestId) ?? `validate-${ctx.listingId}-v${version}`
  const requestId = rawRequestId.length > 60 ? rawRequestId.slice(0, 60) : rawRequestId
  return { categoryCode, marketCode, requestId }
}

function warningOutcome(
  code: string,
  message: string,
  context: { categoryCode?: string; marketCode?: string; requestId?: string },
): ListingComplianceOutcome {
  return {
    result: "WARN",
    summary: message,
    warnings: [{ code, message }],
    gaps: [],
    gateCheckId: null,
    lookupStatus: null,
    context,
  }
}

/**
 * Task 8：渠道 Listing 发布预检的合规门禁接入。
 * - 已复核且必需证据缺失 → BLOCK（由调用方返回 422/42242）；
 * - 未复核/过期/暂无规则/上下文缺失/服务不可用 → WARN（提示性，不阻断，NFR-4 故障隔离）；
 * - 已复核证据齐全 → PASS。
 */
export async function evaluateListingCompliance(
  adapter: ComplianceGateAdapterLike,
  ctx: ListingComplianceContext,
): Promise<ListingComplianceOutcome> {
  const context = resolveComplianceContext(ctx)
  if (!context.marketCode) {
    return warningOutcome(
      "COMPLIANCE_CONTEXT_MISSING",
      "缺少目标市场 marketCode，合规门禁未执行（不视为合规通过，不直接阻断）",
      context,
    )
  }
  const payload: Record<string, unknown> = {
    channelId: ctx.channelId,
    listingId: ctx.listingId,
    marketCode: context.marketCode,
    requestId: context.requestId,
  }
  if (ctx.productId) payload.productId = ctx.productId
  if (ctx.channelCode) payload.channelCode = ctx.channelCode
  if (context.categoryCode) payload.categoryCode = context.categoryCode
  try {
    const result = await adapter.checkComplianceGate(payload)
    const gate = result.gateCheck
    const lookup = asRecord(result.lookup) ?? {}
    const details = asRecord(gate.details) ?? {}
    const warningsRaw = (lookup.warnings ?? details.warnings) as unknown
    const gapsRaw = (lookup.gaps ?? details.gaps) as unknown
    const warnings = Array.isArray(warningsRaw)
      ? warningsRaw
          .filter((item): item is { code: string; message: string } => {
            const rec = asRecord(item)
            return !!rec && typeof rec.code === "string" && typeof rec.message === "string"
          })
          .map((item) => ({ code: item.code, message: item.message }))
      : []
    const gaps = Array.isArray(gapsRaw)
      ? gapsRaw.filter((item): item is Record<string, unknown> => !!asRecord(item))
      : []
    const lookupStatus = typeof lookup.status === "string" ? lookup.status : (details.lookupStatus as string | undefined) ?? null
    return {
      result: gate.result,
      summary: gate.summary,
      warnings,
      gaps,
      gateCheckId: gate.checkId ?? null,
      lookupStatus,
      replayed: result.replayed,
      context,
    }
  } catch (error) {
    if (error instanceof OfbizApiError && (error.code === 42253 || error.code === 40003)) {
      return warningOutcome(
        "COMPLIANCE_CONTEXT_INVALID",
        `合规门禁参数不完整：${error.message}（不视为合规通过，不直接阻断）`,
        context,
      )
    }
    return warningOutcome(
      "COMPLIANCE_UNAVAILABLE",
      `合规门禁服务暂不可用：${error instanceof Error ? error.message : String(error)}（不影响既有预检，不直接阻断）`,
      context,
    )
  }
}
