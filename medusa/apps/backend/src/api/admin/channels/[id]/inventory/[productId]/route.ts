import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../modules/channel-hub"
import { OfbizApiError } from "../../../../../../modules/ofbiz-adapter/client"
import {
  pathParam,
  queryString,
  sendChannelError,
} from "../../../../../../lib/channel-hub/http"
import {
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../../lib/channel-hub/types"
import { computeChannelSellable } from "../../../../../../lib/channel-hub/stock-sync"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"

function isUnreachableError(error: unknown): boolean {
  if (error instanceof OfbizApiError) {
    if (error.httpStatus >= 400 && error.httpStatus < 500) return false
    return true
  }
  return true
}

/**
 * A16: GET /admin/channels/[id]/inventory/[productId]?facilityId=&buffer=&inventoryMode=
 * 代理 OFBiz O4 渠道分仓库存/可售快照；fresh 成功时保存可售快照
 * （platform_reported_qty/last_reported_at）；OFBiz 不可达时回退最近快照并标记 stale=true。
 * 渠道未映射 ofbizChannelCode 返回 42241。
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
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    const inventoryMode = (inventoryModeQuery ?? channel.inventory_mode ?? "").toUpperCase()
    if (inventoryMode && inventoryMode !== "SHARED" && inventoryMode !== "DEDICATED") {
      sendChannelError(res, 422, 42243, "inventoryMode 必须为 SHARED 或 DEDICATED")
      return
    }
    const proxy = resolveOfbizProxy(req)
    try {
      const inventory = await proxy.getChannelInventory(channelCode, productId, {
        ...(facilityId ? { facilityId } : {}),
        ...(buffer !== undefined ? { buffer } : {}),
        ...(inventoryMode ? { inventoryMode } : {}),
      })
      const snapshotDate = new Date()
      const snapshotAt = snapshotDate.toISOString()
      let computed: ReturnType<typeof computeChannelSellable> | null = null
      try {
        computed = computeChannelSellable(inventory, channel.inventory_mode, buffer)
        const listings = await service.listChannelListings(
          { channel_account_id: channel.id },
          { take: 200 }
        )
        const listing = listings.find(
          (item) => item.ofbiz_product_id === productId || item.product_id === productId
        )
        const stateVariantId = listing?.variant_id || `product:${productId}`
        await service.upsertChannelStockSyncState({
          channelAccountId: channel.id,
          variantId: stateVariantId,
          data: {
            platform_reported_qty: computed.qty,
            last_reported_at: snapshotDate,
          },
        })
      } catch (snapshotError) {
        console.error("[channel-hub] inventory snapshot save failed", snapshotError)
      }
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
          sellable: computed?.qty ?? null,
          stale: false,
        },
      })
      res.json({
        ...inventory,
        sellable: computed?.qty ?? null,
        source: "fresh",
        stale: false,
        snapshotAt,
        channel: { id: channel.id, code: channel.code, ofbizChannelCode: channelCode },
      })
      return
    } catch (error) {
      if (!isUnreachableError(error)) {
        sendOfbizProxyError(res, error)
        return
      }
      // OFBiz 不可达：回退最近一次保存的可售快照（stale=true），不伪造 fresh 数据
      const listings = await service.listChannelListings(
        { channel_account_id: channel.id },
        { take: 200 }
      )
      const candidateKeys = new Set<string>([`product:${productId}`])
      for (const listing of listings) {
        if (listing.ofbiz_product_id === productId || listing.product_id === productId) {
          candidateKeys.add(listing.variant_id)
        }
      }
      const states = await service.listChannelStockSyncStates(
        { channel_account_id: channel.id },
        { take: 500 }
      )
      const candidates = states
        .filter(
          (row) =>
            candidateKeys.has(row.variant_id) &&
            row.platform_reported_qty !== null &&
            row.platform_reported_qty !== undefined &&
            Number.isFinite(Number(row.platform_reported_qty))
        )
        .sort((a, b) => {
          const at = a.last_reported_at ? new Date(a.last_reported_at).getTime() : 0
          const bt = b.last_reported_at ? new Date(b.last_reported_at).getTime() : 0
          return bt - at
        })
      const latest = candidates[0]
      if (!latest) {
        sendOfbizProxyError(res, error)
        return
      }
      const cachedQty = Number(latest.platform_reported_qty)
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
          source: "snapshot",
          stale: true,
          cachedSellable: cachedQty,
          snapshotAt: latest.last_reported_at ?? null,
        },
      })
      res.json({
        channelCode,
        productId,
        inventoryModeHint: inventoryMode || channel.inventory_mode,
        buffer: buffer ?? 0,
        facilities: [],
        sellable: cachedQty,
        source: "snapshot",
        stale: true,
        snapshotAt: latest.last_reported_at ?? null,
        warning: "OFBiz 库存接口不可用，返回最近一次可售快照（stale=true）",
        channel: { id: channel.id, code: channel.code, ofbizChannelCode: channelCode },
      })
    }
  } catch (error) {
    sendOfbizProxyError(res, error)
  }
}
