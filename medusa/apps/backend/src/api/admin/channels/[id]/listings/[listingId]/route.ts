import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../modules/channel-hub"
import {
  bodyObject,
  isUniqueViolation,
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../lib/channel-hub/http"
import { loadChannelOr404 } from "../../../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../../../lib/channel-hub/types"
import { validateListingUpdateInput } from "../../../../../../lib/channel-hub/validation"
import { outboxListingUpdatedKey } from "../../../../../../lib/channel-hub/publish"
import { enqueueOutbox } from "../../../../../../lib/channel-hub/publish-engine"

/**
 * A6: PATCH /admin/channels/[id]/listings/[listingId]
 * 更新覆盖字段，支持 expectedVersion 乐观锁：
 * - 渠道不存在 40417；Listing 不存在 40418；
 * - 覆盖字段非法 42242；externalSku 唯一冲突/版本不符 40908；
 * - 可发布字段变更时 listingVersion + 1。
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const listingId = pathParam(req, "listingId")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await loadChannelOr404(req, service, res, id)
    if (!channel) return
    const existing = await service.findChannelListingById(listingId, channel.id)
    if (!existing) {
      sendChannelError(res, 404, 40418, `渠道 Listing 不存在: ${listingId}`)
      return
    }
    const validation = validateListingUpdateInput(bodyObject(req), existing, channel.config)
    if (!validation.ok) {
      sendChannelError(res, 422, 42242, validation.message, { errors: validation.errors })
      return
    }
    const plan = validation.value
    if (plan.expectedVersion !== existing.listing_version) {
      sendChannelError(
        res,
        409,
        40908,
        `Listing 版本冲突：期望 ${plan.expectedVersion}，当前 ${existing.listing_version}`
      )
      return
    }

    if (typeof plan.updates.external_sku === "string") {
      const duplicateSku = await service.findChannelListingByExternalSku(
        channel.id,
        plan.updates.external_sku
      )
      if (duplicateSku && duplicateSku.id !== existing.id) {
        sendChannelError(res, 409, 40908, `该渠道下 externalSku 已存在: ${plan.updates.external_sku}`)
        return
      }
    }

    if (Object.keys(plan.updates).length === 0) {
      res.json({ listing: existing })
      return
    }

    const result = await service.updateListingWithVersion({
      id: existing.id,
      channelAccountId: channel.id,
      expectedVersion: plan.expectedVersion,
      data: plan.updates,
    })
    if (!result.ok) {
      if (result.reason === "not_found") {
        sendChannelError(res, 404, 40418, `渠道 Listing 不存在: ${listingId}`)
        return
      }
      sendChannelError(res, 409, 40908, "Listing 版本乐观锁不符，请刷新最新数据后重试")
      return
    }
    let outboxId: string | null = null
    if (plan.publishableChanged) {
      const outbox = await enqueueOutbox(service, {
        aggregateType: "listing",
        aggregateId: result.listing.id,
        eventType: "listing.updated",
        payload: {
          listingId: result.listing.id,
          channelAccountId: channel.id,
          listingVersion: result.listing.listing_version,
          productId: result.listing.product_id,
          variantId: result.listing.variant_id,
        },
        idempotencyKey: outboxListingUpdatedKey(result.listing.id, result.listing.listing_version),
      })
      outboxId = outbox.outbox.id
    }
    res.json({ listing: result.listing, outboxId })
  } catch (error) {
    if (isUniqueViolation(error)) {
      sendChannelError(res, 409, 40908, "渠道 Listing 唯一约束冲突（externalSku 已存在）")
      return
    }
    sendChannelUnexpected(res, "admin.channels.listings.update", error)
  }
}
