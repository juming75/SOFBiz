import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../modules/channel-hub"
import {
  bodyObject,
  pathParam,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../lib/channel-hub/http"
import {
  bodyString,
  loadChannelOr404,
  requireOfbizChannelCode,
  resolveOfbizProxy,
  sendOfbizProxyError,
} from "../../../../../lib/channel-hub/ofbiz-proxy"
import {
  accountToSnapshot,
  type ChannelHubServiceLike,
  type ChannelListingRecord,
} from "../../../../../lib/channel-hub/types"
import { resolveAdapter, UnknownAdapterError } from "../../../../../lib/channel-hub/adapters"
import { ChannelHubRuleError } from "../../../../../lib/channel-hub/rules"
import { truncateError } from "../../../../../lib/channel-hub/publish"
import {
  computeChannelSellable,
  isQuantityRollback,
  nextPushVersion,
  toStockSyncStateView,
} from "../../../../../lib/channel-hub/stock-sync"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"

/**
 * Task 6 库存同步：
 * - POST /admin/channels/[id]/stock-sync：按 OFBiz 渠道可售快照（DEDICATED 分配余量 / SHARED 自由可分配 - 缓冲）
 *   计算可售量，调用适配器 pushStock；成功写 SYNCED 与单调版本，失败保留 FAILED 不伪造成功；
 *   数量回退使用新版本并写 stock.qty.rollback 审计。
 * - GET /admin/channels/[id]/stock-sync：查询推送状态与版本。
 */
function parseOptionalNumber(raw: unknown): { value?: number; error?: string } {
  if (raw === undefined || raw === null || String(raw).trim() === "") return {}
  const parsed = typeof raw === "number" ? raw : Number(String(raw).trim())
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { error: "buffer 必须为不小于 0 的数字" }
  }
  return { value: parsed }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const body = bodyObject(req)
  const listingId = bodyString(body, "listingId", "listing_id")
  const variantIdInput = bodyString(body, "variantId", "variant_id")
  const productIdInput = bodyString(body, "productId", "product_id")
  const facilityId = bodyString(body, "facilityId", "facility_id")
  const bufferParsed = parseOptionalNumber(body.buffer)
  if (bufferParsed.error) {
    sendChannelError(res, 422, 42243, bufferParsed.error)
    return
  }
  const inventoryModeInput = bodyString(body, "inventoryMode", "inventory_mode")?.toUpperCase()
  if (inventoryModeInput && inventoryModeInput !== "SHARED" && inventoryModeInput !== "DEDICATED") {
    sendChannelError(res, 422, 42243, "inventoryMode 必须为 SHARED 或 DEDICATED")
    return
  }

  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const channelCode = requireOfbizChannelCode(channel, res)
    if (!channelCode) return

    let listing: ChannelListingRecord | null = null
    if (listingId) {
      listing = await service.findChannelListingById(listingId, channel.id)
      if (!listing) {
        sendChannelError(res, 404, 40418, `渠道 Listing 不存在: ${listingId}`)
        return
      }
    } else if (variantIdInput) {
      listing = await service.findChannelListingByVariant(channel.id, variantIdInput)
    }
    const variantId = variantIdInput ?? listing?.variant_id
    const productId = productIdInput ?? listing?.ofbiz_product_id ?? listing?.product_id
    if (!variantId) {
      sendChannelError(res, 422, 42201, "variantId 必填（或提供 listingId）")
      return
    }
    if (!productId) {
      sendChannelError(res, 422, 42201, "productId 必填（或提供含 ofbizProductId 的 listingId）")
      return
    }

    const config = (channel.config ?? {}) as Record<string, unknown>
    const fallbackBuffer =
      typeof config.stockBuffer === "number" && Number.isFinite(config.stockBuffer) && config.stockBuffer >= 0
        ? config.stockBuffer
        : undefined
    const buffer = bufferParsed.value ?? fallbackBuffer

    const proxy = resolveOfbizProxy(req)
    const inventory = await proxy.getChannelInventory(channelCode, productId, {
      ...(facilityId ? { facilityId } : {}),
      ...(buffer !== undefined ? { buffer } : {}),
      ...(inventoryModeInput ? { inventoryMode: inventoryModeInput } : {}),
    })

    let computed
    try {
      computed = computeChannelSellable(inventory, channel.inventory_mode, buffer)
    } catch (error) {
      if (error instanceof ChannelHubRuleError) {
        sendChannelError(res, 422, 42243, `可售库存计算失败: ${error.message}`)
        return
      }
      throw error
    }

    const existing = await service.findChannelStockSyncState(channel.id, variantId)
    const candidateVersion = nextPushVersion(existing?.last_pushed_version)
    const rollback = isQuantityRollback(existing?.last_pushed_qty, computed.qty)

    let adapter
    try {
      adapter = resolveAdapter(channel.adapter_key, {
        env: process.env,
        nodeEnv: process.env.NODE_ENV,
        now: () => new Date(),
      })
    } catch (error) {
      if (error instanceof UnknownAdapterError) {
        sendChannelError(res, 422, 42241, error.message)
        return
      }
      throw error
    }

    let result
    try {
      result = await adapter.pushStock({
        channelAccount: accountToSnapshot(channel),
        variantId,
        qty: computed.qty,
        version: candidateVersion,
      })
    } catch (error) {
      result = { ok: false, errorMessage: `渠道库存推送异常: ${truncateError(error)}` }
    }

    const now = new Date()
    if (!result.ok) {
      const message = truncateError(result.errorMessage || "渠道库存推送失败")
      const state = await service.upsertChannelStockSyncState({
        channelAccountId: channel.id,
        variantId,
        data: {
          status: "FAILED",
          last_error: message,
        },
      })
      await recordErpAdminAudit(req, {
        action: "channel.stock_sync.push",
        targetType: "channel_stock_sync_state",
        targetId: state.id,
        result: "failure",
        statusCode: 502,
        detail: {
          channelAccountId: channel.id,
          channelCode,
          variantId,
          adapterKey: channel.adapter_key,
          computedQty: computed.qty,
          candidateVersion,
          error: message.slice(0, 500),
        },
      })
      res.status(502).json({
        code: 50203,
        message,
        stockSync: toStockSyncStateView(state),
      })
      return
    }

    const parsedPushed = Number(result.pushedQty)
    const pushedQty = Number.isFinite(parsedPushed) ? parsedPushed : computed.qty
    const parsedResultVersion = Number(result.version)
    const confirmedVersion = Math.max(
      candidateVersion,
      Number.isFinite(parsedResultVersion) ? Math.floor(parsedResultVersion) : candidateVersion
    )
    const external = (result.externalStatus ?? null) as Record<string, unknown> | null
    const reportedRaw = external?.platformReportedQty ?? external?.platform_reported_qty
    const reportedParsed = reportedRaw === undefined || reportedRaw === null ? Number.NaN : Number(reportedRaw)
    const reportedQty = Number.isFinite(reportedParsed) ? reportedParsed : null

    const state = await service.upsertChannelStockSyncState({
      channelAccountId: channel.id,
      variantId,
      data: {
        last_pushed_qty: pushedQty,
        last_pushed_version: confirmedVersion,
        status: "SYNCED",
        last_error: null,
        last_pushed_at: now,
        ...(reportedQty !== null
          ? { platform_reported_qty: reportedQty, last_reported_at: now }
          : {}),
      },
    })

    if (rollback) {
      await recordErpAdminAudit(req, {
        action: "stock.qty.rollback",
        targetType: "channel_stock_sync_state",
        targetId: state.id,
        statusCode: 200,
        detail: {
          channelAccountId: channel.id,
          channelCode,
          variantId,
          adapterKey: channel.adapter_key,
          previousQty: Number(existing?.last_pushed_qty),
          nextQty: computed.qty,
          pushedQty,
          version: confirmedVersion,
        },
      })
    }
    await recordErpAdminAudit(req, {
      action: "channel.stock_sync.push",
      targetType: "channel_stock_sync_state",
      targetId: state.id,
      statusCode: 200,
      detail: {
        channelAccountId: channel.id,
        channelCode,
        variantId,
        productId,
        adapterKey: channel.adapter_key,
        mode: computed.mode,
        buffer: computed.buffer,
        computedQty: computed.qty,
        pushedQty,
        version: confirmedVersion,
        rollback,
      },
    })

    res.status(200).json({
      stockSync: toStockSyncStateView(state),
      push: {
        adapterKey: channel.adapter_key,
        requestedQty: computed.qty,
        pushedQty,
        version: confirmedVersion,
        rollback,
        mode: computed.mode,
        buffer: computed.buffer,
        remaining: computed.remaining,
        freeToAllocate: computed.freeToAllocate,
      },
      facilities: inventory.facilities ?? [],
    })
  } catch (error) {
    sendOfbizProxyError(res, error)
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const variantId = queryString(req.query.variantId) ?? queryString(req.query.variant_id)
  const status = queryString(req.query.status)?.toUpperCase()
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const rows = await service.listChannelStockSyncStates(
      {
        channel_account_id: channel.id,
        ...(variantId ? { variant_id: variantId } : {}),
        ...(status ? { status } : {}),
      },
      { take: 200, order: { variant_id: "ASC" } }
    )
    res.json({ items: rows.map(toStockSyncStateView), total: rows.length })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.stock-sync.list", error)
  }
}
