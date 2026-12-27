import { randomUUID } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../../../modules/channel-hub"
import {
  bodyObject,
  headerValue,
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../../../lib/channel-hub/http"
import {
  bodyString,
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../../../../lib/channel-hub/types"
import { recordErpAdminAudit } from "../../../../../../../../lib/erp-admin-audit"

/**
 * A15: POST /admin/channels/[id]/inventory/allocations/[allocationId]/release
 * 代理 OFBiz O3 释放分配余量：quantity 省略即释放全部剩余；错误码 40420/42245/40909/40901 透传。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const allocationId = pathParam(req, "allocationId")
  const body = bodyObject(req)
  const headerKey = headerValue(req, "idempotency-key")
  const bodyKey = bodyString(body, "requestId", "request_id", "idempotencyKey", "idempotency_key")
  if (headerKey && bodyKey && headerKey !== bodyKey) {
    sendChannelError(res, 422, 42202, "Idempotency-Key 与 body requestId 不一致")
    return
  }
  const requestId = headerKey ?? bodyKey ?? `ch_rel_${randomUUID()}`

  let quantity: number | undefined
  if (body.quantity !== undefined && body.quantity !== null && String(body.quantity).trim() !== "") {
    const parsed = typeof body.quantity === "number" ? body.quantity : Number(String(body.quantity).trim())
    if (!Number.isFinite(parsed) || parsed <= 0) {
      sendChannelError(res, 422, 42243, "quantity 必须为大于 0 的数字")
      return
    }
    quantity = parsed
  }
  const note = bodyString(body, "note")

  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const proxy = resolveOfbizProxy(req)
    const allocation = await proxy.releaseChannelAllocation(channelCode, allocationId, {
      requestId,
      ...(quantity !== undefined ? { quantity } : {}),
      ...(note ? { note } : {}),
    })
    const status = allocation.idempotentReplay ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "channel.allocation.release",
      targetType: "carpai_channel_allocation",
      targetId: allocation.allocationId,
      statusCode: status,
      detail: {
        channelAccountId: channel.id,
        channelCode,
        requestId,
        quantity: quantity ?? "ALL_REMAINING",
        releasedQuantity: allocation.releasedQuantity,
        remainingQuantity: allocation.remainingQuantity,
        statusId: allocation.statusId,
        idempotentReplay: allocation.idempotentReplay,
      },
    })
    res.status(status).json({ allocation })
  } catch (error) {
    try {
      await recordErpAdminAudit(req, {
        action: "channel.allocation.release",
        targetType: "carpai_channel_allocation",
        targetId: allocationId || null,
        result: "failure",
        statusCode: 502,
        detail: { channelAccountId: id, requestId, error: String(error).slice(0, 500) },
      })
    } catch {
      // ignore audit failure
    }
    sendOfbizProxyError(res, error)
  }
}
