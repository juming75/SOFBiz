import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import { resolveSellerStockingAdapter, sendStockingError } from "../../../../../../lib/seller/stocking-proxy"

const SCALAR_FIELDS = ["warehouseId", "productId", "categoryCode", "asOfDate", "ruleVersionId"] as const
const LIST_FIELDS = ["warehouseIds", "productIds", "categoryCodes"] as const

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
  return items.length > 0 ? items : undefined
}

/** POST /admin/growth/stocking/advice/compute — 计算备货建议（代理 OFBiz S10，同日同信号幂等）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const field of SCALAR_FIELDS) {
    const value = body[field]
    if (typeof value === "string" && value.trim()) {
      payload[field] = value.trim()
    }
  }
  for (const field of LIST_FIELDS) {
    const items = stringList(body[field])
    if (items) payload[field] = items
  }
  try {
    const result = await adapter.computeStockingAdvice(payload)
    await recordErpAdminAudit(req, {
      action: "growth.stocking_advice.compute",
      targetType: "carpai_stocking_advice",
      targetId: typeof result.batchId === "string" ? result.batchId : null,
      statusCode: 200,
      detail: {
        ruleVersionId: result.ruleVersionId ?? null,
        asOfDate: result.asOfDate ?? null,
        adviceCount: result.advice?.length ?? 0,
        replayedCount: result.replayedCount ?? 0,
      },
    })
    res.json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
