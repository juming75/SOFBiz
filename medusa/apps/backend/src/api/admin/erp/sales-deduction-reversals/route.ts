import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../lib/erp-admin-audit"
import type {
  ErpSalesDeductionReversalCreateRequest,
  ErpSalesDeductionReversalList,
  ErpSalesDeductionReversalListQuery,
} from "../../../../modules/ofbiz-adapter/types"

interface SalesReversalAdapter {
  listSalesDeductionReversals(
    query?: ErpSalesDeductionReversalListQuery
  ): Promise<ErpSalesDeductionReversalList>
  createSalesDeductionReversal(
    payload: ErpSalesDeductionReversalCreateRequest
  ): Promise<unknown>
}

function scalar(value: unknown): string | undefined {
  if (Array.isArray(value)) return scalar(value[0])
  if (typeof value === "string" && value.trim()) return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

function stringField(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return undefined
}

function numberField(body: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = body[key]
    if (value === undefined || value === null || value === "") continue
    const numeric = Number(value)
    if (Number.isFinite(numeric) && numeric > 0) return numeric
  }
  return undefined
}

function sendUpstreamError(res: MedusaResponse, error: unknown) {
  if (error instanceof OfbizApiError) {
    const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
    res.status(status).json({ code: error.code, message: error.message })
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  res.status(502).json({ code: 50202, message })
}

/** D5 销售扣减人工冲销单集合：GET 查询，POST 创建并同步回补库存。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: ErpSalesDeductionReversalListQuery = {}
  for (const key of ["reversalId", "requestId", "deductionId", "orderId", "statusId", "limit", "offset"]) {
    const value = scalar(req.query?.[key])
    if (value !== undefined) {
      ;(query as Record<string, string | number>)[key] = key === "limit" || key === "offset" ? Number(value) : value
    }
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SalesReversalAdapter
  try {
    res.json(await adapter.listSalesDeductionReversals(query))
  } catch (error) {
    sendUpstreamError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const requestId = stringField(body, "requestId", "request_id")
  const reasonCode = stringField(body, "reasonCode", "reason_code")?.toUpperCase()
  const targetFacilityId = stringField(body, "targetFacilityId", "target_facility_id")
  const rawItems = Array.isArray(body.items) ? body.items : []

  if (!requestId || !reasonCode || !targetFacilityId || rawItems.length === 0) {
    res.status(422).json({
      code: 42257,
      message: "requestId、reasonCode、targetFacilityId 与非空 items 为必填",
    })
    return
  }

  const items: ErpSalesDeductionReversalCreateRequest["items"] = []
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object") {
      res.status(422).json({ code: 42257, message: "items 每行必须是对象" })
      return
    }
    const line = rawItem as Record<string, unknown>
    const quantity = numberField(line, "quantity")
    const deductionItemId = stringField(line, "deductionItemId", "deduction_item_id")
    const orderItemSeqId = stringField(line, "orderItemSeqId", "order_item_seq_id")
    const productId = stringField(line, "productId", "product_id")
    if (!quantity || (!deductionItemId && !orderItemSeqId && !productId)) {
      res.status(422).json({
        code: 42257,
        message: "每条冲销明细必须包含正数 quantity，以及 deductionItemId 或 orderItemSeqId/productId 定位键",
      })
      return
    }
    items.push({
      ...(deductionItemId ? { deductionItemId } : {}),
      ...(orderItemSeqId ? { orderItemSeqId } : {}),
      ...(productId ? { productId } : {}),
      quantity,
    })
  }

  const payload: ErpSalesDeductionReversalCreateRequest = {
    requestId,
    reasonCode,
    targetFacilityId,
    items,
    ...(stringField(body, "deductionId", "deduction_id")
      ? { deductionId: stringField(body, "deductionId", "deduction_id") }
      : {}),
    ...(stringField(body, "orderId", "order_id")
      ? { orderId: stringField(body, "orderId", "order_id") }
      : {}),
    ...(stringField(body, "note") ? { note: stringField(body, "note") } : {}),
    ...(stringField(body, "approvalUserLoginId", "approval_user_login_id")
      ? { approvalUserLoginId: stringField(body, "approvalUserLoginId", "approval_user_login_id") }
      : {}),
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SalesReversalAdapter
  try {
    const result = await adapter.createSalesDeductionReversal(payload)
    const document = result as { reversalId?: string; idempotentReplay?: boolean }
    await recordErpAdminAudit(req, {
      action: "sales_deduction_reversal.create",
      targetType: "carpai_sales_deduction_reversal",
      targetId: document.reversalId ?? null,
      result: "success",
      statusCode: document.idempotentReplay ? 200 : 201,
      detail: {
        requestId,
        reversalId: document.reversalId ?? null,
        reasonCode,
        targetFacilityId,
        itemCount: items.length,
        replay: Boolean(document.idempotentReplay),
      },
    })
    res.status(document.idempotentReplay ? 200 : 201).json(result)
  } catch (error) {
    const upstream = error instanceof OfbizApiError ? error : null
    await recordErpAdminAudit(req, {
      action: "sales_deduction_reversal.create",
      targetType: "carpai_sales_deduction_reversal",
      targetId: null,
      result: "failure",
      statusCode: upstream?.httpStatus ?? 502,
      detail: {
        requestId,
        code: upstream?.code ?? 50202,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
      },
    })
    sendUpstreamError(res, error)
  }
}
