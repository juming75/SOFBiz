import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../lib/live-admin"
import { bodyString, resolveOrgAdapter, sendOrgError } from "../../../../../../lib/org-admin"

/** 角色分配代理：POST {roleTypeId}（重复分配 OFBiz 幂等返回 created=false）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  if (!partyId) {
    res.status(422).json({ code: 42264, message: "partyId 不能为空" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const roleTypeId = bodyString(body, "roleTypeId", "role_type_id").toUpperCase()
  if (!roleTypeId) {
    res.status(422).json({ code: 42264, message: "roleTypeId 不能为空" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).assignOrgRole(partyId, roleTypeId)
    res.status(result.created === true ? 201 : 200).json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
