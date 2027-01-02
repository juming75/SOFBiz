import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../lib/live-admin"
import {
  bodyString,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 主体详情/更新代理：GET /org/v1/parties/{partyId}；POST 更新人/组织字段。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  if (!partyId) {
    res.status(422).json({ code: 42264, message: "partyId 不能为空" })
    return
  }
  try {
    const party = await resolveOrgAdapter(req).getOrgParty(partyId)
    res.json(party)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  if (!partyId) {
    res.status(422).json({ code: 42264, message: "partyId 不能为空" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, string> = {}
  for (const key of ["firstName", "lastName", "groupName", "description", "externalId", "comments"] as const) {
    const value = bodyString(body, key)
    if (value) {
      payload[key] = value
    }
  }
  if (Object.keys(payload).length === 0) {
    res.status(422).json({ code: 42264, message: "至少提供一项待更新字段" })
    return
  }
  try {
    const party = await resolveOrgAdapter(req).updateOrgParty(partyId, payload)
    res.json(party)
  } catch (error) {
    sendOrgError(res, error)
  }
}
