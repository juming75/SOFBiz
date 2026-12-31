import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../lib/org-admin"

const AQL_VALUES = ["0.25", "0.4", "0.65", "1.0", "1.5", "2.5", "4.0"]
const SEVERITIES = ["NORMAL", "TIGHTENED", "REDUCED"]

/**
 * QC AQL 查表代理：GET /admin/qc/aql-lookup?lotSize=&aql=&severity=
 * → OFBiz /carpai/qc/v1/analysis/aql-lookup（GB/T 2828.1 字码/样本量/Ac/Re，含转移严格度）。
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const lotSizeRaw = queryScalar((req.query as Record<string, unknown>)?.lotSize)
  const aqlRaw = queryScalar((req.query as Record<string, unknown>)?.aql)
  const severityRaw = queryScalar((req.query as Record<string, unknown>)?.severity)
  const lotSize = Number.parseInt(lotSizeRaw ?? "", 10)
  if (!Number.isFinite(lotSize) || lotSize < 1) {
    res.status(422).json({ code: 42263, message: "lotSize 必须为正整数" })
    return
  }
  const aql = (aqlRaw ?? "").trim()
  if (!AQL_VALUES.includes(aql)) {
    res.status(422).json({
      code: 42263,
      message: "aql 必须是 0.25/0.4/0.65/1.0/1.5/2.5/4.0",
    })
    return
  }
  const severity = severityRaw ? severityRaw.toUpperCase() : undefined
  if (severity && !SEVERITIES.includes(severity)) {
    res.status(422).json({
      code: 42263,
      message: "severity 必须是 NORMAL/TIGHTENED/REDUCED",
    })
    return
  }
  try {
    const result = await resolveOrgAdapter(req).lookupQcAql({
      lotSize,
      aql,
      severity,
    })
    res.json(result)
  } catch (error) {
    sendOrgError(res, error)
  }
}