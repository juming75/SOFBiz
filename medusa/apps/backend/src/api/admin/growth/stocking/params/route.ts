import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { pickStockingFields, resolveSellerStockingAdapter, sendStockingError } from "../../../../../lib/seller/stocking-proxy"

const PARAM_FIELDS = [
  "paramType",
  "scopeType",
  "warehouseId",
  "categoryCode",
  "productId",
  "paramValue",
  "effectiveFrom",
  "effectiveTo",
  "sourceType",
  "sourceRef",
  "note",
] as const

/** GET /admin/growth/stocking/params — 查询备货参数（代理 OFBiz S3）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const params: Record<string, string | number | undefined> = {
    paramType: queryString(req.query.paramType),
    warehouseId: queryString(req.query.warehouseId),
    categoryCode: queryString(req.query.categoryCode),
    productId: queryString(req.query.productId),
    asOf: queryString(req.query.asOf),
    limit: queryInt(req.query.limit, 100, 1, 200),
  }
  try {
    res.json(await adapter.listStockingParams(params))
  } catch (error) {
    sendStockingError(res, error)
  }
}

/** POST /admin/growth/stocking/params — 新增备货参数（代理 OFBiz S4）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickStockingFields(body, PARAM_FIELDS)
  try {
    const result = await adapter.createStockingParam(payload)
    const status = result.replayed ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "growth.stocking_param.create",
      targetType: "carpai_stocking_param",
      targetId: typeof result.param?.paramId === "string" ? result.param.paramId : null,
      statusCode: status,
      detail: {
        paramType: payload.paramType ?? null,
        scopeType: payload.scopeType ?? null,
        replayed: result.replayed,
      },
    })
    res.status(status).json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
