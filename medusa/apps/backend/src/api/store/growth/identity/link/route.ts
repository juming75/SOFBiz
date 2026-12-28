import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../../modules/growth"
import { bodyObject, clientIp, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { eventsRateLimiter } from "../../../../../lib/growth/rate-limit"
import { buildLoginIdentityLink } from "../../../../../lib/growth/attribution"
import { resolvePublicWriteScope, SCOPE_ID_HEADER } from "../../../../../lib/seller/scope-runtime"
import type { SellerDataServiceLike } from "../../../../../lib/seller/types"

/**
 * POST /store/growth/identity/link — 登录后把匿名 visitor 绑定到当前登录客户。
 * customer_id 只取服务端登录态（auth_context.actor_id），不信任客户端传入。
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const authCustomerId = (req as unknown as { auth_context?: { actor_id?: unknown } }).auth_context?.actor_id
  if (typeof authCustomerId !== "string" || !authCustomerId.trim()) {
    sendGrowthError(res, 403, 40302, "需要客户登录态")
    return
  }
  const limit = await eventsRateLimiter.check(clientIp(req))
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)))
    sendGrowthError(res, 429, 42902, "请求过于频繁，请稍后再试")
    return
  }
  const body = bodyObject(req)
  const scopeResolution = resolvePublicWriteScope({
    bodyScope: body.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, scopeResolution.statusCode, scopeResolution.code, scopeResolution.message)
    return
  }
  const linkResult = buildLoginIdentityLink(
    body.visitor_id as string,
    authCustomerId.trim(),
    new Date(),
    scopeResolution.scopeId
  )
  if (!linkResult.ok) {
    sendGrowthError(res, 400, 40003, linkResult.message)
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    const { link, created } = await service.upsertIdentityLink(linkResult.value)
    res.status(created ? 201 : 200).json({
      linked: true,
      link: {
        id: link.id,
        visitor_id: link.visitor_id,
        customer_id: link.customer_id,
        link_type: link.link_type,
        linked_at: link.linked_at,
      },
    })
  } catch (error) {
    sendGrowthUnexpected(res, "identity.link", error)
  }
}
