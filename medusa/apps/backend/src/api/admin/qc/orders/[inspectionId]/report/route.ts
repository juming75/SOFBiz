import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { QcDispositionView, QcOrderDetail } from "../../../../../../modules/ofbiz-adapter/types"
import {
  queryScalar,
  resolveOrgAdapter,
  sendOrgError,
} from "../../../../../../lib/org-admin"

/**
 * QC 检验报告导出/打印：GET /admin/qc/orders/{inspectionId}/report
 *   format=html（默认，可直接浏览器打印）| csv（下载表格）
 *   数据来自 OFBiz 检验单详情（含检验记录与关联处置单）。
 */

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function escapeCsv(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`
}

function verdictToneClass(value: unknown): string {
  const verduct = String(value ?? "").toUpperCase()
  if (verduct.includes("PASS")) return "ok"
  if (verduct.includes("FAIL")) return "ng"
  return "na"
}

function buildReportHtml(detail: QcOrderDetail): string {
  const order = detail.order
  const recordCount = detail.records.length
  const passRecordCount = detail.records.filter((record) => verdictToneClass(record.verdict) === "ok").length
  const failRecordCount = detail.records.filter((record) => verdictToneClass(record.verdict) === "ng").length
  const naRecordCount = recordCount - passRecordCount - failRecordCount
  const defectTotal = detail.records.reduce((acc, record) => acc + (Number(record.defectQty ?? 0) || 0), 0)
  const inspectedQty = Number(order.inspectedQty ?? 0)
  const passQty = Number(order.passQty ?? 0)
  const failQty = Number(order.failQty ?? 0)
  const passRate = inspectedQty > 0 ? (passQty / inspectedQty) * 100 : recordCount > 0 ? (passRecordCount / recordCount) * 100 : 0
  const recordRows = detail.records
    .map(
      (record) => `<tr>
        <td>${escapeHtml(record.seqId)}</td>
        <td>${escapeHtml(record.itemName)}</td>
        <td>${escapeHtml(record.standardDesc)}</td>
        <td>${escapeHtml(record.measuredValue)}</td>
        <td><span class="badge ${verdictToneClass(record.verdict)}">${escapeHtml(record.verdict)}</span></td>
        <td>${escapeHtml(record.defectQty)}</td>
        <td>${escapeHtml(record.defectCode)}</td>
        <td>${escapeHtml(record.remark)}</td>
      </tr>`
    )
    .join("")
  const dispositionRows = detail.dispositions
    .map(
      (disp: QcDispositionView) => `<tr>
        <td>${escapeHtml(disp.dispositionNo)}</td>
        <td>${escapeHtml(disp.dispositionType)}</td>
        <td>${escapeHtml(disp.statusId)}</td>
        <td>${escapeHtml(disp.qtyConceded)} / ${escapeHtml(disp.qtyToRework)} / ${escapeHtml(disp.qtyToReturn)} / ${escapeHtml(disp.qtyScrapped)}</td>
        <td>${escapeHtml(disp.reason)}</td>
        <td>${escapeHtml(disp.remarks)}</td>
      </tr>`
    )
    .join("")
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>检验报告 ${escapeHtml(order.inspectionNo)}</title>
<style>
  body { font-family: Arial, "Microsoft YaHei", sans-serif; color: #1f2328; margin: 24px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 20px 0 8px; }
  table { border-collapse: collapse; width: 100%; font-size: 12px; }
  th, td { border: 1px solid #c8ced6; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f4f7; }
  .meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 16px; font-size: 12px; }
  .meta div { border: 1px solid #d8dee5; border-radius: 6px; padding: 8px; }
  .kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin: 14px 0; }
  .kpi { border: 1px solid #d8dee5; border-radius: 6px; padding: 8px 10px; }
  .kpi b { display: block; font-size: 18px; margin-top: 2px; }
  .kpi span { color: #66707c; font-size: 11px; }
  .bar { height: 10px; background: #edf1f5; border-radius: 5px; overflow: hidden; margin-top: 8px; }
  .bar > i { display: block; height: 10px; background: #1f9e63; border-radius: 5px; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 10px; font-size: 11px; font-weight: 600; }
  .badge.ok { background: #e3f6ec; color: #16784a; }
  .badge.ng { background: #fde8ec; color: #b31533; }
  .badge.na { background: #edf1f5; color: #66707c; }
  .muted { color: #66707c; font-size: 11px; }
  .toolbar { margin: 0 0 16px; display: flex; gap: 8px; }
  .toolbar button { border: 1px solid #c8ced6; background: #ffffff; border-radius: 6px; padding: 6px 14px; cursor: pointer; }
  .sign { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; margin-top: 32px; font-size: 12px; }
  .sign div { border-top: 1px solid #1f2328; padding-top: 6px; color: #66707c; }
  @page { size: A4; margin: 12mm; }
  @media print { .toolbar { display: none; } body { margin: 0; } .meta div, .kpi, .badge { print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="toolbar">
  <button onclick="window.print()">打印检验报告</button>
  <button onclick="window.close()">关闭</button>
</div>
<h1>检验报告</h1>
<p class="muted">检验单号 ${escapeHtml(order.inspectionNo)} · 方案版本 ${escapeHtml(order.planId)} / ${escapeHtml(order.planVersion)}</p>
<div class="kpis">
  <div class="kpi"><span>样本量</span><b>${escapeHtml(order.sampleQty ?? "-")}</b></div>
  <div class="kpi"><span>已检数量</span><b>${escapeHtml(order.inspectedQty ?? "-")}</b></div>
  <div class="kpi"><span>合格数量</span><b>${escapeHtml(order.passQty ?? "-")}</b></div>
  <div class="kpi"><span>不合格数量</span><b>${escapeHtml(order.failQty ?? "-")}</b></div>
  <div class="kpi"><span>合格率</span><b>${passRate.toFixed(1)}%</b></div>
</div>
<div class="bar"><i style="width: ${Math.max(0, Math.min(100, passRate)).toFixed(1)}%"></i></div>
<div class="meta">
  <div><b>检验单号</b><br />${escapeHtml(order.inspectionNo)}</div>
  <div><b>检验类型</b><br />${escapeHtml(order.inspectionType)}</div>
  <div><b>状态</b><br />${escapeHtml(order.statusId)}</div>
  <div><b>产品</b><br />${escapeHtml(order.productId)}</div>
  <div><b>方案 / 版本</b><br />${escapeHtml(order.planId)} / ${escapeHtml(order.planVersion)}</div>
  <div><b>工厂</b><br />${escapeHtml(order.facilityId)}</div>
  <div><b>样本 / 已检 / 合格 / 不合格</b><br />${escapeHtml(order.sampleQty)} / ${escapeHtml(order.inspectedQty)} / ${escapeHtml(order.passQty)} / ${escapeHtml(order.failQty)}</div>
  <div><b>开工 / 结束</b><br />${escapeHtml(order.actualStartTs)} / ${escapeHtml(order.actualEndTs)}</div>
</div>
<h2>检验记录（${recordCount}）</h2>
<p class="muted">记录判定：合格 ${passRecordCount} / 不合格 ${failRecordCount} / 不适用 ${naRecordCount}；累计缺陷数 ${defectTotal}；订单不合格数 ${failQty}</p>
<table>
<thead><tr><th>序号</th><th>检验项</th><th>标准</th><th>实测值</th><th>判定</th><th>不合格数</th><th>缺陷代码</th><th>备注</th></tr></thead>
<tbody>${recordRows || '<tr><td colspan="8" class="muted">暂无检验记录</td></tr>'}</tbody>
</table>
<h2>关联处置单（${detail.dispositions.length}）</h2>
<table>
<thead><tr><th>处置单号</th><th>类型</th><th>状态</th><th>让步 / 返工 / 退货 / 报废</th><th>原因</th><th>备注</th></tr></thead>
<tbody>${dispositionRows || '<tr><td colspan="6" class="muted">暂无处置单</td></tr>'}</tbody>
</table>
<div class="sign">
  <div>检验员签字：</div>
  <div>质量负责人签字：</div>
  <div>日期：</div>
</div>
<p class="muted">由 SOFBiz OFBiz 车间质量管理生成；检验单 ID ${escapeHtml(order.inspectionId)}</p>
</body>
</html>`
}

function buildReportCsv(detail: QcOrderDetail): string {
  const order = detail.order
  const lines: string[] = []
  lines.push(["检验单号", "检验类型", "状态", "产品", "方案", "版本", "工厂", "样本量", "已检", "合格", "不合格"].map(escapeCsv).join(","))
  lines.push(
    [
      order.inspectionNo,
      order.inspectionType,
      order.statusId,
      order.productId,
      order.planId,
      order.planVersion,
      order.facilityId,
      order.sampleQty,
      order.inspectedQty,
      order.passQty,
      order.failQty,
    ]
      .map(escapeCsv)
      .join(",")
  )
  lines.push("")
  lines.push(["序号", "检验项", "标准", "实测值", "判定", "不合格数", "缺陷代码", "备注"].map(escapeCsv).join(","))
  for (const record of detail.records) {
    lines.push(
      [
        record.seqId,
        record.itemName,
        record.standardDesc,
        record.measuredValue,
        record.verdict,
        record.defectQty,
        record.defectCode,
        record.remark,
      ]
        .map(escapeCsv)
        .join(",")
    )
  }
  lines.push("")
  lines.push(["处置单号", "类型", "状态", "让步数", "返工数", "退货数", "报废数", "原因", "备注"].map(escapeCsv).join(","))
  for (const disp of detail.dispositions) {
    lines.push(
      [
        disp.dispositionNo,
        disp.dispositionType,
        disp.statusId,
        disp.qtyConceded,
        disp.qtyToRework,
        disp.qtyToReturn,
        disp.qtyScrapped,
        disp.reason,
        disp.remarks,
      ]
        .map(escapeCsv)
        .join(",")
    )
  }
  return "\ufeff" + lines.join("\r\n")
}

function buildReportJson(detail: QcOrderDetail) {
  const order = detail.order
  const passRecordCount = detail.records.filter((record) => verdictToneClass(record.verdict) === "ok").length
  const failRecordCount = detail.records.filter((record) => verdictToneClass(record.verdict) === "ng").length
  const naRecordCount = detail.records.length - passRecordCount - failRecordCount
  const defectTotal = detail.records.reduce((acc, record) => acc + (Number(record.defectQty ?? 0) || 0), 0)
  const inspectedQty = Number(order.inspectedQty ?? 0)
  const passQty = Number(order.passQty ?? 0)
  const passRate = inspectedQty > 0 ? (passQty / inspectedQty) * 100 : detail.records.length > 0 ? (passRecordCount / detail.records.length) * 100 : 0
  return {
    reportType: "QC_INSPECTION_REPORT",
    order,
    summary: {
      recordCount: detail.records.length,
      passRecordCount,
      failRecordCount,
      naRecordCount,
      defectTotal,
      passRate: Number(passRate.toFixed(2)),
    },
    records: detail.records,
    dispositions: detail.dispositions,
  }
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const inspectionId = queryScalar(req.params?.inspectionId)
  if (!inspectionId) {
    res.status(422).json({ code: 42263, message: "inspectionId 必填" })
    return
  }
  const format = (queryScalar(req.query?.format) ?? "html").toLowerCase()
  if (format !== "html" && format !== "csv" && format !== "json") {
    res.status(422).json({ code: 42263, message: "format 仅支持 html、csv 或 json" })
    return
  }
  const download = queryScalar(req.query?.download) === "1"
  try {
    const detail = await resolveOrgAdapter(req).getQcOrder(inspectionId)
    const filename = `qc-report-${detail.order.inspectionNo || inspectionId}.${format}`
    if (download) {
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    }
    if (format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8")
      res.status(200).send(buildReportCsv(detail))
      return
    }
    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8")
      res.status(200).send(JSON.stringify(buildReportJson(detail)))
      return
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8")
    res.status(200).send(buildReportHtml(detail))
  } catch (error) {
    sendOrgError(res, error)
  }
}
