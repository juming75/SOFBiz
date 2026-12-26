import type { MedusaContainer } from "@medusajs/framework/types"
import { ERP_INTEGRATION_MODULE } from "../modules/erp-integration"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { toOfbizChannelOrderId, toOfbizLineExternalId } from "./erp-order-sync"
import { OfbizApiError } from "../modules/ofbiz-adapter/client"

export const MAX_AFTER_SALE_AUTOMATIC_ATTEMPTS = 8

export interface AfterSalesCaseRecord {
  id: string
  order_id: string
  channel_order_id: string
  type: "return" | "refund" | "exchange" | "quality_dispute"
  status: string
  reason_code: string | null
  reason: string | null
  description: string | null
  items: Array<Record<string, unknown>> | null
  requested_amount: string | null
  currency_code: string
  customer_email: string | null
  ofbiz_doc_id: string | null
  ofbiz_return_id: string | null
  ofbiz_dispute_id: string | null
  idempotency_key: string
  sync_status: "pending" | "synced" | "failed"
  attempts: number
  last_error: string | null
  payload: Record<string, unknown> | null
}

interface IntegrationServiceLike {
  retrieveErpAfterSalesCase(id: string): Promise<AfterSalesCaseRecord>
  updateErpAfterSalesCases(input: Record<string, unknown>): Promise<unknown>
}

interface AdapterLike {
  createAfterSale(payload: Record<string, unknown>): Promise<Record<string, unknown>>
}

/** 将 Medusa 登记的售后/质量异议幂等推送到 OFBiz Return/Claim 适配端点。 */
export async function pushAfterSalesCase(
  container: MedusaContainer,
  caseId: string
): Promise<{ reused?: boolean; record: unknown; response: Record<string, unknown> }> {
  const integration = container.resolve(ERP_INTEGRATION_MODULE) as IntegrationServiceLike
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const record = await integration.retrieveErpAfterSalesCase(caseId)

  if (record.sync_status === "synced" && record.ofbiz_doc_id) {
    return { reused: true, record, response: { afterSaleId: record.ofbiz_doc_id } }
  }

  const payload = {
    idempotencyKey: record.idempotency_key,
    channelAfterSaleId: record.id,
    channelOrderId: record.channel_order_id || toOfbizChannelOrderId(record.order_id),
    medusaOrderId: record.order_id,
    type: record.type,
    reasonCode: record.reason_code,
    reason: record.reason,
    description: record.description,
    items: (Array.isArray(record.items) ? record.items : []).map((item) => {
      const orderLineId =
        typeof item.orderLineId === "string"
          ? item.orderLineId
          : typeof item.order_line_id === "string"
            ? item.order_line_id
            : typeof item.id === "string"
              ? item.id
              : ""
      return {
        ...item,
        orderLineId,
        lineExternalId:
          typeof item.lineExternalId === "string" && item.lineExternalId
            ? item.lineExternalId
            : orderLineId
              ? toOfbizLineExternalId(orderLineId)
              : undefined,
      }
    }),
    requestedAmount: record.requested_amount,
    currencyUomId: (record.currency_code || "CNY").toUpperCase(),
    customerEmail: record.customer_email,
  }

  try {
    const response = await adapter.createAfterSale(payload)
    const ofbizDocId = stringValue(response.afterSaleId) ?? stringValue(response.returnId) ?? record.ofbiz_doc_id
    const ofbizReturnId = stringValue(response.returnId)
    const ofbizDisputeId = stringValue(response.disputeId)
    const nextStatus = mapOfbizStatus(stringValue(response.status), record.type)

    const updated = await integration.updateErpAfterSalesCases({
      id: record.id,
      status: nextStatus,
      sync_status: "synced",
      attempts: record.attempts + 1,
      last_error: null,
      ofbiz_doc_id: ofbizDocId,
      ofbiz_return_id: ofbizReturnId ?? record.ofbiz_return_id,
      ofbiz_dispute_id: ofbizDisputeId ?? record.ofbiz_dispute_id,
      synced_at: new Date(),
      payload: { ...(record.payload ?? {}), lastResponse: response },
    })
    return { record: updated, response }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const isIdempotencyConflict = error instanceof OfbizApiError && error.code === 40901
    await integration.updateErpAfterSalesCases({
      id: record.id,
      status: "failed",
      sync_status: "failed",
      // 40901 是“同键不同业务载荷”的不可自动重试冲突；直接到达补偿上限，避免每 5 分钟重复打 OFBiz。
      attempts: isIdempotencyConflict
        ? Math.max(record.attempts + 1, MAX_AFTER_SALE_AUTOMATIC_ATTEMPTS)
        : record.attempts + 1,
      last_error: message.slice(0, 1000),
    })
    throw error
  }
}

export function mapOfbizStatus(
  ofbizStatus: string | null | undefined,
  type: AfterSalesCaseRecord["type"]
): string {
  const status = (ofbizStatus || "").toUpperCase()
  if (status.includes("COMPLETED") || status.includes("REFUND")) return type === "refund" ? "refunded" : "received"
  if (status.includes("RECEIVED")) return "received"
  if (status.includes("ACCEPTED") || status.includes("REQUESTED")) return "accepted"
  if (status.includes("CANCEL") || status.includes("REJECT")) return "rejected"
  return "pushed"
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null
}
