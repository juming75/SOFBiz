import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { bodyObject, clientIp, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { eventsRateLimiter } from "../../../../lib/growth/rate-limit"
import { validateEventInput, type NormalizedEventInput } from "../../../../lib/growth/validation"
import { buildTouchFromEvent, validateClickIds, type NormalizedTouchInput } from "../../../../lib/growth/attribution"
import { resolvePublicWriteScope, SCOPE_ID_HEADER } from "../../../../lib/seller/scope-runtime"
import type { SellerDataServiceLike } from "../../../../lib/seller/types"

const MAX_BATCH = 20

/** POST /store/growth/events — 第一方事件采集（白名单 + 限流 + 敏感字段剥离 + 归因触达幂等写入） */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const body = bodyObject(req)
  const scopeResolution = resolvePublicWriteScope({
    bodyScope: body.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, scopeResolution.statusCode, scopeResolution.code, scopeResolution.message)
    return
  }
  const scopeId = scopeResolution.scopeId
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
  const touchByDedupe = new Map<string, NormalizedTouchInput>()
  const errors: Array<{ index: number; reason: string }> = []
  rawEvents.forEach((raw, index) => {
    const result = validateEventInput(raw, now, scopeId)
    if (!result.ok) {
      errors.push({ index, reason: result.message })
      return
    }
    const rawObj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const clickResult = validateClickIds(rawObj.click_ids ?? body.click_ids)
    if (!clickResult.ok) {
      errors.push({ index, reason: clickResult.message })
      return
    }
    accepted.push(result.value)
    const touch = buildTouchFromEvent(result.value, clickResult.value)
    if (touch) touchByDedupe.set(touch.dedupe_key, touch)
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
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    await service.ingestEvents(accepted)
    let touchesCreated = 0
    if (touchByDedupe.size) {
      const touchResult = await service.upsertTouches([...touchByDedupe.values()])
      touchesCreated = touchResult.created
    }
    res.json({
      accepted: accepted.length,
      rejected: errors.length,
      touchesCreated,
      ...(errors.length ? { errors } : {}),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "events.ingest", error)
  }
}
