import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { sendGrowthUnexpected } from "../../../../lib/growth/http"
import { listTrafficAdapters } from "../../../../lib/seller/adapters"

/** GET /admin/growth/adapters — 适配器配置状态（不返回任何密钥明文） */
export const GET = async (_req: MedusaRequest, res: MedusaResponse) => {
  try {
    res.json({ adapters: listTrafficAdapters() })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.adapters.list", error)
  }
}
