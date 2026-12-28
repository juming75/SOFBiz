import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../../lib/erp-admin-audit"
import type {
  ErpFacilityMappingResolveRequest,
  ErpFacilityMappingResolveResult,
} from "../../../../../modules/ofbiz-adapter/types"

interface FacilityMappingsAdapter {
  resolveFacilityMapping(
    payload: ErpFacilityMappingResolveRequest
  ): Promise<ErpFacilityMappingResolveResult>
}

const FACILITY_ROLES = ["RAW", "WIP", "FG", "GW", "AS", "BATCH", "IN_TRANSIT", "OVERSEAS"]

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/**
 * 解析单个角色的生效仓库（D2）：透传 OFBiz
 * POST /carpai/facility-mappings/resolve。OFBiz 按
 * 精确商品 > 前缀 > 品类 > 店铺 > 主体 + priority 评分；显式 facilityId 直通。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const facilityRole = bodyString(body, "facilityRole", "facility_role").toUpperCase()

  if (!facilityRole) {
    res.status(422).json({ code: 42201, message: "facilityRole 不能为空" })
    return
  }
  if (!FACILITY_ROLES.includes(facilityRole)) {
    res
      .status(422)
      .json({ code: 42201, message: `facilityRole 非法，允许值：${FACILITY_ROLES.join("/")}` })
    return
  }

  const payload: ErpFacilityMappingResolveRequest = {
    facilityRole,
    ...(bodyString(body, "productId", "product_id")
      ? { productId: bodyString(body, "productId", "product_id") }
      : {}),
    ...(bodyString(body, "storeCode", "store_code")
      ? { storeCode: bodyString(body, "storeCode", "store_code") }
      : {}),
    ...(bodyString(body, "partyId", "party_id")
      ? { partyId: bodyString(body, "partyId", "party_id") }
      : {}),
    ...(bodyString(body, "categoryId", "category_id")
      ? { categoryId: bodyString(body, "categoryId", "category_id") }
      : {}),
    ...(bodyString(body, "facilityId", "facility_id")
      ? { facilityId: bodyString(body, "facilityId", "facility_id") }
      : {}),
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as FacilityMappingsAdapter
  try {
    const result = await adapter.resolveFacilityMapping(payload)
    await recordErpAdminAudit(req, {
      action: "facility_mapping.resolve",
      targetType: "carpai_facility_mapping",
      targetId: result.mappingId ?? null,
      statusCode: 200,
      detail: {
        facilityRole,
        productId: payload.productId ?? null,
        storeCode: payload.storeCode ?? null,
        facilityId: result.facilityId,
        source: result.source ?? null,
      },
    })
    res.json(result)
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "facility_mapping.resolve",
        targetType: "carpai_facility_mapping",
        targetId: null,
        result: "failure",
        statusCode: status,
        detail: {
          facilityRole,
          productId: payload.productId ?? null,
          storeCode: payload.storeCode ?? null,
          code: error.code,
          error: error.message.slice(0, 500),
        },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "facility_mapping.resolve",
      targetType: "carpai_facility_mapping",
      targetId: null,
      result: "failure",
      statusCode: 502,
      detail: { facilityRole, error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
