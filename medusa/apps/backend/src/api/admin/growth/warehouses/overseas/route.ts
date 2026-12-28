import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString } from "../../../../../lib/live-admin"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import { pickStockingFields, resolveSellerStockingAdapter, sendStockingError } from "../../../../../lib/seller/stocking-proxy"

const WAREHOUSE_FIELDS = [
  "warehouseCode",
  "warehouseName",
  "warehouseType",
  "platformCode",
  "marketCode",
  "countryCode",
  "facilityId",
  "sourceType",
  "sourceRef",
] as const

/** GET /admin/growth/warehouses/overseas — 查询海外仓档案（代理 OFBiz S1）。 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const params: Record<string, string | number | undefined> = {
    platformCode: queryString(req.query.platformCode),
    marketCode: queryString(req.query.marketCode),
    statusId: queryString(req.query.statusId),
    limit: queryInt(req.query.limit, 50, 1, 200),
  }
  try {
    res.json(await adapter.listOverseasWarehouses(params))
  } catch (error) {
    sendStockingError(res, error)
  }
}

/** POST /admin/growth/warehouses/overseas — 登记海外仓（代理 OFBiz S2）。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const adapter = resolveSellerStockingAdapter(req)
  const body = (req.body ?? {}) as Record<string, unknown>
  const payload = pickStockingFields(body, WAREHOUSE_FIELDS)
  try {
    const result = await adapter.createOverseasWarehouse(payload)
    await recordErpAdminAudit(req, {
      action: "growth.overseas_warehouse.create",
      targetType: "carpai_overseas_warehouse",
      targetId: typeof result.warehouse?.warehouseId === "string" ? result.warehouse.warehouseId : null,
      statusCode: 201,
      detail: {
        warehouseCode: payload.warehouseCode ?? null,
        platformCode: payload.platformCode ?? null,
      },
    })
    res.status(201).json(result)
  } catch (error) {
    sendStockingError(res, error)
  }
}
