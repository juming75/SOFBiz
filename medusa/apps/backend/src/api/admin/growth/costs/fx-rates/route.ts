import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { resolveSellerProfitAdapter, sendProfitError } from "../../../../../lib/seller/profit-proxy"

const FX_FIELDS = [
  "fromCurrencyUomId",
  "toCurrencyUomId",
  "conversionRate",
  "effectiveFrom",
  "effectiveTo",
  "sourceType",
  "sourceRef",
  "note",
] as const

/** GET /admin/growth/costs/fx-rates — 查询人工维护汇率（代理 OFBiz P4）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  try {
    const result = await adapter.listFxRates({
      fromCurrencyUomId: queryString(req.query.fromCurrencyUomId),
      toCurrencyUomId: queryString(req.query.toCurrencyUomId),
      asOf: queryString(req.query.asOf),
    })
    res.json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}

/** POST /admin/growth/costs/fx-rates — 新增人工汇率（代理 OFBiz P5）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerProfitAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload: Record<string, unknown> = {}
  for (const field of FX_FIELDS) {
    if (body[field] !== undefined && body[field] !== null && body[field] !== "") {
      payload[field] = body[field]
    }
  }
  try {
    const result = await adapter.createFxRate(payload)
    const status = result.replayed ? 200 : 201
    await recordErpAdminAudit(req, {
      action: "growth.fx_rate.create",
      targetType: "carpai_fx_rate",
      targetId: typeof result.fxRate?.fxRateId === "string" ? result.fxRate.fxRateId : null,
      statusCode: status,
      detail: {
        fromCurrencyUomId: payload.fromCurrencyUomId ?? null,
        toCurrencyUomId: payload.toCurrencyUomId ?? null,
        replayed: result.replayed,
      },
    })
    res.status(status).json(result)
  } catch (error) {
    sendProfitError(res, error)
  }
}
