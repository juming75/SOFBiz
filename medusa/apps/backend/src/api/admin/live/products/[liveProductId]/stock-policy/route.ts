import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import type {
  LiveStockPolicy,
  LiveStockPolicyUpsertRequest,
} from "../../../../../../modules/ofbiz-adapter/live-types"
import { pathParam, sendLiveAdminError } from "../../../../../../lib/live-admin"
import { requireLiveResourceInSession, type LiveAdminGuardAdapter } from "../../../../../../lib/live-admin-guard"

interface AdapterLike {
  getLiveProductStockPolicy(liveProductId: string): Promise<LiveStockPolicy>
  upsertLiveProductStockPolicy(
    liveProductId: string,
    payload: LiveStockPolicyUpsertRequest
  ): Promise<LiveStockPolicy>
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function normalizeActiveFlag(value: unknown): "Y" | "N" | "INVALID" | undefined {
  if (value === undefined || value === null || value === "") return undefined
  if (typeof value === "boolean") return value ? "Y" : "N"
  const normalized = String(value).trim().toUpperCase()
  if (normalized === "Y" || normalized === "TRUE" || normalized === "1") return "Y"
  if (normalized === "N" || normalized === "FALSE" || normalized === "0") return "N"
  return "INVALID"
}

/** D4 查询直播商品 ATP 软配额策略；未配置时 OFBiz 返回 INDEPENDENT 默认视图。 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveProductId = pathParam(req, "liveProductId")
  if (!liveProductId) {
    res.status(400).json({ code: 40001, message: "缺少 liveProductId" })
    return
  }

  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "product", liveProductId))) return
    const policy = await adapter.getLiveProductStockPolicy(liveProductId)
    res.json({ policy })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}

/** D4 upsert 直播商品 ATP 软配额策略；强一致扣减仍由 OFBiz 订单事务负责。 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const liveProductId = pathParam(req, "liveProductId")
  if (!liveProductId) {
    res.status(400).json({ code: 40001, message: "缺少 liveProductId" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const stockSourceTypeId = (optionalString(body, "stockSourceTypeId") ??
    optionalString(body, "stock_source_type_id") ??
    "INDEPENDENT").toUpperCase()
  if (stockSourceTypeId !== "INDEPENDENT" && stockSourceTypeId !== "FACILITY_ATP") {
    res.status(422).json({ code: 42258, message: "stockSourceTypeId 必须是 INDEPENDENT/FACILITY_ATP" })
    return
  }

  const facilityId = optionalString(body, "facilityId") ?? optionalString(body, "facility_id")
  if (stockSourceTypeId === "FACILITY_ATP" && !facilityId) {
    res.status(422).json({ code: 42258, message: "FACILITY_ATP 策略必须提供 facilityId" })
    return
  }

  let safetyStock: number | undefined
  const safetyRaw = body.safetyStock ?? body.safety_stock
  if (safetyRaw !== undefined && safetyRaw !== null && safetyRaw !== "") {
    safetyStock = Number(safetyRaw)
    if (!Number.isInteger(safetyStock) || safetyStock < 0) {
      res.status(422).json({ code: 42258, message: "safetyStock 必须是非负整数" })
      return
    }
  }

  const activeFlag = normalizeActiveFlag(body.activeFlag ?? body.active_flag)
  if (activeFlag === "INVALID") {
    res.status(422).json({ code: 42258, message: "activeFlag 必须是 Y/N 或 boolean" })
    return
  }

  const payload: LiveStockPolicyUpsertRequest = {
    stockSourceTypeId,
    ...(facilityId ? { facilityId } : { facilityId: null }),
    ...(safetyStock !== undefined ? { safetyStock } : {}),
    ...(activeFlag ? { activeFlag } : {}),
    ...(optionalString(body, "note") ? { note: optionalString(body, "note") } : {}),
  }

  try {
    const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
    if (!(await requireLiveResourceInSession(req, res, adapter as unknown as LiveAdminGuardAdapter, "product", liveProductId))) return
    const policy = await adapter.upsertLiveProductStockPolicy(liveProductId, payload)
    res.json({ policy })
  } catch (error) {
    sendLiveAdminError(res, error)
  }
}
