import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { queryInt, queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../../lib/growth/http"
import { isValidScopeId } from "../../../../../lib/growth/attribution"
import { loadSellerHealthInput } from "../../../../../lib/seller/load-health-input"
import {
  buildHealthReport,
  computeSellerHealth,
  parseHealthAsOf,
  renderHealthReportMarkdown,
} from "../../../../../lib/seller/health"
import { enforceGrowthScope } from "../../../../../lib/seller/scope-guard"

/**
 * GET /admin/growth/health/report?format=json|markdown&days=7&scope_id=default&as_of=...&download=1
 * 周度诊断报告导出：JSON/Markdown，支持 as_of 重放与确定性 report_hash；导出不含敏感明文。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const days = queryInt(req.query.days, 7, 1, 90)
  const scopeId = queryString(req.query.scope_id) ?? "default"
  if (!isValidScopeId(scopeId)) {
    sendGrowthError(res, 400, 40003, "scope_id 需为 1-64 位字母/数字/下划线/连字符")
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }
  const format = (queryString(req.query.format) ?? "json").toLowerCase()
  if (format !== "json" && format !== "markdown") {
    sendGrowthError(res, 400, 40003, "format 仅支持 json 或 markdown")
    return
  }
  const asOf = parseHealthAsOf(req.query.as_of)
  if (asOf === undefined) {
    sendGrowthError(res, 400, 40003, "as_of 需为合法的 ISO 时间")
    return
  }
  const download = queryString(req.query.download) === "1"
  try {
    const now = asOf ?? new Date()
    const input = await loadSellerHealthInput(req.scope, { days, scopeId, now })
    const snapshot = computeSellerHealth(input)
    const report = buildHealthReport(snapshot, { generatedAt: now })
    const filename = `seller-health-${scopeId}-${report.window.to.slice(0, 10)}.${format === "markdown" ? "md" : "json"}`
    if (download) {
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    }
    if (format === "markdown") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8")
      res.status(200).send(renderHealthReportMarkdown(report))
      return
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8")
    res.status(200).send(JSON.stringify(report))
  } catch (error) {
    sendGrowthUnexpected(res, "admin.health.report", error)
  }
}
