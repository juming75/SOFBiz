import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { pathParam } from "../../../../../lib/live-admin"
import { getStoreSettlement, sendStoreSettlementError } from "../../../../../lib/store-settlements"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = pathParam(req, "id")
  try {
    const settlement = await getStoreSettlement(req.scope, id)
    res.json({ settlement })
  } catch (error) {
    if (sendStoreSettlementError(res, error)) return
    const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER) as {
      error: (message: string, error?: unknown) => void
    }
    logger.error("admin settlement detail failed", error)
    res.status(500).json({ code: 50001, message: "结算单详情查询失败" })
  }
}
