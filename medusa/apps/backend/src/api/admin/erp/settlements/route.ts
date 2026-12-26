import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { queryInt, queryString } from "../../../../lib/live-admin"
import { listStoreSettlements, sendStoreSettlementError } from "../../../../lib/store-settlements"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const result = await listStoreSettlements(req.scope, {
      storeCode: queryString(req.query.store_code) ?? queryString(req.query.storeCode),
      status: queryString(req.query.status),
      currencyCode: queryString(req.query.currency_code) ?? queryString(req.query.currencyCode),
      limit: queryInt(req.query.limit, 50, 1, 100),
      offset: queryInt(req.query.offset, 0, 0, 100000),
    })
    res.json(result)
  } catch (error) {
    if (sendStoreSettlementError(res, error)) return
    const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER) as {
      error: (message: string, error?: unknown) => void
    }
    logger.error("admin settlement list failed", error)
    res.status(500).json({ code: 50001, message: "结算单列表查询失败" })
  }
}
