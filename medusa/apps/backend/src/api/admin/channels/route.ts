import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../modules/channel-hub"
import {
  bodyObject,
  isUniqueViolation,
  queryInt,
  queryString,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../lib/channel-hub/http"
import { enforceChannelStoreScope } from "../../../lib/authz"
import {
  CHANNEL_STATUSES,
  PLATFORM_TYPES,
  type ChannelHubServiceLike,
} from "../../../lib/channel-hub/types"
import { validateChannelAccountCreate } from "../../../lib/channel-hub/validation"

/**
 * A1: GET /admin/channels?status=&platformType=&page=&limit=
 * 渠道档案列表（管理员鉴权由 /admin 中间件提供）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const status = queryString(req.query.status)
  const platformType =
    queryString(req.query.platformType) ?? queryString(req.query.platform_type)
  if (status && !(CHANNEL_STATUSES as readonly string[]).includes(status)) {
    sendChannelError(res, 422, 42201, `status 必须为 ${CHANNEL_STATUSES.join("/")}`)
    return
  }
  if (platformType && !(PLATFORM_TYPES as readonly string[]).includes(platformType)) {
    sendChannelError(res, 422, 42201, `platformType 必须为 ${PLATFORM_TYPES.join("/")}`)
    return
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const filter: Record<string, unknown> = {}
    if (status) filter.status = status
    if (platformType) filter.platform_type = platformType
    const [items, count] = await service.listAndCountChannelAccounts(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: "DESC" },
    })
    res.json({ items, count, page, limit })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.list", error)
  }
}

/**
 * A2: POST /admin/channels
 * 创建渠道档案：code 唯一（40908）、platformType/adapterKey 合法（42241）、缺字段（42201）；
 * config 中疑似密钥字段拒绝，密钥只允许通过 credentialsRef 引用。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const validation = validateChannelAccountCreate(bodyObject(req))
  if (!validation.ok) {
    sendChannelError(res, 422, validation.code, validation.message, { errors: validation.errors })
    return
  }
  const input = validation.value
  try {
    if (input.store_profile_id) {
      const scope = await enforceChannelStoreScope(req, {
        store_profile_id: input.store_profile_id,
      })
      if (!scope.allowed) {
        sendChannelError(res, scope.statusCode, scope.code, scope.message)
        return
      }
    }
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const existing = await service.findChannelAccountByCode(input.code)
    if (existing) {
      sendChannelError(res, 409, 40908, `渠道 code 已存在: ${input.code}`)
      return
    }
    const channel = await service.createChannelAccounts(input as unknown as Record<string, unknown>)
    res.status(201).json({ channel })
  } catch (error) {
    if (isUniqueViolation(error)) {
      sendChannelError(res, 409, 40908, `渠道 code 已存在: ${input.code}`)
      return
    }
    sendChannelUnexpected(res, "admin.channels.create", error)
  }
}
