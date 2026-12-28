import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { bodyObject, clientIp, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { rfqRateLimiter } from "../../../../lib/growth/rate-limit"
import { notifyRfqWebhook } from "../../../../lib/growth/notify"
import { validateRfqInput } from "../../../../lib/growth/validation"
import { resolvePublicWriteScope, SCOPE_ID_HEADER } from "../../../../lib/seller/scope-runtime"
import type { GrowthServiceLike } from "../../../../lib/growth/types"

const DEDUPE_WINDOW_MS = 5 * 60 * 1000

/** POST /store/growth/rfq — 提交询价线索（仅线索，不生成报价单/订单） */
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
  const validation = validateRfqInput(body, scopeResolution.scopeId)
  if (!validation.ok) {
    sendGrowthError(res, 400, 40003, validation.message)
    return
  }
  const input = validation.value

  const limitKey = `${clientIp(req)}|${input.visitor_id ?? ""}`
  const limit = await rfqRateLimiter.check(limitKey)
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)))
    sendGrowthError(res, 429, 42902, "询价提交过于频繁，请稍后再试")
    return
  }

  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const duplicate = await service.findDuplicateRfq(
      input.scope_id,
      input.visitor_id,
      input.message,
      new Date(Date.now() - DEDUPE_WINDOW_MS)
    )
    if (duplicate) {
      res.status(200).json({
        id: duplicate.id,
        reference: duplicate.reference,
        status: duplicate.status,
        created_at: duplicate.created_at,
        deduplicated: true,
      })
      return
    }

    const rfq = await service.createRfq(input)
    // 通知失败不阻塞落库与响应
    void notifyRfqWebhook(rfq)
    res.status(201).json({
      id: rfq.id,
      reference: rfq.reference,
      status: rfq.status,
      created_at: rfq.created_at,
    })
  } catch (error) {
    sendGrowthUnexpected(res, "rfq.create", error)
  }
}
