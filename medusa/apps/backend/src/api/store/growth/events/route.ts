import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { bodyObject, clientIp, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { eventsRateLimiter } from "../../../../lib/growth/rate-limit"
import { validateEventInput, type NormalizedEventInput } from "../../../../lib/growth/validation"
import type { GrowthServiceLike } from "../../../../lib/growth/types"

const MAX_BATCH = 20

/** POST /store/growth/events — 第一方事件采集（白名单 + 限流 + 敏感字段剥离） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = bodyObject(req)
  let rawEvents: unknown[]
  if (Array.isArray(body.events)) {
    rawEvents = body.events
  } else if (body.event_name !== undefined) {
    rawEvents = [body]
  } else {
    sendGrowthError(res, 400, 40003, "events 必须为 1-20 条事件数组")
    return
  }
  if (!rawEvents.length || rawEvents.length > MAX_BATCH) {
    sendGrowthError(res, 400, 40003, `events 数量必须在 1-${MAX_BATCH} 之间`)
    return
  }

  const limit = await eventsRateLimiter.check(clientIp(req))
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)))
    sendGrowthError(res, 429, 42902, "事件上报过于频繁，请稍后再试")
    return
  }

  const now = new Date()
  const accepted: NormalizedEventInput[] = []
  const errors: Array<{ index: number; reason: string }> = []
  rawEvents.forEach((raw, index) => {
    const result = validateEventInput(raw, now)
    if (result.ok) accepted.push(result.value)
    else errors.push({ index, reason: result.message })
  })

  if (!accepted.length) {
    res.status(400).json({
      code: 40003,
      message: `事件校验全部失败: ${errors[0]?.reason ?? "格式非法"}`,
      errors,
    })
    return
  }

  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    await service.ingestEvents(accepted)
    res.json({
      accepted: accepted.length,
      rejected: errors.length,
      ...(errors.length ? { errors } : {}),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "events.ingest", error)
  }
}
