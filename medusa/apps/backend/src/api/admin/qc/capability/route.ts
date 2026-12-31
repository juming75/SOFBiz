import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

/**
 * QC 过程能力 Cb/Cbk 代理：GET /admin/qc/capability?usl=&lsl=&inspectionType=&facilityId=&itemName=&dateFrom=&dateTo=&subgroupSize=
 * → OFBiz /carpai/qc/v1/analysis/capability（Cp/Cpk/Cpu/Cpl 与 Pp/Ppk/Ppu/Ppl；σ 组内/组总/选用）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = (req.query ?? {}) as Record<string, unknown>
  const usl = queryScalar(query.usl)
  const lsl = queryScalar(query.lsl)
  if (!usl && !lsl) {
    res.status(422).json({ code: 42263, message: "usl/lsl 至少填一个" })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).getQcCapability({
      usl,
      lsl,
      inspectionType: queryScalar(query.inspectionType),
      facilityId: queryScalar(query.facilityId) ?? queryScalar(query.facilityId),
      itemName: queryScalar(query.itemName),
      dateFrom: queryScalar(query.dateFrom),
      dateTo: queryScalar(query.dateTo),
      subgroupSize: queryScalar(query.subgroupSize),
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}
