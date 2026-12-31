import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bodyScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../lib/org-admin"

/**
 * 班次模板维护代理：POST /admin/mes/scheduling/shift
 *   → OFBiz /carpai/mes/v1/scheduling/shift（carpaiSchedulingShiftSave，幂等 upsert）。
 * 入参：shiftCode（必填）、shiftName、startHhmm、endHhmm、hoursPerShift、statusId、remarks。
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body ?? {}) as Record<string, unknown>
  const shiftCode = bodyScalar(body.shiftCode)
  if (!shiftCode) {
    res.status(422).json({ code: 42260, message: "shiftCode is required" })
    return
  }
  try {
    const data = await resolveOrgAdapter(req).saveSchedulingShift({
      shiftCode,
      shiftName: bodyScalar(body.shiftName) ?? undefined,
      startHhmm: bodyScalar(body.startHhmm) ?? undefined,
      endHhmm: bodyScalar(body.endHhmm) ?? undefined,
      hoursPerShift:
        typeof body.hoursPerShift === "number" && !Number.isNaN(body.hoursPerShift)
          ? body.hoursPerShift
          : undefined,
      statusId: bodyScalar(body.statusId) ?? undefined,
      remarks: bodyScalar(body.remarks) ?? undefined,
    })
    res.json({ data })
  } catch (e) {
    sendOrgError(res, e)
  }
}