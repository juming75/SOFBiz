import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 工位维护代理：POST /admin/mes/scheduling/workstation
 *   → OFBiz /carpai/mes/v1/scheduling/workstation（carpaiSchedulingWorkstationSave，幂等 upsert）。
 * 入参：workstationCode（必填）、workstationName、facilityId、resourceType、
 *       laborCountStd、machineCapacityHours、statusId、remarks。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const workstationCode = bodyScalar(body.workstationCode)
  if (!workstationCode) {
    res.status(422).json({ code: 42260, message: "workstationCode is required" })
    return
  }
  try {
    const data = await resolveOrgAdapter(req).saveSchedulingWorkstation({
      workstationCode,
      workstationName: bodyScalar(body.workstationName) ?? undefined,
      facilityId: bodyScalar(body.facilityId) ?? undefined,
      resourceType: bodyScalar(body.resourceType) ?? undefined,
      laborCountStd:
        typeof body.laborCountStd === "number" && !Number.isNaN(body.laborCountStd)
          ? body.laborCountStd
          : undefined,
      machineCapacityHours:
        typeof body.machineCapacityHours === "number" && !Number.isNaN(body.machineCapacityHours)
          ? body.machineCapacityHours
          : undefined,
      statusId: bodyScalar(body.statusId) ?? undefined,
      remarks: bodyScalar(body.remarks) ?? undefined,
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}