import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import type { LiveRobotConfigDto } from "../../../../modules/ofbiz-adapter/live-types"
import { queryString, sendLiveAdminError } from "../../../../lib/live-admin"
import { requireLiveStoreAccess } from "../../../../lib/live-admin-guard"

interface AdapterLike {
  listLiveRobotConfigs(params: { storeId?: string }): Promise<{ items: LiveRobotConfigDto[]; count: number }>
  createLiveRobotConfig(payload: Record<string, unknown>): Promise<LiveRobotConfigDto>
}

/** GET /admin/live/robot-configs?storeId= — 机器人/数字人配置列表 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const storeId = queryString(req.query.storeId)
  if (!storeId) {
    res.status(400).json({ code: 40001, message: "缺少 storeId（机器人配置按店铺授权查询）" })
    return
  }
  try {
    if (!(await requireLiveStoreAccess(req, res, storeId))) return
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const data = await adapter.listLiveRobotConfigs({ storeId })
    res.json({ items: data.items ?? [], count: data.count ?? 0 })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/**
 * POST /admin/live/robot-configs — 新建机器人配置（一店可多版）。
 * body: storeId(必填), configName(必填), agentId, agentEndpoint, modelName, promptTemplate,
 *       knowledgeScope, voiceId, avatarUrl, localeId, moderationWords, aiLabelText, enabled
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const storeId = typeof body.storeId === "string" ? body.storeId.trim() : ""
  const configName = typeof body.configName === "string" ? body.configName.trim() : ""
  if (!storeId || !configName) {
    res.status(400).json({ code: 40001, message: "缺少 storeId 或 configName" })
    return
  }
  try {
    if (!(await requireLiveStoreAccess(req, res, storeId))) return
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    const config = await adapter.createLiveRobotConfig({ ...body, storeId, configName })
    res.status(201).json({ config })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
