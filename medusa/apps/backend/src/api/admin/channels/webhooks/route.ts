import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../modules/channel-hub"
import {
  queryInt,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../lib/channel-hub/http"
import {
  WEBHOOK_INBOX_STATUSES,
  type ChannelHubServiceLike,
} from "../../../../lib/channel-hub/types"

/**
 * GET /admin/channels/webhooks?channelCode=&status=&eventId=&page=&limit=
 * WebhookInbox 查询（Task 3 可观测端点）：核对验签结果、重复回调 ignored 与处理状态。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const channelCode =
    (queryString(req.query.channelCode) ?? queryString(req.query.channel_code))?.toUpperCase()
  const status = queryString(req.query.status)
  const eventId = queryString(req.query.eventId) ?? queryString(req.query.event_id)
  if (status && !(WEBHOOK_INBOX_STATUSES as readonly string[]).includes(status)) {
    sendChannelError(res, 422, 42201, `status 必须为 ${WEBHOOK_INBOX_STATUSES.join("/")}`)
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const filter: Record<string, unknown> = {}
    if (channelCode) filter.channel_code = channelCode
    if (status) filter.status = status
    if (eventId) filter.event_id = eventId
    const [items, count] = await service.listAndCountChannelWebhookInboxes(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { received_at: "DESC" },
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.webhooks.list", error)
  }
}
