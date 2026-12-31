import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 工艺路线步骤代理：GET /admin/mes/bom/routing?routingWorkEffortId= 或 ?productId=
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const routingWorkEffortId = queryScalar(req.query?.routingWorkEffortId)
  const productId = queryScalar(req.query?.productId)
  if (!routingWorkEffortId && !productId) {
    res
      .status(422)
      .json({ code: 42263, message: "routingWorkEffortId 或 productId 必填其一" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getBomRouting({
      routingWorkEffortId,
      productId,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}