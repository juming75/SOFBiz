import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../modules/channel-hub"
import {
  bodyObject,
  isUniqueViolation,
  pathParam,
  queryInt,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../lib/channel-hub/http"
import {
  LISTING_STATUSES,
  type ChannelHubServiceLike,
} from "../../../../../lib/channel-hub/types"
import { validateListingCreateInput } from "../../../../../lib/channel-hub/validation"

/**
 * A4: GET /admin/channels/[id]/listings?status=&variantId=&page=&limit=
 * 渠道不存在 40417；返回该渠道下 Listing 列表。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  const status = queryString(req.query.status)
  const variantId = queryString(req.query.variantId) ?? queryString(req.query.variant_id)
  if (status && !(LISTING_STATUSES as readonly string[]).includes(status)) {
    sendChannelError(res, 422, 42201, `status 必须为 ${LISTING_STATUSES.join("/")}`)
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await service.findChannelAccountById(id)
    if (!channel) {
      sendChannelError(res, 404, 40417, `渠道档案不存在: ${id}`)
      return
    }
    const filter: Record<string, unknown> = { channel_account_id: channel.id }
    if (status) filter.status = status
    if (variantId) filter.variant_id = variantId
    const [items, count] = await service.listAndCountChannelListings(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: "DESC" },
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.listings.list", error)
  }
}

/**
 * A5: POST /admin/channels/[id]/listings
 * 创建/绑定渠道 Listing：缺必填/覆盖非法（42242）、唯一冲突（40908）、渠道不存在（40417）；
 * 初始状态 DRAFT，listingVersion=1。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await service.findChannelAccountById(id)
    if (!channel) {
      sendChannelError(res, 404, 40417, `渠道档案不存在: ${id}`)
      return
    }
    const validation = validateListingCreateInput(bodyObject(req), channel.config)
    if (!validation.ok) {
      sendChannelError(res, 422, 42242, validation.message, { errors: validation.errors })
      return
    }
    const input = validation.value

    const duplicateVariant = await service.findChannelListingByVariant(channel.id, input.variant_id)
    if (duplicateVariant) {
      sendChannelError(res, 409, 40908, `该渠道下 variantId 已绑定 Listing: ${input.variant_id}`)
      return
    }
    const duplicateSku = await service.findChannelListingByExternalSku(channel.id, input.external_sku)
    if (duplicateSku) {
      sendChannelError(res, 409, 40908, `该渠道下 externalSku 已存在: ${input.external_sku}`)
      return
    }

    const listing = await service.createChannelListings({
      channel_account_id: channel.id,
      ...input,
      external_product_id: null,
      status: "DRAFT",
      listing_version: 1,
      last_published_version: null,
      last_error: null,
      external_status: null,
      published_at: null,
      last_synced_at: null,
    })
    res.status(201).json({ listing })
  } catch (error) {
    if (isUniqueViolation(error)) {
      sendChannelError(res, 409, 40908, "渠道 Listing 唯一约束冲突（variantId 或 externalSku 已存在）")
      return
    }
    sendChannelUnexpected(res, "admin.channels.listings.create", error)
  }
}
