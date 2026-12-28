import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { OFBIZ_ADAPTER_MODULE } from "../../../../../../modules/ofbiz-adapter"
import { OfbizApiError } from "../../../../../../modules/ofbiz-adapter/client"
import { recordErpAdminAudit } from "../../../../../../lib/erp-admin-audit"
import { pathParam } from "../../../../../../lib/live-admin"
import type {
  ErpFacilityMapping,
  ErpFacilityMappingStatusRequest,
} from "../../../../../../modules/ofbiz-adapter/types"

interface FacilityMappingsAdapter {
  setFacilityMappingStatus(
    mappingId: string,
    payload: ErpFacilityMappingStatusRequest
  ): Promise<ErpFacilityMapping>
}

function bodyString(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

/** 启用/停用仓库映射（D2）：透传 OFBiz POST /carpai/facility-mappings/{mappingId}/status。 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const mappingId = pathParam(req, "mappingId")
  const body = (req.body ?? {}) as Record<string, unknown>
  const statusId = bodyString(body, "statusId", "status_id").toUpperCase()

  if (!mappingId) {
    res.status(422).json({ code: 42201, message: "缺少 mappingId 路径参数" })
    return
  }
  if (!statusId) {
    res.status(422).json({ code: 42201, message: "statusId 不能为空（ACTIVE/DISABLED）" })
    return
  }
  if (statusId !== "ACTIVE" && statusId !== "DISABLED") {
    res.status(422).json({ code: 42201, message: "statusId 必须是 ACTIVE/DISABLED" })
    return
  }

  const adapter = req.scope.resolve(OFBIZ_ADAPTER_MODULE) as unknown as FacilityMappingsAdapter
  try {
    const mapping = await adapter.setFacilityMappingStatus(mappingId, { statusId })
    await recordErpAdminAudit(req, {
      action: "facility_mapping.status",
      targetType: "carpai_facility_mapping",
      targetId: mappingId,
      statusCode: 200,
      detail: { mappingId, statusId: mapping.statusId ?? statusId },
    })
    res.json(mapping)
  } catch (error) {
    if (error instanceof OfbizApiError) {
      const status = error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502
      await recordErpAdminAudit(req, {
        action: "facility_mapping.status",
        targetType: "carpai_facility_mapping",
        targetId: mappingId,
        result: "failure",
        statusCode: status,
        detail: { mappingId, statusId, code: error.code, error: error.message.slice(0, 500) },
      })
      res.status(status).json({ code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    await recordErpAdminAudit(req, {
      action: "facility_mapping.status",
      targetType: "carpai_facility_mapping",
      targetId: mappingId,
      result: "failure",
      statusCode: 502,
      detail: { mappingId, statusId, error: message.slice(0, 500) },
    })
    res.status(502).json({ code: 50202, message })
  }
}
