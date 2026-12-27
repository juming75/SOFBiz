import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../modules/channel-hub"
import {
  bodyObject,
  isUniqueViolation,
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../lib/channel-hub/http"
import { enforceChannelStoreScope } from "../../../../lib/authz"
import { loadChannelOr404 } from "../../../../lib/channel-hub/ofbiz-proxy"
import type { ChannelHubServiceLike } from "../../../../lib/channel-hub/types"
import { validateChannelAccountUpdate } from "../../../../lib/channel-hub/validation"

/**
 * A3: PATCH /admin/channels/[id]
 * 更新名称/config/状态/库存模式/映射；不存在 40417；不允许修改 code/platformType/adapterKey（42241）。
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const existing = await loadChannelOr404(req, service, res, id)
    if (!existing) return
    const validation = validateChannelAccountUpdate(existing, bodyObject(req))
    if (!validation.ok) {
      sendChannelError(res, 422, validation.code, validation.message, { errors: validation.errors })
      return
    }
    const updates = validation.value
    if (Object.keys(updates).length === 0) {
      res.json({ channel: existing })
      return
    }
    if (
      typeof (updates as Record<string, unknown>).store_profile_id === "string" &&
      (updates as Record<string, unknown>).store_profile_id !== existing.store_profile_id
    ) {
      const scope = await enforceChannelStoreScope(req, {
        store_profile_id: (updates as Record<string, unknown>).store_profile_id as string,
      })
      if (!scope.allowed) {
        sendChannelError(res, scope.statusCode, scope.code, scope.message)
        return
      }
    }
    const channel = await service.updateChannelAccounts({ id, ...updates })
    res.json({ channel })
  } catch (error) {
    if (isUniqueViolation(error)) {
      sendChannelError(res, 409, 40908, "渠道档案唯一约束冲突")
      return
    }
    sendChannelUnexpected(res, "admin.channels.update", error)
  }
}
