import { model } from "@medusajs/framework/utils"

/**
 * 日对账/时间窗口对账报告（M4）。
 * issues 保留完整差异明细，便于管理端下钻与冒烟断言；report_key 保证同窗口重跑幂等。
 */
const ErpReconciliationReport = model.define("erp_reconciliation_report", {
  id: model.id().primaryKey(),
  report_key: model.text().unique(),
  report_date: model.text().index(),
  window_start: model.dateTime(),
  window_end: model.dateTime(),
  scope: model.text().default("daily"),
  status: model.enum(["zero_diff", "has_diff", "incomplete"]).default("incomplete"),
  issue_count: model.number().default(0),
  totals: model.json().nullable(),
  summary: model.json().nullable(),
  issues: model.json().nullable(),
  generated_at: model.dateTime(),
})

export default ErpReconciliationReport
