import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import { getErpAdminActor, recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"

const SOFBIZ_PROVIDER = "sofbiz"

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/**
 * 统一登录收敛（Phase 2）：把当前 Medusa 管理员绑定到 OFBiz 账号，使 SOFBiz 统一登录可换取商户后台会话。
 *
 * 1. 调 OFBiz `POST /rest/carpai/auth/bind-medusa`：校验 OFBiz 账号存在、仅 FACTORY/MERCHANT、写 CarpaiIdentityMap.medusaUserId；
 * 2. 在当前管理员 auth_identity 下创建/幂等更新 `provider='sofbiz', entity_id=<userLoginId>` 的 provider_identity，
 *    保留原 auth_identity.app_metadata.user_id，SSO 回调即可签发带 actor_id 的管理员令牌；
 * 3. 同一 OFBiz 账号不允许重复绑定到其他管理员（40901），重复调用同一绑定幂等返回 200。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const userLoginId = bodyString(body, "userLoginId", "user_login_id")
  const { actorId, actorEmail } = getErpAdminActor(req)

  if (!userLoginId) {
    res.status(422).json({ code: 42201, message: "缺少 OFBiz 账号 userLoginId" })
    return
  }
  if (!actorId || actorId === "unknown-admin") {
    res.status(401).json({ code: 40106, message: "缺少管理员登录上下文，请先登录商户后台" })
    return
  }

  const authModule = req.scope.resolve(Modules.AUTH) as any
  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as {
    bindMedusaIdentity: (payload: { userLoginId: string; medusaUserId: string }) => Promise<{
      identityId: string
      userLoginId: string
      partyId?: string
      roleTypeId: string
      medusaUserId: string
    }>
  }

  try {
    // 1) OFBiz 侧角色校验 + 身份映射表回填（BUYER 账号会被 40303 拒绝）
    let bound: Awaited<ReturnType<typeof adapter.bindMedusaIdentity>>
    try {
      bound = await adapter.bindMedusaIdentity({ userLoginId, medusaUserId: actorId })
    } catch (error) {
      if (error instanceof OfbizApiError) {
        const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
        await recordErpAdminAudit(req, {
          action: "sso.identity.bind",
          targetType: "carpai_identity_map",
          targetId: null,
          result: "failure",
          statusCode: status,
          detail: { userLoginId, medusaUserId: actorId, code: error.code, error: error.message.slice(0, 300) },
        })
        res.status(status).json({ code: error.code, message: error.message })
        return
      }
      throw error
    }

    // 2) 定位当前管理员的 auth_identity（app_metadata.user_id = actorId）
    const identities = (await authModule.listAuthIdentities({}, { take: 2000 })) as Array<{
      id: string
      app_metadata?: Record<string, unknown> | null
    }>
    const identity = identities.find((item) => item.app_metadata?.user_id === actorId)
    if (!identity) {
      await recordErpAdminAudit(req, {
        action: "sso.identity.bind",
        targetType: "carpai_identity_map",
        targetId: bound.identityId,
        result: "failure",
        statusCode: 422,
        detail: { userLoginId, medusaUserId: actorId, reason: "missing_auth_identity" },
      })
      res.status(422).json({ code: 42238, message: "当前管理员缺少认证身份记录（auth_identity），无法绑定统一登录" })
      return
    }

    // 3) 写 provider_identity：一 OFBiz 账号只能绑定一个管理员
    const existing = (await authModule.listProviderIdentities({
      entity_id: userLoginId,
      provider: SOFBIZ_PROVIDER,
    })) as Array<{ id: string; auth_identity_id?: string }>
    const existingOwnedByOther = existing.find(
      (item) => item.auth_identity_id && item.auth_identity_id !== identity.id
    )
    if (existingOwnedByOther) {
      await recordErpAdminAudit(req, {
        action: "sso.identity.bind",
        targetType: "carpai_identity_map",
        targetId: bound.identityId,
        result: "failure",
        statusCode: 409,
        detail: { userLoginId, medusaUserId: actorId, conflictProviderIdentityId: existingOwnedByOther.id },
      })
      res.status(409).json({
        code: 40907,
        message: `OFBiz 账号 ${userLoginId} 已绑定其他商户后台用户，请先由管理员解绑后再绑定`,
      })
      return
    }

    const userMetadata = {
      userLoginId,
      roleTypeId: bound.roleTypeId,
      partyId: bound.partyId ?? null,
      boundByMedusaUserId: actorId,
      boundAt: new Date().toISOString(),
    }
    let providerIdentityId: string | undefined
    let replay = false
    if (existing.length > 0) {
      replay = true
      providerIdentityId = existing[0].id
      await authModule.updateProviderIdentities({
        id: existing[0].id,
        user_metadata: userMetadata,
      })
    } else {
      const created = (await authModule.createProviderIdentities([
        {
          entity_id: userLoginId,
          provider: SOFBIZ_PROVIDER,
          auth_identity_id: identity.id,
          user_metadata: userMetadata,
        },
      ])) as Array<{ id?: string }> | { id?: string }
      providerIdentityId = Array.isArray(created) ? created[0]?.id : created?.id
    }

    const statusCode = replay ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "sso.identity.bind",
      targetType: "carpai_identity_map",
      targetId: bound.identityId,
      statusCode,
      detail: {
        userLoginId,
        medusaUserId: actorId,
        actorEmail,
        roleTypeId: bound.roleTypeId,
        partyId: bound.partyId ?? null,
        authIdentityId: identity.id,
        providerIdentityId: providerIdentityId ?? null,
        idempotentReplay: replay,
      },
    })

    res.status(statusCode).json({
      bound: true,
      idempotentReplay: replay,
      identityId: bound.identityId,
      userLoginId,
      medusaUserId: actorId,
      roleTypeId: bound.roleTypeId,
      partyId: bound.partyId ?? null,
      authIdentityId: identity.id,
      providerIdentityId: providerIdentityId ?? null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "sso.identity.bind",
      targetType: "carpai_identity_map",
      targetId: null,
      result: "failure",
      statusCode: 502,
      detail: { userLoginId, medusaUserId: actorId, error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
