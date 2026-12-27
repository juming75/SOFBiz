import { randomUUID } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../../../../modules/channel-hub"
import {
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../../../../lib/channel-hub/http"
import { outboxJobRetryKey } from "../../../../../../../lib/channel-hub/publish"
import { enqueueOutbox } from "../../../../../../../lib/channel-hub/publish-engine"
import type { ChannelHubServiceLike } from "../../../../../../../lib/channel-hub/types"

/**
 * A10: POST /admin/channels/publish/jobs/[id]/retry
 * 仅重试 FAILED/REJECTED 子任务：重置为 PENDING 并写入新的 Outbox 事件（新 attempt），
 * 不触碰 SUCCEEDED/SKIPPED 任务；Job 非 PARTIAL/FAILED 或无可重试任务返回 40908。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const id = pathParam(req, "id")
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const job = await service.findChannelPublishJobById(id)
    if (!job) {
      sendChannelError(res, 404, 40419, `发布任务不存在: ${id}`)
      return
    }
    if (job.status !== "PARTIAL" && job.status !== "FAILED") {
      sendChannelError(
        res,
        409,
        40908,
        `当前发布批次状态 ${job.status} 不允许重试（仅 PARTIAL/FAILED 可重试）`
      )
      return
    }
    const tasks = await service.listChannelPublishTasks(
      { job_id: job.id },
      { order: { idempotency_key: "ASC" } }
    )
    const retryable = tasks.filter((task) => task.status === "FAILED" || task.status === "REJECTED")
    if (retryable.length === 0) {
      sendChannelError(res, 409, 40908, "当前发布批次没有可重试的失败/拒绝子任务")
      return
    }

    for (const task of retryable) {
      await service.updateChannelPublishTasks({
        id: task.id,
        status: "PENDING",
        last_error: null,
        next_retry_at: null,
        response_payload: null,
        external_task_id: null,
      })
    }

    const succeededCount = tasks.filter((task) => task.status === "SUCCEEDED").length
    const updatedJob = await service.updateChannelPublishJobs({
      id: job.id,
      status: "PENDING",
      succeeded_count: succeededCount,
      failed_count: 0,
      error_summary: null,
      finished_at: null,
    })

    const outbox = await enqueueOutbox(service, {
      aggregateType: "publish.job",
      aggregateId: job.id,
      eventType: "publish.job.retry",
      payload: {
        jobId: job.id,
        action: job.action,
        retryTaskIds: retryable.map((task) => task.id),
      },
      idempotencyKey: outboxJobRetryKey(job.id, `${Date.now()}-${randomUUID().slice(0, 8)}`),
      availableAt: new Date(),
    })

    const refreshedTasks = await service.listChannelPublishTasks(
      { job_id: job.id },
      { order: { idempotency_key: "ASC" } }
    )
    res.json({
      job: updatedJob,
      tasks: refreshedTasks,
      retriedTaskIds: retryable.map((task) => task.id),
      outboxId: outbox.outbox.id,
    })
  } catch (error) {
    sendChannelUnexpected(res, "admin.channels.publish.jobs.retry", error)
  }
}
