import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../modules/channel-hub"
import {
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../lib/channel-hub/http"
import type { ChannelHubServiceLike } from "../../../../../../lib/channel-hub/types"

/**
 * A9: GET /admin/channels/publish/jobs/[id]
 * 查询发布批次与子任务状态/错误；不存在 40419。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const job = await service.findChannelPublishJobById(id)
    if (!job) {
      sendChannelError(res, 404, 40419, `发布任务不存在: ${id}`)
      return
    }
    const tasks = await service.listChannelPublishTasks(
      { job_id: job.id },
      { order: { idempotency_key: "ASC" } }
    )
    res.json({ job, tasks })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.publish.jobs.get", error)
  }
}
