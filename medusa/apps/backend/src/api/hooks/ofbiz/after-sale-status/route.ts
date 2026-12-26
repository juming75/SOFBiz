import { createHmac, randomUUID, timingSafeEqual } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ERP_INTEGRATION_MODULE } from "../../../../modules/erp-integration"
import { mapOfbizStatus } from "../../../../lib/erp-after-sales-sync"

interface AfterSaleStatusEvent {
  eventId: string
  channelAfterSaleId: string
  channelOrderId?: string
  ofbizReturnId?: string
  ofbizDisputeId?: string
  status: string
  occurredAt: string
  message?: string
}

interface CaseRecord {
  id: string
  last_event_id: string | null
  last_event_at: Date | null
  ofbiz_return_id: string | null
  ofbiz_dispute_id: string | null
  payload?: Record<string, unknown> | null
}

interface IntegrationLike {
  retrieveErpAfterSalesCase(id: string): Promise<CaseRecord | null>
  updateErpAfterSalesCases(input: Record<string, unknown>): Promise<unknown>
}

const ALLOWED_STATUS = new Set([
  "REQUESTED",
  "ACCEPTED",
  "RECEIVED",
  "COMPLETED",
  "REFUNDED",
  "MAN_REFUND",
  "CANCELLED",
  "REJECTED",
])

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const traceId = headerValue(req, "x-trace-id") || randomUUID()
  const secret = process.env.OFBIZ_WEBHOOK_SECRET
  if (!secret) {
    res.status(401).json({ code: 40101, message: "webhook secret not configured", traceId })
    return
  }

  const provided = headerValue(req, "x-sofbiz-signature")
  const expected = createHmac("sha256", secret).update(JSON.stringify(req.body ?? {})).digest("hex")
  if (!safeEqual(expected, provided)) {
    res.status(401).json({ code: 40101, message: "invalid signature", traceId })
    return
  }

  const event = (req.body ?? {}) as Partial<AfterSaleStatusEvent>
  if (!isValidEvent(event)) {
    res.status(422).json({ code: 42201, message: "invalid after-sale status event", traceId })
    return
  }

  const service = req.scope.resolve(ERP_INTEGRATION_MODULE) as IntegrationLike
  const record = await service.retrieveErpAfterSalesCase(event.channelAfterSaleId).catch(() => null)
  if (!record) {
    res.status(404).json({ code: 40409, message: "local after-sale case not found", traceId })
    return
  }
  if (record.last_event_id === event.eventId) {
    res.status(202).json({ code: 0, message: "duplicate event ignored", traceId })
    return
  }

  const occurredAt = new Date(event.occurredAt)
  if (record.last_event_at && occurredAt.getTime() < new Date(record.last_event_at).getTime()) {
    res.status(202).json({ code: 0, message: "out-of-order event ignored", traceId })
    return
  }

  const nextStatus = mapOfbizStatus(event.status, "return")
  await service.updateErpAfterSalesCases({
    id: record.id,
    status: nextStatus,
    sync_status: "synced",
    last_event_id: event.eventId,
    last_event_at: occurredAt,
    ofbiz_return_id: event.ofbizReturnId ?? record.ofbiz_return_id,
    ofbiz_dispute_id: event.ofbizDisputeId ?? record.ofbiz_dispute_id,
    payload: {
      ...(record.payload && typeof record.payload === "object" ? record.payload : {}),
      lastStatusEvent: event,
    },
  })

  res.status(202).json({ code: 0, message: "accepted", traceId })
}

function isValidEvent(event: Partial<AfterSaleStatusEvent>): event is AfterSaleStatusEvent {
  return (
    typeof event.eventId === "string" &&
    event.eventId.length > 0 &&
    typeof event.channelAfterSaleId === "string" &&
    event.channelAfterSaleId.length > 0 &&
    typeof event.status === "string" &&
    ALLOWED_STATUS.has(event.status.toUpperCase()) &&
    typeof event.occurredAt === "string" &&
    !Number.isNaN(Date.parse(event.occurredAt))
  )
}

function headerValue(req: MedusaRequest, name: string): string {
  const raw = req.headers[name]
  if (Array.isArray(raw)) return raw[0] ?? ""
  return typeof raw === "string" ? raw : ""
}

function safeEqual(expected: string, provided: string): boolean {
  const left = Buffer.from(expected)
  const right = Buffer.from(provided)
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right)
}
