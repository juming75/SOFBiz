import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../modules/channel-hub"
import {
  pathParam,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../lib/channel-hub/http"
import {
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../../lib/channel-hub/types"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"

/**
 * A16: GET /admin/channels/[id]/inventory/[productId]?facilityId=&buffer=&inventoryMode=
 * 代理 OFBiz O4 渠道分仓库存/可售快照；渠道未映射 ofbizChannelCode 返回 42241。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const productId = pathParam(req, "productId").trim()
  if (!productId) {
    sendChannelError(res, 422, 42201, "productId 必填")
    return
  }
  const facilityId = queryString(req.query.facilityId) ?? queryString(req.query.facility_id)
  const bufferRaw = queryString(req.query.buffer)
  let buffer: number | undefined
  if (bufferRaw !== undefined) {
    const parsed = Number(bufferRaw)
    if (!Number.isFinite(parsed) || parsed < 0) {
      sendChannelError(res, 422, 42243, "buffer 必须为不小于 0 的数字")
      return
    }
    buffer = parsed
  }
  const inventoryModeQuery =
    queryString(req.query.inventoryMode) ?? queryString(req.query.inventory_mode)

  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const inventoryMode = (inventoryModeQuery ?? channel.inventory_mode ?? "").toUpperCase()
    if (inventoryMode && inventoryMode !== "SHARED" && inventoryMode !== "DEDICATED") {
      sendChannelError(res, 422, 42243, "inventoryMode 必须为 SHARED 或 DEDICATED")
      return
    }
    const proxy = resolveOfbizProxy(req)
    const inventory = await proxy.getChannelInventory(channelCode, productId, {
      ...(facilityId ? { facilityId } : {}),
      ...(buffer !== undefined ? { buffer } : {}),
      ...(inventoryMode ? { inventoryMode } : {}),
    })
    const snapshotAt = new Date().toISOString()
    await recordErpAdminAudit(req, {
      action: "channel.inventory.read",
      targetType: "carpai_channel_account",
      targetId: channel.id,
      statusCode: 200,
      detail: {
        channelCode,
        productId,
        facilityId: facilityId ?? null,
        buffer: buffer ?? null,
        inventoryModeHint: inventory.inventoryModeHint ?? null,
        facilityCount: inventory.facilities?.length ?? 0,
      },
    })
    res.json({
      ...inventory,
      source: "fresh",
      stale: false,
      snapshotAt,
      channel: { id: channel.id, code: channel.code, ofbizChannelCode: channelCode },
    })
  } catch (error) {
    sendOfbizProxyError(res, error)
  }
}
