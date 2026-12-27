import { createHash } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { CHANNEL_HUB_MODULE } from "../../../../modules/channel-hub"
import {
  bodyObject,
  isUniqueViolation,
  pathParam,
  sendChannelError,
  sendChannelUnexpected,
} from "../../../../lib/channel-hub/http"
import { resolveAdapter, UnknownAdapterError } from "../../../../lib/channel-hub/adapters"
import { truncateError } from "../../../../lib/channel-hub/publish"
import type { ChannelHubServiceLike } from "../../../../lib/channel-hub/types"

/**
 * A12: POST /hooks/channels/[channelCode]
 * 渠道回调入口（公开，不要求管理员鉴权）：
 * - 先用对应适配器验签：失败返回 401/40101，仅落 IGNORED 审计（signature_valid=false），不执行任何业务副作用；
 * - 验签通过后 parseWebhook，按 (channel_code, event_id) 幂等落 WebhookInbox；
 * - 重复 eventId 返回 200 ignored=true，不重复处理；
 * - 新事件写入 RECEIVED→PROCESSING→PROCESSED 并返回 200。
 * 说明：HMAC 与既有 OFBiz 回调一致，按请求体 compact JSON 字符串计算。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const codeRaw = pathParam(req, "channelCode").trim().toUpperCase()
  if (!codeRaw) {
    sendChannelError(res, 422, 42241, "channelCode 必填")
    return
  }
  try {
    const service = req.scope.resolve(CHANNEL_HUB_MODULE) as unknown as ChannelHubServiceLike
    const channel = await service.findChannelAccountByCode(codeRaw)
    if (!channel) {
      sendChannelError(res, 404, 40417, `渠道档案不存在: ${codeRaw}`)
      return
    }

    const rawBody = JSON.stringify(req.body ?? {})
    const rawHeaders = (req.headers ?? {}) as Record<string, string | string[] | undefined>
    const payloadHash = createHash("sha256").update(rawBody, "utf8").digest("hex")
    const now = new Date()

    let adapter
    try {
      adapter = resolveAdapter(channel.adapter_key, {
        env: process.env,
        nodeEnv: process.env.NODE_ENV,
      })
    } catch (error) {
      if (error instanceof UnknownAdapterError) {
        sendChannelError(res, 422, 42241, error.message)
        return
      }
      throw error
    }

    let verification
    try {
      verification = await adapter.verifyWebhook({ headers: rawHeaders, rawBody })
    } catch (error) {
      verification = { valid: false, reason: truncateError(error) }
    }

    if (!verification.valid) {
      // 仅记录验签失败审计（event_id 带 invalid: 前缀与 payload 哈希，避免被伪造 eventId 污染幂等键）
      const invalidEventId = `invalid:${payloadHash}`
      const existingInvalid = await service.findWebhookInboxByEvent(channel.code, invalidEventId)
      if (!existingInvalid) {
        try {
          await service.createChannelWebhookInboxes({
            channel_code: channel.code,
            event_id: invalidEventId,
            event_type: "invalid_signature",
            payload_hash: payloadHash,
            signature_valid: false,
            status: "IGNORED",
            attempts: 1,
            error: truncateError(verification.reason || "webhook 验签失败"),
            received_at: now,
            processed_at: now,
          })
        } catch (error) {
          if (!isUniqueViolation(error)) throw error
        }
      }
      sendChannelError(res, 401, 40101, "渠道回调验签失败")
      return
    }

    let event
    try {
      event = await adapter.parseWebhook({ headers: rawHeaders, rawBody })
    } catch (error) {
      sendChannelError(res, 422, 42201, `渠道回调事件非法: ${truncateError(error)}`)
      return
    }
    if (!event || !event.eventId || !event.eventType) {
      sendChannelError(res, 422, 42201, "渠道回调缺少 eventId/eventType")
      return
    }

    const existing = await service.findWebhookInboxByEvent(channel.code, event.eventId)
    if (existing) {
      let attempts = Number(existing.attempts ?? 0)
      try {
        const updated = await service.updateChannelWebhookInboxes({
          id: existing.id,
          attempts: attempts + 1,
        })
        attempts = Number(updated.attempts ?? attempts + 1)
      } catch {
        // 重复事件观测计数失败不影响幂等返回
      }
      res.status(200).json({
        ignored: true,
        duplicate: true,
        eventId: event.eventId,
        inboxId: existing.id,
        status: existing.status,
        attempts,
      })
      return
    }

    let inbox
    try {
      inbox = await service.createChannelWebhookInboxes({
        channel_code: channel.code,
        event_id: event.eventId,
        event_type: event.eventType,
        payload_hash: payloadHash,
        signature_valid: true,
        status: "RECEIVED",
        attempts: 0,
        error: null,
        received_at: now,
        processed_at: null,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await service.findWebhookInboxByEvent(channel.code, event.eventId)
        if (raced) {
          try {
            await service.updateChannelWebhookInboxes({
              id: raced.id,
              attempts: Number(raced.attempts ?? 0) + 1,
            })
          } catch {
            // ignore observability failure
          }
        }
        res.status(200).json({
          ignored: true,
          duplicate: true,
          eventId: event.eventId,
          inboxId: raced?.id ?? null,
          status: raced?.status ?? "RECEIVED",
        })
        return
      }
      throw error
    }

    const processing = await service.updateChannelWebhookInboxes({
      id: inbox.id,
      status: "PROCESSING",
      attempts: 1,
    })
    // Task 3：回调接入以验签+幂等落库为主，业务侧同步由后续任务扩展；
    // 当前不修改 Listing/任务/库存，标记 PROCESSED 留痕。
    const processed = await service.updateChannelWebhookInboxes({
      id: inbox.id,
      status: "PROCESSED",
      processed_at: new Date(),
      signature_valid: true,
      error: null,
    })

    res.status(200).json({
      ignored: false,
      duplicate: false,
      eventId: event.eventId,
      eventType: event.eventType,
      inboxId: inbox.id,
      status: processed.status,
      attempts: processing.attempts,
    })
  } catch (error) {
    sendChannelUnexpected(res, "hooks.channels.receive", error)
  }
}
