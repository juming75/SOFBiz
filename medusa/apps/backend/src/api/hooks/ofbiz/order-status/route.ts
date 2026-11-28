import { randomUUID } from 'crypto'
import { createHmac, timingSafeEqual } from 'crypto'
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import { OFBIZ_ADAPTER_MODULE } from '../../../../modules/ofbiz-adapter'
import { ERP_ORDER_STATUSES, ErpOrderStatusEvent } from '../../../../modules/ofbiz-adapter/types'

interface AdapterService {
  findStatusEvent(eventId: string): Promise<unknown | null>
  createOfbizOrderStatusEvents(data: Record<string, unknown>): Promise<unknown>
}

/**
 * OFBiz -> Medusa order status callback.
 *
 * The HMAC is computed over the compact JSON representation of the parsed
 * body, so the sender must emit compact JSON with stable field order.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const traceId = headerValue(req, 'x-trace-id') || randomUUID()

  try {
    const secret = process.env.OFBIZ_WEBHOOK_SECRET
    if (!secret) {
      return res.status(401).json({ code: 40101, message: 'webhook secret not configured', traceId })
    }

    const providedSignature = headerValue(req, 'x-sofbiz-signature')
    const expectedSignature = createHmac('sha256', secret)
      .update(JSON.stringify(req.body ?? {}))
      .digest('hex')
    if (!safeEqual(expectedSignature, providedSignature)) {
      return res.status(401).json({ code: 40101, message: 'invalid signature', traceId })
    }

    const event = (req.body ?? {}) as Partial<ErpOrderStatusEvent>
    if (!isValidEvent(event)) {
      return res.status(422).json({ code: 42201, message: 'invalid order status event', traceId })
    }

    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterService
    const existing = await adapter.findStatusEvent(event.eventId)
    if (existing) {
      return res.status(202).json({ code: 0, message: 'duplicate event ignored', traceId })
    }

    await adapter.createOfbizOrderStatusEvents({
      id: event.eventId,
      channel_order_id: event.channelOrderId,
      ofbiz_order_id: event.ofbizOrderId,
      status: event.status,
      occurred_at: new Date(event.occurredAt),
      payload: event,
      received_at: new Date(),
    })

    const orderService = req.scope.resolve(Modules.ORDER)
    let orderUpdated = true
    try {
      const order = await orderService.retrieveOrder(event.channelOrderId)
      await orderService.updateOrders([
        {
          id: event.channelOrderId,
          metadata: {
            ...(order.metadata ?? {}),
            ofbiz_order_id: event.ofbizOrderId,
            ofbiz_status: event.status,
            tracking_number: event.trackingNumber,
            carrier_party_id: event.carrierPartyId,
            last_event_id: event.eventId,
            last_event_at: event.occurredAt,
          },
        },
      ])
    } catch {
      orderUpdated = false
    }

    if (!orderUpdated) {
      return res.status(404).json({ code: 40401, message: 'local order not found', traceId })
    }
    return res.status(202).json({ code: 0, message: 'accepted', traceId })
  } catch {
    return res.status(500).json({ code: 50001, message: 'order status callback failed', traceId })
  }
}

function headerValue(req: MedusaRequest, name: string): string {
  const raw = req.headers[name]
  if (Array.isArray(raw)) {
    return raw[0] ?? ''
  }
  return typeof raw === 'string' ? raw : ''
}

function safeEqual(expected: string, provided: string): boolean {
  const left = Buffer.from(expected)
  const right = Buffer.from(provided)
  if (left.length !== right.length || left.length === 0) {
    return false
  }
  return timingSafeEqual(left, right)
}

function isValidEvent(event: Partial<ErpOrderStatusEvent>): event is ErpOrderStatusEvent {
  const status = event.status as string | undefined
  return (
    typeof event.eventId === 'string' &&
    event.eventId.length > 0 &&
    typeof event.ofbizOrderId === 'string' &&
    event.ofbizOrderId.length > 0 &&
    typeof event.channelOrderId === 'string' &&
    event.channelOrderId.length > 0 &&
    typeof event.occurredAt === 'string' &&
    typeof status === 'string' &&
    (ERP_ORDER_STATUSES as readonly string[]).includes(status)
  )
}
