import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import { pathParam } from "../../../../../lib/live-admin"

interface SalesReversalAdapter {
  getSalesDeductionReversal(reversalId: string): Promise<unknown>
}

/** 查询单张销售扣减人工冲销单（含冲销明细与库存流水锚点）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reversalId = pathParam(req, "reversalId")
  if (!reversalId) {
    res.status(400).json({ code: 40001, message: "缺少 reversalId 路径参数" })
    return
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as SalesReversalAdapter
  try {
    res.json(await adapter.getSalesDeductionReversal(reversalId))
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    res.status(502).json({ code: 50202, message })
  }
}
