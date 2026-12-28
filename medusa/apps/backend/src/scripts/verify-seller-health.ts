/**
 * 卖家健康度只读校验脚本（Task 9 / TR-9.2 / TR-9.3）。
 *
 * 运行：npx medusa exec ./src/scripts/verify-seller-health.ts
 * 可选环境变量：HEALTH_VERIFY_DAYS（默认 7）、HEALTH_VERIFY_SCOPE_ID（默认 default）、
 * HEALTH_VERIFY_AS_OF（ISO 时间，默认当前时间，用于固定窗口重放）。
 *
 * 只读：加载真实 Medusa/OFBiz 数据生成健康度报告，不写入任何业务数据。
 * 校验：报告字段齐全、同输入重放 report_hash 一致、Markdown 确定性、无 PII/密钥明文、下钻路径存在。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { loadSellerHealthInput } from "../lib/seller/load-health-input"
import {
  buildHealthReport,
  computeSellerHealth,
  HEALTH_DIMENSIONS,
  renderHealthReportMarkdown,
} from "../lib/seller/health"

const REQUIRED_TOP_LEVEL = [
  "report_version",
  "report_hash",
  "generated_at",
  "health_version",
  "metric_dict_version",
  "window",
  "scope_id",
  "overall",
  "dimensions",
  "risk_signals",
  "activation_checklist",
  "action_plan",
  "blocked",
  "missing_data",
  "metrics",
  "data_sources",
  "disclaimer",
]

function parseIntEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Math.floor(Number(value))
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

export default async function verifySellerHealth({ container }: ExecArgs) {
  const days = parseIntEnv(process.env.HEALTH_VERIFY_DAYS, 7, 1, 90)
  const scopeId = process.env.HEALTH_VERIFY_SCOPE_ID?.trim() || "default"
  const asOfRaw = process.env.HEALTH_VERIFY_AS_OF?.trim()
  const asOf = asOfRaw ? new Date(asOfRaw) : new Date()
  if (Number.isNaN(asOf.getTime())) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `HEALTH_VERIFY_AS_OF 非法：${asOfRaw}`)
  }

  const input = await loadSellerHealthInput(container, { days, scopeId, now: asOf })
  const snapshotA = computeSellerHealth(input)
  const snapshotB = computeSellerHealth(input)
  const reportA = buildHealthReport(snapshotA, { generatedAt: asOf })
  const reportB = buildHealthReport(snapshotB, { generatedAt: asOf })
  const reportLater = buildHealthReport(snapshotB, { generatedAt: new Date(asOf.getTime() + 1000) })
  const markdownA = renderHealthReportMarkdown(reportA)
  const markdownB = renderHealthReportMarkdown(reportB)

  const failures: string[] = []
  for (const key of REQUIRED_TOP_LEVEL) {
    if (!Object.prototype.hasOwnProperty.call(reportA, key)) failures.push(`缺少顶层字段 ${key}`)
  }
  if (reportA.dimensions.length !== HEALTH_DIMENSIONS.length) {
    failures.push(`维度数量应为 ${HEALTH_DIMENSIONS.length}，实际 ${reportA.dimensions.length}`)
  }
  if (!/^[0-9a-f]{64}$/.test(reportA.report_hash)) failures.push("report_hash 非 64 位 sha256")
  if (reportA.report_hash !== reportLater.report_hash) failures.push("同输入重放 report_hash 不一致")
  if (markdownA !== markdownB) failures.push("同输入重放 Markdown 不一致")

  const json = JSON.stringify(reportA)
  const piiPatterns: Array<[string, RegExp]> = [
    ["email", /[\w.+-]+@[\w-]+\.[\w.-]+/],
    ["phone", /1[3-9]\d{9}/],
    ["secret", /(secret|password|api[_-]?key)/i],
  ]
  const piiHits = piiPatterns.filter(([, pattern]) => pattern.test(json) || pattern.test(markdownA)).map(([name]) => name)
  if (piiHits.length > 0) failures.push(`报告包含敏感模式：${piiHits.join(", ")}`)

  const missingDrilldown = reportA.dimensions.filter((item) => !item.drilldown?.api_path).map((item) => item.key)
  if (missingDrilldown.length > 0) failures.push(`维度缺少下钻路径：${missingDrilldown.join(", ")}`)

  const summary = {
    scope_id: reportA.scope_id,
    window: reportA.window,
    report_version: reportA.report_version,
    report_hash: reportA.report_hash,
    overall: reportA.overall,
    dimensions: Object.fromEntries(
      reportA.dimensions.map((item) => [item.key, { status: item.status, score: item.score, weight: item.weight }])
    ),
    risk_codes: reportA.risk_signals.map((item) => `${item.severity}:${item.code}`),
    checklist: Object.fromEntries(reportA.activation_checklist.map((item) => [item.key, item.status])),
    blocked: reportA.blocked.map((item) => `${item.source}:${item.code}`),
    missing_data_count: reportA.missing_data.length,
    metrics_status: Object.fromEntries(reportA.metrics.map((item) => [item.key, item.status])),
    drilldown_paths: reportA.dimensions.map((item) => item.drilldown?.api_path ?? null),
    markdown_bytes: Buffer.byteLength(markdownA, "utf8"),
    replay_hash_match: reportA.report_hash === reportLater.report_hash,
    replay_markdown_match: markdownA === markdownB,
    pii_free: piiHits.length === 0,
    contract_fields_ok: failures.length === 0,
  }
  console.log(JSON.stringify(summary, null, 2))
  if (failures.length > 0) {
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `SELLER_HEALTH_VERIFY FAIL: ${failures.join("; ")}`)
  }
  console.log("SELLER_HEALTH_VERIFY PASS")
}
