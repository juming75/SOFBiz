import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * BOM 多层展开代理：GET /admin/mes/bom/explode?productId=&maxDepth=
 * 转发 OFBiz GET /carpai/mes/v1/bom/explode（只读，会话鉴权由 adapter 注入）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = queryScalar(req.query?.productId)
  if (!productId) {
    res.status(422).json({ code: 42263, message: "productId 必填" })
    return
  }
  const maxDepthRaw = queryScalar(req.query?.maxDepth)
  try {
    const result = await resolveOrgAdapter(req).getBomExplode({
      productId,
      maxDepth: maxDepthRaw ? Number(maxDepthRaw) : undefined,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}