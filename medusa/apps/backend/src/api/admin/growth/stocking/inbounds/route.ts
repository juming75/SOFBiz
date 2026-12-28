import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { pickStockingFields, resolveSellerStockingAdapter, sendStockingError } from "../../../../../lib/seller/stocking-proxy"

const INBOUND_FIELDS = [
  "requestId",
  "warehouseId",
  "productId",
  "quantity",
  "etaDate",
  "sourceType",
  "sourceRef",
] as const

/** GET /admin/growth/stocking/inbounds — 查询在途登记（代理 OFBiz S5）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const params: Record<string, string | number | undefined> = {
    warehouseId: queryString(req.query.warehouseId),
    productId: queryString(req.query.productId),
    statusId: queryString(req.query.statusId),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listStockingInbounds(params))
  } catch (error) {
    sendStockingError(res, error)
  }
}

/** POST /admin/growth/stocking/inbounds — 登记在途（代理 OFBiz S6，requestId 幂等）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickStockingFields(body, INBOUND_FIELDS)
  try {
    const result = await adapter.createStockingInbound(payload)
    const status = result.replayed ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "growth.stocking_inbound.create",
      targetType: "carpai_stocking_inbound",
      targetId: typeof result.inbound?.inboundId === "string" ? result.inbound.inboundId : null,
      statusCode: status,
      detail: {
        requestId: payload.requestId ?? null,
        warehouseId: payload.warehouseId ?? null,
        replayed: result.replayed,
      },
    })
    res.status(status).json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
