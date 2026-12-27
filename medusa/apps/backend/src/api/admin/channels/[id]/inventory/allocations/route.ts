import { randomUUID } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../modules/channel-hub"
import {
  bodyObject,
  headerValue,
  pathParam,
  queryInt,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../lib/channel-hub/http"
import {
  bodyString,
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../../lib/channel-hub/types"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"

/**
 * A13: POST /admin/channels/[id]/inventory/allocations
 * 代理 OFBiz O1 创建渠道库存分配；补 channelCode=ofbizChannelCode、幂等键与审计。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const body = bodyObject(req)
  const headerKey = headerValue(req, "idempotency-key")
  const bodyKey = bodyString(body, "requestId", "request_id", "idempotencyKey", "idempotency_key")
  if (headerKey && bodyKey && headerKey !== bodyKey) {
    sendChannelError(res, 422, 42202, "Idempotency-Key 与 body requestId 不一致")
    return
  }
  const requestId = headerKey ?? bodyKey ?? `ch_${randomUUID()}`
  const productId = bodyString(body, "productId", "product_id")
  if (!productId) {
    sendChannelError(res, 422, 42201, "productId 必填")
    return
  }
  const quantityRaw = body.quantity
  const quantity =
    typeof quantityRaw === "number"
      ? quantityRaw
      : typeof quantityRaw === "string" && quantityRaw.trim()
        ? Number(quantityRaw.trim())
        : Number.NaN
  if (!Number.isFinite(quantity) || quantity <= 0) {
    sendChannelError(res, 422, 42243, "quantity 必须为大于 0 的数字")
    return
  }
  const facilityId = bodyString(body, "facilityId", "facility_id")
  const note = bodyString(body, "note")

  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const proxy = resolveOfbizProxy(req)
    const allocation = await proxy.createChannelAllocation(channelCode, {
      requestId,
      productId,
      quantity,
      ...(facilityId ? { facilityId } : {}),
      ...(note ? { note } : {}),
    })
    const status = allocation.idempotentReplay ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "channel.allocation.create",
      targetType: "carpai_channel_allocation",
      targetId: allocation.allocationId,
      statusCode: status,
      detail: {
        channelAccountId: channel.id,
        channelCode,
        requestId,
        productId,
        facilityId: allocation.facilityId,
        quantity: allocation.quantity,
        remainingQuantity: allocation.remainingQuantity,
        idempotentReplay: allocation.idempotentReplay,
      },
    })
    res.status(status).json({ allocation })
  } catch (error) {
    try {
      await recordErpAdminAudit(req, {
        action: "channel.allocation.create",
        targetType: "carpai_channel_allocation",
        targetId: null,
        result: "failure",
        statusCode: 502,
        detail: { channelAccountId: id, requestId, productId, error: String(error).slice(0, 500) },
      })
    } catch {
      // 审计失败不覆盖原始错误
    }
    sendOfbizProxyError(res, error)
  }
}

/**
 * A14: GET /admin/channels/[id]/inventory/allocations
 * 代理 OFBiz O2 查询分配列表；透传 OFBiz 错误。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const productId = queryString(req.query.productId) ?? queryString(req.query.product_id)
  const facilityId = queryString(req.query.facilityId) ?? queryString(req.query.facility_id)
  const statusId = queryString(req.query.statusId) ?? queryString(req.query.status_id)
  const limit = queryInt(req.query.limit, 50, 1, 200)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const proxy = resolveOfbizProxy(req)
    const result = await proxy.listChannelAllocations(channelCode, {
      ...(productId ? { productId } : {}),
      ...(facilityId ? { facilityId } : {}),
      ...(statusId ? { statusId } : {}),
      limit,
    })
    await recordErpAdminAudit(req, {
      action: "channel.allocation.list",
      targetType: "carpai_channel_account",
      targetId: channel.id,
      statusCode: 200,
      detail: {
        channelCode,
        productId: productId ?? null,
        facilityId: facilityId ?? null,
        statusId: statusId ?? null,
        total: result.total,
      },
    })
    res.json({ items: result.items, total: result.total, limit })
  } catch (error) {
    sendOfbizProxyError(res, error)
  }
}
