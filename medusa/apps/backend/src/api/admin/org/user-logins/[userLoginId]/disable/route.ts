import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../lib/live-admin"
import { resolveOrgAdapter, sendOrgError } from "../../../../../../lib/org-admin"

/** 停用登录账号代理：POST /org/v1/user-logins/{userLoginId}/disable（内置 admin 拒绝停用）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const userLoginId = pathParam(req, "userLoginId")
  if (!userLoginId) {
    res.status(422).json({ code: 42264, message: "userLoginId 不能为空" })
    return
  }
  try {
    const login = await resolveOrgAdapter(req).disableOrgUserLogin(userLoginId)
    res.json(login)
  } catch (error) {
    sendOrgError(res, error)
  }
}
