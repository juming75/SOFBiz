import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../../../lib/live-admin"
import { resolveOrgAdapter, sendOrgError } from "../../../../../../../../lib/org-admin"

/** 角色撤销代理：POST /org/v1/parties/{partyId}/roles/{roleTypeId}/revoke（未分配返回 40443）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  const roleTypeId = pathParam(req, "roleTypeId")
  if (!partyId || !roleTypeId) {
    res.status(422).json({ code: 42264, message: "partyId/roleTypeId 不能为空" })
    return
  }
  try {
    const party = await resolveOrgAdapter(req).revokeOrgRole(partyId, roleTypeId)
    res.json(party)
  } catch (error) {
    sendOrgError(res, error)
  }
}
