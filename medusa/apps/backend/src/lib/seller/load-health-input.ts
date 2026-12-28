import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { GROWTH_MODULE } from "../../modules/growth"
import { OFBIZ_ADAPTER_MODULE } from "../../modules/ofbiz-adapter"
import type { ComplianceRuleListResult } from "../../modules/ofbiz-adapter/seller-compliance-types"
import type {
  StockingAdviceQueryResult,
  StockingRuleListResult,
} from "../../modules/ofbiz-adapter/seller-stocking-types"
import { loadSellerMetricsInput } from "./load-input"
import type {
  HealthComplianceInput,
  HealthComplianceRuleRow,
  HealthContentRow,
  HealthSiteInput,
  HealthStockingAdviceRow,
  HealthStockingInput,
  SellerHealthInput,
} from "./health"

const MAX_CONTENT_ROWS = 1000
const MAX_COMPLIANCE_RULES = 200
const MAX_STOCKING_ADVICE = 200
const MAX_STOCKING_RULES = 50

interface GrowthContentReader {
  listGrowthContents(
    filter?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<HealthContentRow[]>
}

interface ComplianceReader {
  listComplianceRules(
    params?: Record<string, string | number | undefined>
  ): Promise<ComplianceRuleListResult>
}

interface StockingReader {
  queryStockingAdvice(
    params?: Record<string, string | number | undefined>
  ): Promise<StockingAdviceQueryResult>
  listStockingRules(
    params?: Record<string, string | number | undefined>
  ): Promise<StockingRuleListResult>
}

interface ProductReader {
  listAndCountProducts(
    filter?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<[unknown[], number]>
}

interface FulfillmentReader {
  listShippingOptions(
    filter?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<unknown[]>
}

interface PaymentReader {
  listPaymentProviders(
    filter?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<Array<{ is_enabled?: boolean }>>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function loadContents(scope: MedusaContainer): Promise<HealthContentRow[]> {
  const growth = scope.resolve(GROWTH_MODULE) as unknown as GrowthContentReader
  return growth.listGrowthContents({}, { order: { updated_at: "DESC" }, take: MAX_CONTENT_ROWS })
}

async function loadCompliance(scope: MedusaContainer): Promise<HealthComplianceInput> {
  try {
    const adapter = scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as ComplianceReader
    const result = await adapter.listComplianceRules({ limit: MAX_COMPLIANCE_RULES })
    return {
      status: "ok",
      rules: (result.rules ?? []) as unknown as HealthComplianceRuleRow[],
    }
  } catch (error) {
    return { status: "blocked", rules: [], reason: errorMessage(error) }
  }
}

async function loadStocking(scope: MedusaContainer): Promise<HealthStockingInput> {
  try {
    const adapter = scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as StockingReader
    const [adviceResult, ruleResult] = await Promise.all([
      adapter.queryStockingAdvice({ latestOnly: "true", limit: MAX_STOCKING_ADVICE }),
      adapter.listStockingRules({ limit: MAX_STOCKING_RULES }),
    ])
    const rules = ruleResult.rules ?? []
    const activeRuleVersionId =
      ruleResult.activeRuleVersionId ??
      rules.find((rule) => String(rule.statusId ?? "").toUpperCase() === "ACTIVE")?.ruleVersionId ??
      null
    return {
      status: "ok",
      advice: (adviceResult.advice ?? []) as unknown as HealthStockingAdviceRow[],
      activeRuleVersionId,
    }
  } catch (error) {
    return { status: "blocked", advice: [], activeRuleVersionId: null, reason: errorMessage(error) }
  }
}

async function loadSite(scope: MedusaContainer): Promise<HealthSiteInput> {
  const site: HealthSiteInput = {
    productCount: null,
    shippingOptionCount: null,
    paymentProviderCount: null,
  }
  try {
    const productModule = scope.resolve(Modules.PRODUCT) as unknown as ProductReader
    const [, count] = await productModule.listAndCountProducts({}, { take: 1 })
    site.productCount = Number(count) || 0
  } catch (error) {
    site.productCountError = errorMessage(error)
  }
  try {
    const fulfillment = scope.resolve(Modules.FULFILLMENT) as unknown as FulfillmentReader
    const options = await fulfillment.listShippingOptions({}, { take: 20 })
    site.shippingOptionCount = options.length
  } catch (error) {
    site.shippingOptionError = errorMessage(error)
  }
  try {
    const payment = scope.resolve(Modules.PAYMENT) as unknown as PaymentReader
    const providers = await payment.listPaymentProviders({}, { take: 50 })
    site.paymentProviderCount = providers.filter((provider) => provider.is_enabled !== false).length
  } catch (error) {
    site.paymentProviderError = errorMessage(error)
  }
  return site
}

/**
 * 汇总健康度计算输入（只读、限量）。
 * 指标复用 loadSellerMetricsInput；合规/备货/利润调用失败时如实标记 blocked，不伪造数据。
 */
export async function loadSellerHealthInput(
  scope: MedusaContainer,
  options: { days: number; scopeId: string; now?: Date }
): Promise<SellerHealthInput> {
  const now = options.now ?? new Date()
  const [metrics, contents, compliance, stocking, site] = await Promise.all([
    loadSellerMetricsInput(scope, { days: options.days, scopeId: options.scopeId, now }),
    loadContents(scope),
    loadCompliance(scope),
    loadStocking(scope),
    loadSite(scope),
  ])
  return { metrics, contents, compliance, stocking, site }
}
