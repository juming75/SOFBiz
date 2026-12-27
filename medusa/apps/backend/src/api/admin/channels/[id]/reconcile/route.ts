import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../modules/channel-hub"
import { pathParam, queryString } from "../../../../../lib/channel-hub/http"
import {
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../lib/channel-hub/types"
import { buildReconcileSummary } from "../../../../../lib/channel-hub/reconcile"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"

const PLATFORM_BLOCKED_REASON =
  "外部平台订单接口未接入（园区平台/自营站订单 API 未配置），平台侧数据标记 blocked，不伪造平台结果"

/**
 * Task 6: GET /admin/channels/[id]/reconcile?productId=
 * 只读三方对账：OFBiz 分配头/流水 + DEDICATED 销售扣减 + 相关库存余额 + Medusa WebhookInbox/库存同步状态；
 * 平台订单数据不可用时输出 blocked。不修改任何账本。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const productId = queryString(req.query.productId) ?? queryString(req.query.product_id)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const proxy = resolveOfbizProxy(req)
    const ofbiz = await proxy.reconcileChannel(channelCode, productId ? { productId } : {})
    const [webhooks, stockStates] = await Promise.all([
      service.listChannelWebhookInboxes(
        { channel_code: channel.code },
        { take: 500, order: { received_at: "DESC" } }
      ),
      service.listChannelStockSyncStates(
        { channel_account_id: channel.id },
        { take: 500, order: { variant_id: "ASC" } }
      ),
    ])
    const summary = buildReconcileSummary({
      channelCode,
      ofbiz,
      webhooks,
      stockStates,
      platformOrders: null,
      platformBlockedReason: PLATFORM_BLOCKED_REASON,
    })
    await recordErpAdminAudit(req, {
      action: "channel.reconcile.read",
      targetType: "carpai_channel_account",
      targetId: channel.id,
      statusCode: 200,
      detail: {
        channelAccountId: channel.id,
        channelCode,
        productId: productId ?? null,
        diffCount: summary.summary.diffCount,
        diffByType: summary.summary.diffByType,
        blockedCount: summary.summary.blockedCount,
      },
    })
    res.json({
      ...summary,
      channel: { id: channel.id, code: channel.code, ofbizChannelCode: channelCode },
      ofbiz: { generatedAt: ofbiz.generatedAt },
      platform: {
        status: summary.platformBlocked ? "blocked" : "verified",
        reason: summary.platformBlocked ? PLATFORM_BLOCKED_REASON : null,
      },
    })
  } catch (error) {
    sendOfbizProxyError(res, error)
  }
}
