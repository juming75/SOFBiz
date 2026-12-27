import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  getCapabilityLevel,
  resolveSofbizActor,
  type Capability,
} from "../../../../../lib/authz"

const CAPABILITIES: Capability[] = [
  "erp.access",
  "shop.browse",
  "shop.checkout",
  "merchant.admin",
  "carpai.tools",
  "account.manage",
]

/**
 * Phase 3 诊断接口：返回当前管理员的统一登录角色与 capability 级别（受 /admin/* 角色守卫保护）。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = await resolveSofbizActor(req)
  if (!actor) {
    res.status(403).json({
      code: 40303,
      message: "当前账号未绑定统一登录业务角色，默认拒绝访问管理端",
    })
    return
  }
  const capabilities = Object.fromEntries(
    CAPABILITIES.map((capability) => [capability, getCapabilityLevel(actor.roleTypeId, capability)])
  )
  res.json({
    actorId: actor.actorId,
    userLoginId: actor.userLoginId,
    roleTypeId: actor.roleTypeId,
    partyId: actor.partyId,
    capabilities,
  })
}
