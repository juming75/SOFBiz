import { createHash } from "node:crypto"

/**
 * 售后退货收货编排（M4/R4）。
 *
 * 业务规则：商品仓 -N、售后仓 +N；Medusa 负责登记与触发，OFBiz 负责实际入库并回写实收数量。
 * 本模块只做纯校验与幂等键推导，便于路由与单测复用，不触碰数据库。
 */

export class ReturnReceiptError extends Error {
  readonly code: string
  readonly httpStatus: number

  constructor(message: string, code = "return_receipt_invalid", httpStatus = 422) {
    super(message)
    this.name = "ReturnReceiptError"
    this.code = code
    this.httpStatus = httpStatus
  }
}

export interface ReturnReceiptLineInput {
  returnItemSeqId?: string
  productId?: string
  quantity: number | string
}

export interface ReturnReceiptLine {
  returnItemSeqId?: string
  productId?: string
  quantity: number
}

export interface ReturnReceiptRequest {
  requestId: string
  items: ReturnReceiptLine[]
  fromFacilityId?: string
  toFacilityId?: string
  note?: string
}

export interface BuildReturnReceiptInput {
  caseId: string
  items: ReturnReceiptLineInput[]
  requestId?: string | null
  fromFacilityId?: string | null
  toFacilityId?: string | null
  note?: string | null
}

/** 由售后单与明细推导稳定幂等键：同一售后单、同一明细重复提交会命中 OFBiz 首单结果。 */
export function deriveReturnReceiptRequestId(caseId: string, items: ReturnReceiptLine[]): string {
  const canonical = items
    .map((item) => `${item.returnItemSeqId ?? item.productId ?? ""}:${item.quantity}`)
    .sort()
    .join("|")
  const digest = createHash("sha256").update(`${caseId}|${canonical}`).digest("hex").slice(0, 16)
  return `RTN-${caseId}-${digest}`
}

export function buildReturnReceiptRequest(input: BuildReturnReceiptInput): ReturnReceiptRequest {
  const caseId = typeof input.caseId === "string" ? input.caseId.trim() : ""
  if (!caseId) {
    throw new ReturnReceiptError("缺少售后单 ID", "missing_case_id", 400)
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new ReturnReceiptError("缺少收货明细 items", "missing_items")
  }

  const items: ReturnReceiptLine[] = input.items.map((raw) => {
    const quantity = Number(raw.quantity)
    if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity <= 0) {
      throw new ReturnReceiptError("收货数量必须为正整数", "invalid_quantity")
    }
    const returnItemSeqId =
      typeof raw.returnItemSeqId === "string" && raw.returnItemSeqId.trim()
        ? raw.returnItemSeqId.trim()
        : undefined
    const productId =
      typeof raw.productId === "string" && raw.productId.trim() ? raw.productId.trim() : undefined
    if (!returnItemSeqId && !productId) {
      throw new ReturnReceiptError("每个收货行必须提供 returnItemSeqId 或 productId", "missing_line_key")
    }
    return { ...(returnItemSeqId ? { returnItemSeqId } : {}), ...(productId ? { productId } : {}), quantity }
  })

  const explicitRequestId =
    typeof input.requestId === "string" && input.requestId.trim() ? input.requestId.trim() : ""
  const requestId = explicitRequestId || deriveReturnReceiptRequestId(caseId, items)

  return {
    requestId,
    items,
    ...(input.fromFacilityId?.trim() ? { fromFacilityId: input.fromFacilityId.trim() } : {}),
    ...(input.toFacilityId?.trim() ? { toFacilityId: input.toFacilityId.trim() } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  }
}

/** 仅退货/换货类售后单可执行实物收货；退款与质量异议走状态流转。 */
export function assertReceivableCaseType(type: string | null | undefined): void {
  if (type !== "return" && type !== "exchange") {
    throw new ReturnReceiptError(
      `售后类型 ${type ?? "unknown"} 不支持实物收货`,
      "unsupported_after_sale_type",
      409
    )
  }
}
