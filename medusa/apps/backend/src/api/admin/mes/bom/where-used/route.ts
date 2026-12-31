import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * BOM Where-used 反查代理：GET /admin/mes/bom/where-used?productId=&maxDepth=
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = queryScalar(req.query?.productId)
  if (!productId) {
    res.status(422).json({ code: 42263, message: "productId 必填" })
    return
  }
  const maxDepthRaw = queryScalar(req.query?.maxDepth)
  try {
    const result = await resolveOrgAdapter(req).getBomWhereUsed({
      productId,
      maxDepth: maxDepthRaw ? Number(maxDepthRaw) : undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}