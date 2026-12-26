/**
 * 进货价成本模型与低价守卫（F3）的本地纯函数实现。
 *
 * OFBiz `carpaiEvaluatePrice` 是唯一权威判定；本模块用于管理端/下单前的快速预检与单测，
 * 规则保持同构：成交价 <= 进货价即阻断，只有 APPROVED 且在有效期内的例外审批单可放行。
 */

export class PricingGuardError extends Error {
  readonly code: string
  readonly httpStatus: number

  constructor(message: string, code = "pricing_invalid", httpStatus = 422) {
    super(message)
    this.name = "PricingGuardError"
    this.code = code
    this.httpStatus = httpStatus
  }
}

export interface CostComponents {
  basePrice: number | string
  logisticsCost?: number | string | null
  capitalCost?: number | string | null
  laborCost?: number | string | null
  otherCost?: number | string | null
}

export interface PriceExceptionLike {
  productId: string
  channelType?: string | null
  floorPrice: number
  statusId: string
  validFrom?: string | null
  validTo?: string | null
}

export interface PriceEvaluation {
  decision: "PASS" | "ALLOWED_BY_EXCEPTION" | "BLOCKED"
  landedCost: number
  unitPrice: number
  margin: number
  reason?: string
}

function toAmount(value: number | string | null | undefined, field: string): number {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) {
    throw new PricingGuardError(`成本项 ${field} 不是合法数字`, "invalid_cost")
  }
  if (amount < 0) {
    throw new PricingGuardError(`成本项 ${field} 不能为负数`, "negative_cost")
  }
  return amount
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** 进货价 = 产品价（含制造毛利）+ 物流 + 资金 + 人工 + 其他。 */
export function computeLandedCost(input: CostComponents): number {
  const landed =
    toAmount(input.basePrice, "basePrice") +
    toAmount(input.logisticsCost, "logisticsCost") +
    toAmount(input.capitalCost, "capitalCost") +
    toAmount(input.laborCost, "laborCost") +
    toAmount(input.otherCost, "otherCost")
  return round2(landed)
}

/** 校验例外审批单是否可用于当前商品/渠道/价格。返回不可用原因，空字符串表示可用。 */
export function validatePriceException(
  exception: PriceExceptionLike,
  input: { productId: string; channelType: string; unitPrice: number; now?: Date }
): string {
  if (exception.productId !== input.productId) return "例外审批单与商品不一致"
  if (exception.statusId !== "APPROVED") return `例外审批单状态为 ${exception.statusId}`
  const exceptionChannel = (exception.channelType || "ALL").toUpperCase()
  if (exceptionChannel !== "ALL" && exceptionChannel !== input.channelType.toUpperCase()) {
    return `例外审批单渠道 ${exceptionChannel} 与请求渠道 ${input.channelType} 不一致`
  }
  const now = input.now ?? new Date()
  if (exception.validFrom && new Date(exception.validFrom) > now) return "例外审批单尚未生效"
  if (exception.validTo && new Date(exception.validTo) <= now) return "例外审批单已过期"
  if (Number(exception.floorPrice) > Number(input.unitPrice)) {
    return `成交价低于例外最低价 ${exception.floorPrice}`
  }
  return ""
}

/** 价格判定：高于进货价通过；否则仅有效例外可放行，其余阻断。 */
export function evaluatePrice(input: {
  productId: string
  unitPrice: number | string
  landedCost: number | string
  channelType?: string
  exception?: PriceExceptionLike | null
  now?: Date
}): PriceEvaluation {
  const unitPrice = Number(input.unitPrice)
  const landedCost = Number(input.landedCost)
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new PricingGuardError("unitPrice 必须为大于 0 的数字", "invalid_unit_price")
  }
  if (!Number.isFinite(landedCost) || landedCost < 0) {
    throw new PricingGuardError("landedCost 非法", "invalid_landed_cost")
  }
  const channelType = (input.channelType || "ALL").toUpperCase()
  if (unitPrice > landedCost) {
    return { decision: "PASS", landedCost, unitPrice, margin: round2(unitPrice - landedCost) }
  }
  if (input.exception) {
    const reason = validatePriceException(input.exception, {
      productId: input.productId,
      channelType,
      unitPrice,
      ...(input.now ? { now: input.now } : {}),
    })
    if (!reason) {
      return {
        decision: "ALLOWED_BY_EXCEPTION",
        landedCost,
        unitPrice,
        margin: round2(unitPrice - landedCost),
      }
    }
    return { decision: "BLOCKED", landedCost, unitPrice, margin: round2(unitPrice - landedCost), reason }
  }
  return {
    decision: "BLOCKED",
    landedCost,
    unitPrice,
    margin: round2(unitPrice - landedCost),
    reason: "below_landed_cost",
  }
}

/** 例外申请参数校验：最低价必须 > 0 且不高于进货价，有效期必须为正区间。 */
export function buildPriceExceptionRequest(input: {
  productId: string
  floorPrice: number | string
  reasonTypeId: string
  validTo: string
  validFrom?: string | null
  channelType?: string | null
  note?: string | null
  landedCost?: number
}): {
  productId: string
  floorPrice: number
  reasonTypeId: "PROMOTION" | "CLEARANCE" | "OTHER"
  validTo: string
  validFrom?: string
  channelType?: string
  note?: string
} {
  const productId = typeof input.productId === "string" ? input.productId.trim() : ""
  if (!productId) throw new PricingGuardError("缺少 productId", "missing_product", 400)
  const floorPrice = Number(input.floorPrice)
  if (!Number.isFinite(floorPrice) || floorPrice <= 0) {
    throw new PricingGuardError("floorPrice 必须大于 0", "invalid_floor_price")
  }
  if (input.landedCost !== undefined && floorPrice > input.landedCost) {
    throw new PricingGuardError("floorPrice 高于进货价，无需例外审批", "floor_price_above_cost")
  }
  const reason = (input.reasonTypeId || "").toUpperCase()
  if (reason !== "PROMOTION" && reason !== "CLEARANCE" && reason !== "OTHER") {
    throw new PricingGuardError(`非法例外原因: ${input.reasonTypeId}`, "invalid_reason")
  }
  if (!input.validTo) throw new PricingGuardError("缺少 validTo（例外有效期上限）", "missing_valid_to")
  const validFrom = input.validFrom ? new Date(input.validFrom) : new Date()
  const validTo = new Date(input.validTo)
  if (Number.isNaN(validTo.getTime())) {
    throw new PricingGuardError("validTo 不是合法时间", "invalid_valid_to")
  }
  if (validFrom >= validTo) {
    throw new PricingGuardError("validTo 必须晚于 validFrom", "invalid_validity_window")
  }
  return {
    productId,
    floorPrice: round2(floorPrice),
    reasonTypeId: reason as "PROMOTION" | "CLEARANCE" | "OTHER",
    validTo: validTo.toISOString(),
    ...(input.validFrom ? { validFrom: validFrom.toISOString() } : {}),
    ...(input.channelType?.trim() ? { channelType: input.channelType.trim().toUpperCase() } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  }
}
