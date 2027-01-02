import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../lib/live-admin"
import { bodyString, resolveOrgAdapter, sendOrgError } from "../../../../../../lib/org-admin"

const PARTY_STATUSES = ["PARTY_ENABLED", "PARTY_DISABLED"]

/** 主体启用/停用代理：POST {statusId}，OFBiz /org/v1/parties/{partyId}/status。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  if (!partyId) {
    res.status(422).json({ code: 42264, message: "partyId 不能为空" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const statusId = bodyString(body, "statusId", "status_id").toUpperCase()
  if (!PARTY_STATUSES.includes(statusId)) {
    res.status(422).json({ code: 42264, message: "statusId 必须是 PARTY_ENABLED/PARTY_DISABLED" })
    return
  }
  try {
    const party = await resolveOrgAdapter(req).setOrgPartyStatus(partyId, statusId)
    res.json(party)
  } catch (error) {
    sendOrgError(res, error)
  }
}
