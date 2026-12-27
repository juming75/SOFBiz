import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../modules/channel-hub"
import {
  queryInt,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../lib/channel-hub/http"
import {
  OUTBOX_STATUSES,
  type ChannelHubServiceLike,
} from "../../../../lib/channel-hub/types"

/**
 * GET /admin/channels/outbox?status=&eventType=&aggregateId=&page=&limit=
 * Outbox 查询（含 FAILED/DEAD 死信）；Task 3 补充的可观测端点。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const status = queryString(req.query.status)
  const eventType = queryString(req.query.eventType) ?? queryString(req.query.event_type)
  const aggregateId = queryString(req.query.aggregateId) ?? queryString(req.query.aggregate_id)
  if (status && !(OUTBOX_STATUSES as readonly string[]).includes(status)) {
    sendChannelError(res, 422, 42201, `status 必须为 ${OUTBOX_STATUSES.join("/")}`)
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const filter: Record<string, unknown> = {}
    if (status) filter.status = status
    if (eventType) filter.event_type = eventType
    if (aggregateId) filter.aggregate_id = aggregateId
    const [items, count] = await service.listAndCountChannelOutboxes(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: "DESC" },
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.outbox.list", error)
  }
}
