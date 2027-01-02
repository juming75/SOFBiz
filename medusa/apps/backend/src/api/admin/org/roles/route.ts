import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryScalar, resolveOrgAdapter, sendOrgError } from "../../../../lib/org-admin"

/** 角色字典代理：GET /org/v1/roles（keyword 模糊过滤角色 ID/描述）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const keyword = queryScalar(req.query?.keyword)
  const limit = queryScalar(req.query?.limit)
  try {
    const result = await resolveOrgAdapter(req).listOrgRoles({
      ...(keyword ? { keyword } : {}),
      ...(limit ? { limit } : {}),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
