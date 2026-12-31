import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 工位工效明细代理：GET /admin/mes/efficiency/station?workEffortId=
 * 转发 OFBiz GET /carpai/mes/v1/efficiency/station（只读，会话鉴权由 adapter 注入）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const workEffortId = queryScalar(req.query?.workEffortId)
  if (!workEffortId) {
    res.status(422).json({ code: 42260, message: "workEffortId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getEfficiencyStation({ workEffortId })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
