import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyString,
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const PARTY_TYPES = ["PERSON", "PARTY_GROUP"]
const PARTY_STATUSES = ["PARTY_ENABLED", "PARTY_DISABLED"]

/**
 * 主体列表/创建代理：GET 透传 OFBiz /org/v1/parties 过滤参数；POST 创建主体（PERSON/PARTY_GROUP）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }
  try {
    const result = await resolveOrgAdapter(req).listOrgParties(query)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>

  const partyTypeId = bodyString(body, "partyTypeId", "party_type_id").toUpperCase()
  if (!PARTY_TYPES.includes(partyTypeId)) {
    res.status(422).json({ code: 42264, message: "partyTypeId 必须是 PERSON/PARTY_GROUP" })
    return
  }
  const firstName = bodyString(body, "firstName", "first_name")
  const lastName = bodyString(body, "lastName", "last_name")
  const groupName = bodyString(body, "groupName", "group_name")
  if (partyTypeId === "PERSON" && !firstName && !lastName) {
    res.status(422).json({ code: 42264, message: "PERSON 主体需提供 firstName/lastName 至少一项" })
    return
  }
  if (partyTypeId === "PARTY_GROUP" && !groupName) {
    res.status(422).json({ code: 42264, message: "PARTY_GROUP 主体需提供 groupName" })
    return
  }
  const statusId = bodyString(body, "statusId", "status_id").toUpperCase()
  if (statusId && !PARTY_STATUSES.includes(statusId)) {
    res.status(422).json({ code: 42264, message: "statusId 必须是 PARTY_ENABLED/PARTY_DISABLED" })
    return
  }
  const roleTypeId = bodyString(body, "roleTypeId", "role_type_id")

  try {
    const party = await resolveOrgAdapter(req).createOrgParty({
      ...(bodyString(body, "partyId", "party_id") ? { partyId: bodyString(body, "partyId", "party_id") } : {}),
      partyTypeId,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(groupName ? { groupName } : {}),
      ...(statusId ? { statusId } : {}),
      ...(bodyString(body, "description") ? { description: bodyString(body, "description") } : {}),
      ...(bodyString(body, "externalId", "external_id")
        ? { externalId: bodyString(body, "externalId", "external_id") }
        : {}),
      ...(bodyString(body, "comments") ? { comments: bodyString(body, "comments") } : {}),
      ...(roleTypeId ? { roleTypeId } : {}),
    })
    res.status(201).json(party)
  } catch (error) {
    sendOrgError(res, error)
  }
}
