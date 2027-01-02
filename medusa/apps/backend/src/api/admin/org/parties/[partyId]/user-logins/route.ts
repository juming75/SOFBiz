import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { pathParam } from "../../../../../../lib/live-admin"
import { bodyString, resolveOrgAdapter, sendOrgError } from "../../../../../../lib/org-admin"

/**
 * 登录账号创建代理：POST {userLoginId, currentPassword, currentPasswordVerify?}。
 * OFBiz 经 createUserLogin 服务加密密码并关联主体；密码仅透传不落日志。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const partyId = pathParam(req, "partyId")
  if (!partyId) {
    res.status(422).json({ code: 42264, message: "partyId 不能为空" })
    return
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const userLoginId = bodyString(body, "userLoginId", "user_login_id")
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : bodyString(body, "current_password")
  const currentPasswordVerify =
    typeof body.currentPasswordVerify === "string"
      ? body.currentPasswordVerify
      : bodyString(body, "current_password_verify")
  if (!userLoginId) {
    res.status(422).json({ code: 42264, message: "userLoginId 不能为空" })
    return
  }
  if (!currentPassword || currentPassword.length < 5) {
    res.status(422).json({ code: 42264, message: "currentPassword 必填且至少 5 位" })
    return
  }
  if (currentPasswordVerify && currentPasswordVerify !== currentPassword) {
    res.status(422).json({ code: 42264, message: "currentPasswordVerify 与 currentPassword 不一致" })
    return
  }
  try {
    const login = await resolveOrgAdapter(req).createOrgUserLogin(partyId, {
      userLoginId,
      currentPassword,
      ...(currentPasswordVerify ? { currentPasswordVerify } : {}),
    })
    res.status(201).json(login)
  } catch (error) {
    sendOrgError(res, error)
  }
}
