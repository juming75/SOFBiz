import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CHANNEL_HUB_MODULE } from "../../../../../modules/channel-hub"
import {
  bodyObject,
  sendChannelUnexpected,
} from "../../../../../lib/channel-hub/http"
import { processOutboxBatch } from "../../../../../lib/channel-hub/publish-engine"
import type { ChannelHubServiceLike } from "../../../../../lib/channel-hub/types"
import type { QueryGraphFn } from "../../../../../lib/channel-hub/adapters"

function queryGraphFromReq(req: MedusaRequest): QueryGraphFn | undefined {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as {
      graph?: (input: unknown) => Promise<{ data: Array<Record<string, unknown>> }>
    }
    if (!query || typeof query.graph !== "function") return undefined
    return (input) => query.graph!(input)
  } catch {
    return undefined
  }
}

/**
 * A11: POST /admin/channels/outbox/process
 * 显式驱动 Outbox/发布任务处理器（本地/CI 冒烟用），body 可选 { limit }。
 * 返回扫描/处理计数与逐条结果；处理幂等（已 DONE 事件不会重复执行）。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = bodyObject(req)
  const limitRaw = body.limit
  const limit = limitRaw === undefined ? 20 : Math.min(Math.max(Math.floor(Number(limitRaw)) || 20, 1), 100)
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const summary = await processOutboxBatch(
      service,
      {
        queryGraph: queryGraphFromReq(req),
        env: process.env,
        nodeEnv: process.env.NODE_ENV,
      },
      { limit }
    )
    res.json(summary)
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.outbox.process", error)
  }
}
