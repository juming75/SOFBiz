import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 排班分配保存代理：POST /admin/mes/scheduling/assign
 *   → OFBiz /carpai/mes/v1/scheduling/assign（carpaiSchedulingAssignSave，幂等 upsert）。
 * 入参：workstationId（必填）、shiftTemplateId、assignDate、partyId、teamLabel、equipmentId、plannedHours。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const workstationId = bodyScalar(body.workstationId)
  if (!workstationId) {
    res.status(422).json({ code: 42260, message: "workstationId is required" })
    return
  }
  try {
    const data = await resolveOrgAdapter(req).saveSchedulingAssign({
      workstationId,
      shiftTemplateId: bodyScalar(body.shiftTemplateId) ?? undefined,
      assignDate: bodyScalar(body.assignDate) ?? undefined,
      partyId: bodyScalar(body.partyId) ?? undefined,
      teamLabel: bodyScalar(body.teamLabel) ?? undefined,
      equipmentId: bodyScalar(body.equipmentId) ?? undefined,
      plannedHours:
        typeof body.plannedHours === "number" && !Number.isNaN(body.plannedHours)
          ? body.plannedHours
          : undefined,
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}