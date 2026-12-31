import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * IE 线平衡代理：GET 透传 OFBiz /carpai/ie/v1/lines/{lineId}/balance
 * （carpaiIec2GetLineBalance：balancePct/瓶颈工序/节拍对照）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const lineId = queryScalar(req.params?.lineId)
  if (!lineId) {
    res.status(422).json({ code: 42267, message: "lineId 必填" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getIeLineBalance(lineId)
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
