import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../lib/erp-admin-audit"
import type {
  ErpFacilityMapping,
  ErpFacilityMappingList,
  ErpFacilityMappingListQuery,
  ErpFacilityMappingUpsertRequest,
} from "../../../../modules/ofbiz-adapter/types"

interface FacilityMappingsAdapter {
  listFacilityMappings(query?: ErpFacilityMappingListQuery): Promise<ErpFacilityMappingList>
  upsertFacilityMapping(payload: ErpFacilityMappingUpsertRequest): Promise<ErpFacilityMapping>
}

const FACILITY_ROLES = ["RAW", "WIP", "FG", "GW", "AS", "BATCH", "IN_TRANSIT", "OVERSEAS"]
const FACILITY_STATUSES = ["ACTIVE", "DISABLED"]
const FACILITY_SOURCE_TYPES = ["SEED", "MANUAL", "IMPORT"]

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

function queryScalar(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    return queryScalar(value[0])
  }
  if (typeof value === "string" && value.trim()) return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

/**
 * 主体-店铺-商品-仓库角色映射（D2）管理端代理。
 * GET 透传 OFBiz /carpai/facility-mappings 列表过滤参数；
 * POST 透传 upsert（mappingId 为空=新建，非空=更新），OFBiz 为权威写入方。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query: ErpFacilityMappingListQuery = {}
  for (const [key, value] of Object.entries(req.query ?? {})) {
    const scalar = queryScalar(value)
    if (scalar !== undefined) {
      query[key] = scalar
    }
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as FacilityMappingsAdapter
  try {
    const result = await adapter.listFacilityMappings(query)
    res.json(result)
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

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>

  const mappingId = bodyString(body, "mappingId", "mapping_id")
  const facilityRole = bodyString(body, "facilityRole", "facility_role").toUpperCase()
  const facilityId = bodyString(body, "facilityId", "facility_id")

  if (!facilityRole || !facilityId) {
    res.status(422).json({ code: 42201, message: "facilityRole 与 facilityId 不能为空" })
    return
  }
  if (!FACILITY_ROLES.includes(facilityRole)) {
    res
      .status(422)
      .json({ code: 42201, message: `facilityRole 非法，允许值：${FACILITY_ROLES.join("/")}` })
    return
  }

  const statusId = bodyString(body, "statusId", "status_id").toUpperCase()
  if (statusId && !FACILITY_STATUSES.includes(statusId)) {
    res.status(422).json({ code: 42201, message: "statusId 必须是 ACTIVE/DISABLED" })
    return
  }

  const sourceType = bodyString(body, "sourceType", "source_type").toUpperCase()
  if (sourceType && !FACILITY_SOURCE_TYPES.includes(sourceType)) {
    res.status(422).json({ code: 42201, message: "sourceType 必须是 SEED/MANUAL/IMPORT" })
    return
  }

  let priority: number | undefined
  const priorityRaw = body.priority
  if (priorityRaw !== undefined && priorityRaw !== null && priorityRaw !== "") {
    priority = Number(priorityRaw)
    if (!Number.isInteger(priority) || priority < 0 || priority > 1_000_000) {
      res.status(422).json({ code: 42201, message: "priority 必须是 0..1000000 的整数" })
      return
    }
  }

  const payload: ErpFacilityMappingUpsertRequest = {
    ...(mappingId ? { mappingId } : {}),
    facilityRole,
    facilityId,
    ...(bodyString(body, "partyId", "party_id")
      ? { partyId: bodyString(body, "partyId", "party_id") }
      : {}),
    ...(bodyString(body, "storeId", "store_id")
      ? { storeId: bodyString(body, "storeId", "store_id") }
      : {}),
    ...(bodyString(body, "storeCode", "store_code")
      ? { storeCode: bodyString(body, "storeCode", "store_code") }
      : {}),
    ...(bodyString(body, "productId", "product_id")
      ? { productId: bodyString(body, "productId", "product_id") }
      : {}),
    ...(bodyString(body, "productPrefix", "product_prefix")
      ? { productPrefix: bodyString(body, "productPrefix", "product_prefix").toUpperCase() }
      : {}),
    ...(bodyString(body, "categoryId", "category_id")
      ? { categoryId: bodyString(body, "categoryId", "category_id") }
      : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(statusId ? { statusId } : {}),
    ...(bodyString(body, "validFrom", "valid_from")
      ? { validFrom: bodyString(body, "validFrom", "valid_from") }
      : {}),
    ...(bodyString(body, "validTo", "valid_to")
      ? { validTo: bodyString(body, "validTo", "valid_to") }
      : {}),
    ...(sourceType ? { sourceType } : {}),
    ...(bodyString(body, "note") ? { note: bodyString(body, "note") } : {}),
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as FacilityMappingsAdapter
  try {
    const mapping = await adapter.upsertFacilityMapping(payload)
    await recordErpAdminAudit(req, {
      action: "facility_mapping.upsert",
      targetType: "carpai_facility_mapping",
      targetId: (mapping.mappingId ?? mappingId) || null,
      statusCode: mappingId ? 200 : 201,
      detail: {
        mappingId: (mapping.mappingId ?? mappingId) || null,
        facilityRole,
        facilityId,
        storeCode: payload.storeCode ?? null,
        productId: payload.productId ?? null,
        productPrefix: payload.productPrefix ?? null,
        statusId: mapping.statusId ?? statusId ?? null,
      },
    })
    res.status(mappingId ? 200 : 201).json(mapping)
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "facility_mapping.upsert",
        targetType: "carpai_facility_mapping",
        targetId: mappingId || null,
        result: "failure",
        statusCode: status,
        detail: { facilityRole, facilityId, code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "facility_mapping.upsert",
      targetType: "carpai_facility_mapping",
      targetId: mappingId || null,
      result: "failure",
      statusCode: 502,
      detail: { facilityRole, facilityId, error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
