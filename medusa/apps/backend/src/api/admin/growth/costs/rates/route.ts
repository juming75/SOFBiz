import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

const RATE_FIELDS = [
  "rateTypeId",
  "scopeType",
  "productId",
  "categoryCode",
  "marketCode",
  "channelCode",
  "hsCode",
  "calcMethod",
  "unitAmount",
  "percentRate",
  "percentBase",
  "currencyUomId",
  "effectiveFrom",
  "effectiveTo",
  "sourceType",
  "sourceRef",
  "note",
] as const

/** GET /admin/growth/costs/rates — 查询成本要素费率（代理 OFBiz P1）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  const params: Record<string, string | number | undefined> = {
    rateTypeId: queryString(req.query.rateTypeId),
    productId: queryString(req.query.productId),
    categoryCode: queryString(req.query.categoryCode),
    marketCode: queryString(req.query.marketCode),
    channelCode: queryString(req.query.channelCode),
    asOf: queryString(req.query.asOf),
    statusId: queryString(req.query.statusId),
    currencyUomId: queryString(req.query.currencyUomId),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    const result = await adapter.listCostRates(params)
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}

/** POST /admin/growth/costs/rates — 新增成本要素费率（代理 OFBiz P2）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const field of RATE_FIELDS) {
    if (body[field] !== undefined && body[field] !== null && body[field] !== "") {
      payload[field] = body[field]
    }
  }
  try {
    const result = await adapter.createCostRate(payload)
    const status = result.replayed ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "growth.cost_rate.create",
      targetType: "carpai_cost_rate",
      targetId: typeof result.rate?.rateId === "string" ? result.rate.rateId : null,
      statusCode: status,
      detail: {
        rateTypeId: payload.rateTypeId ?? null,
        scopeType: payload.scopeType ?? null,
        replayed: result.replayed,
      },
    })
    res.status(status).json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
