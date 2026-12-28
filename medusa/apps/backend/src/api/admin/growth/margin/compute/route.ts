import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

/** POST /admin/growth/margin/compute — 计算/重算利润瀑布快照（代理 OFBiz P6）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const orderId = typeof body.orderId === "string" && body.orderId.trim() ? body.orderId.trim() : undefined
  const orderIds = Array.isArray(body.orderIds)
    ? body.orderIds
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .map((value) => value.trim())
    : undefined
  const recalculate = body.recalculate === true || body.recalculate === "true"
  try {
    const result = await adapter.computeMarginWaterfall({
      ...(orderId ? { orderId } : {}),
      ...(orderIds && orderIds.length > 0 ? { orderIds } : {}),
      recalculate,
    })
    await recordErpAdminAudit(req, {
      action: "growth.margin.compute",
      targetType: "carpai_landed_cost",
      targetId: null,
      statusCode: 200,
      detail: {
        orderId: orderId ?? null,
        orderCount: orderIds?.length ?? (orderId ? 1 : 0),
        recalculate,
        completeCount: result.completeCount,
        incompleteCount: result.incompleteCount,
      },
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
