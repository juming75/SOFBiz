import { useCallback, useEffect, useState } from "react"
import { ArrowPath, CloudArrowUp, ExclamationCircle, MagnifyingGlass } from "@medusajs/icons"
import { Badge, Button, Text, toast } from "@medusajs/ui"
import {
  ErpReconciliationReport,
  ISSUE_TYPE_LABEL,
  ListResponse,
  RECON_STATUS_LABEL,
  ReconciliationIssue,
  ReconciliationRunResult,
  ReconciliationSummary,
  ReconciliationTotals,
  erpFetch,
  formatDiffValue,
  formatTime,
  inputClass,
  issueSuggestedAction,
  triggerReconciliation,
} from "./shared"

const STATUS_OPTIONS = ["zero_diff", "has_diff", "incomplete"]

interface DetailModel {
  reportKey: string
  status: string
  issueCount: number
  summary?: ReconciliationSummary | null
  totals?: ReconciliationTotals | null
  issues: ReconciliationIssue[]
  generatedAt?: string | null
  windowStart?: string | null
  windowEnd?: string | null
  persisted: boolean
}

function modelFromReport(report: ErpReconciliationReport): DetailModel {
  return {
    reportKey: report.report_key,
    status: report.status,
    issueCount: report.issue_count ?? report.issues?.length ?? 0,
    summary: report.summary ?? null,
    totals: report.totals ?? null,
    issues: Array.isArray(report.issues) ? report.issues : [],
    generatedAt: report.generated_at,
    windowStart: report.window_start,
    windowEnd: report.window_end,
    persisted: true,
  }
}

function modelFromRun(result: ReconciliationRunResult): DetailModel {
  const fallbackKey = result.window?.reportKey ?? result.report?.report_key ?? "latest-run"
  return {
    reportKey: result.report?.report_key ?? fallbackKey,
    status: result.status,
    issueCount: result.issueCount ?? result.issues?.length ?? 0,
    summary: result.summary ?? result.report?.summary ?? null,
    totals: result.totals ?? result.report?.totals ?? null,
    issues: Array.isArray(result.issues)
      ? result.issues
      : Array.isArray(result.report?.issues)
        ? (result.report?.issues as ReconciliationIssue[])
        : [],
    generatedAt: result.report?.generated_at ?? new Date().toISOString(),
    windowStart: result.window?.windowStart ?? result.report?.window_start,
    windowEnd: result.window?.windowEnd ?? result.report?.window_end,
    persisted: Boolean(result.report),
  }
}

function ReconStatusBadge({ status }: { status: string }) {
  if (status === "zero_diff") return <Badge size="2xsmall" color="green">{RECON_STATUS_LABEL.zero_diff}</Badge>
  if (status === "has_diff") return <Badge size="2xsmall" color="red">{RECON_STATUS_LABEL.has_diff}</Badge>
  return <Badge size="2xsmall" color="orange">{RECON_STATUS_LABEL.incomplete}</Badge>
}

function SeverityBadge({ severity }: { severity: string }) {
  if (severity === "warning") return <Badge size="2xsmall" color="orange">warning</Badge>
  return <Badge size="2xsmall" color="red">error</Badge>
}

function MetricCard({ label, value, tone }: { label: string; value: string | number; tone?: "danger" | "good" }) {
  const valueClass =
    tone === "danger" ? "text-ui-fg-error" : tone === "good" ? "text-ui-fg-success" : "text-ui-fg-base"
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <div className="text-xs text-ui-fg-subtle">{label}</div>
      <div className={`mt-1 text-lg font-medium ${valueClass}`}>{value}</div>
    </div>
  )
}

function IssueIdentifiers({ issue }: { issue: ReconciliationIssue }) {
  const medusaSide = [
    issue.medusaOrderId ? `订单 ${issue.medusaOrderId}` : null,
    issue.channelOrderId ? `渠道 ${issue.channelOrderId}` : null,
    issue.afterSaleId ? `售后 ${issue.afterSaleId}` : null,
  ].filter(Boolean)
  const ofbizSide = [
    issue.ofbizOrderId ? `销售单 ${issue.ofbizOrderId}` : null,
    issue.ofbizAfterSaleId ? `售后单 ${issue.ofbizAfterSaleId}` : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-y-1 text-xs">
      <div className="flex flex-col">
        <span className="text-ui-fg-subtle">Medusa / 渠道</span>
        {medusaSide.length > 0 ? (
          medusaSide.map((line, i) => (
            <span key={i} className="break-all font-mono text-[11px] text-ui-fg-base">{line}</span>
          ))
        ) : (
          <span className="text-ui-fg-subtle">-</span>
        )}
      </div>
      <div className="flex flex-col">
        <span className="text-ui-fg-subtle">OFBiz</span>
        {ofbizSide.length > 0 ? (
          ofbizSide.map((line, i) => (
            <span key={i} className="break-all font-mono text-[11px] text-ui-fg-base">{line}</span>
          ))
        ) : (
          <span className="text-ui-fg-subtle">-</span>
        )}
      </div>
    </div>
  )
}

export default function ReconciliationSection() {
  const [reports, setReports] = useState<ErpReconciliationReport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [dateDraft, setDateDraft] = useState("")
  const [keyDraft, setKeyDraft] = useState("")
  const [statusDraft, setStatusDraft] = useState("")
  const [applied, setApplied] = useState({ date: "", reportKey: "", status: "" })

  const [runDate, setRunDate] = useState("")
  const [windowStart, setWindowStart] = useState("")
  const [windowEnd, setWindowEnd] = useState("")
  const [persist, setPersist] = useState(true)
  const [triggering, setTriggering] = useState(false)

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailModel | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ limit: "100" })
    if (applied.date) params.set("date", applied.date)
    if (applied.status) params.set("status", applied.status)
    if (applied.reportKey) params.set("report_key", applied.reportKey)
    try {
      const data = await erpFetch<ListResponse<ErpReconciliationReport>>(
        `/admin/erp/reconciliation?${params.toString()}`
      )
      setReports(Array.isArray(data.items) ? data.items : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载对账报告失败")
    } finally {
      setLoading(false)
    }
  }, [applied])

  useEffect(() => {
    void load()
  }, [load])

  function applyFilters() {
    setApplied({ date: dateDraft.trim(), reportKey: keyDraft.trim(), status: statusDraft })
  }

  function resetFilters() {
    setDateDraft("")
    setKeyDraft("")
    setStatusDraft("")
    setApplied({ date: "", reportKey: "", status: "" })
  }

  function openReport(report: ErpReconciliationReport) {
    setSelectedKey(report.report_key)
    setDetail(modelFromReport(report))
  }

  async function handleTrigger() {
    const date = runDate.trim()
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      toast.error("日期格式应为 YYYY-MM-DD")
      return
    }
    let startIso: string | undefined
    let endIso: string | undefined
    if (windowStart || windowEnd) {
      if (!windowStart || !windowEnd) {
        toast.error("自定义时间窗口需要同时填写开始与结束时间")
        return
      }
      const start = new Date(windowStart)
      const end = new Date(windowEnd)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        toast.error("时间窗口格式无效")
        return
      }
      if (start.getTime() >= end.getTime()) {
        toast.error("窗口开始时间必须早于结束时间")
        return
      }
      startIso = start.toISOString()
      endIso = end.toISOString()
    }

    setTriggering(true)
    try {
      const { httpStatus, result } = await triggerReconciliation({
        date: date || undefined,
        window_start: startIso,
        window_end: endIso,
        windowStart: startIso,
        windowEnd: endIso,
        persist,
      })
      const model = modelFromRun(result)
      setDetail(model)
      setSelectedKey(model.reportKey)
      if (httpStatus === 409 || result.issueCount > 0) {
        toast.warning(`对账完成：发现 ${result.issueCount} 条差异，已在下方展示`, {
          description: result.report
            ? "报告已持久化，可在列表中重新打开"
            : persist
              ? "报告未返回，结果仅展示在当前页面"
              : "本次未持久化，结果仅展示在当前页面",
        })
      } else {
        toast.success("对账完成：未发现差异")
      }
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "触发对账失败")
    } finally {
      setTriggering(false)
    }
  }

  const filtering = applied.date !== "" || applied.reportKey !== "" || applied.status !== ""
  const summary = detail?.summary ?? null
  const totals = detail?.totals ?? null

  return (
    <div className="flex flex-col divide-y divide-ui-border-base">
      {/* 触发对账 */}
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex w-44 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            对账日期（YYYY-MM-DD）
            <input
              type="date"
              className={inputClass}
              value={runDate}
              onChange={(e) => setRunDate(e.target.value)}
            />
          </label>
          <label className="flex w-52 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            窗口开始（优先于日期之外的自定义窗口）
            <input
              type="datetime-local"
              className={inputClass}
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
          </label>
          <label className="flex w-52 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            窗口结束
            <input
              type="datetime-local"
              className={inputClass}
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
            />
          </label>
          <label className="flex h-8 items-center gap-x-2 text-sm text-ui-fg-base">
            <input
              type="checkbox"
              className="h-4 w-4 accent-ui-bg-interactive"
              checked={persist}
              onChange={(e) => setPersist(e.target.checked)}
            />
            持久化报告
          </label>
          <Button size="small" onClick={() => void handleTrigger()} isLoading={triggering}>
            {!triggering && <CloudArrowUp />}
            触发对账
          </Button>
        </div>
        <Text size="small" className="text-ui-fg-subtle">
          手动触发，不会自动循环执行。填写日期按自然日（UTC 00:00 起 24 小时）对账；填写完整时间窗口按窗口对账；两者都留空时后端默认对账最近 24 小时。存在差异时接口返回 409，报告仍会正常展示。
        </Text>
      </div>

      {/* 报告列表筛选 */}
      <div className="flex flex-wrap items-end gap-2 px-6 py-4">
        <label className="flex w-40 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          报告日期
          <input
            type="date"
            className={inputClass}
            value={dateDraft}
            onChange={(e) => setDateDraft(e.target.value)}
          />
        </label>
        <label className="flex w-56 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          report_key
          <input
            className={inputClass}
            placeholder="如 daily:2026-12-26 / window:…"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyFilters()
            }}
          />
        </label>
        <label className="flex w-40 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          报告状态
          <select className={inputClass} value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
            <option value="">全部状态</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{RECON_STATUS_LABEL[s] ?? s}</option>
            ))}
          </select>
        </label>
        <Button size="small" onClick={applyFilters} disabled={loading}>
          <MagnifyingGlass />
          查询
        </Button>
        <Button size="small" variant="secondary" onClick={resetFilters} disabled={loading || !filtering}>
          重置
        </Button>
        <Button size="small" variant="secondary" onClick={() => void load()} disabled={loading}>
          <ArrowPath className={loading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      {/* 报告列表 */}
      {error ? (
        <div className="flex flex-col items-start gap-2 px-6 py-6">
          <Text className="text-ui-fg-error">{error}</Text>
          <Button size="small" variant="secondary" onClick={() => void load()}>
            重新加载
          </Button>
        </div>
      ) : loading ? (
        <Text className="px-6 py-8 text-ui-fg-subtle">加载对账报告…</Text>
      ) : reports.length === 0 ? (
        <Text className="px-6 py-8 text-ui-fg-subtle">
          {filtering ? "没有符合筛选条件的对账报告。" : "暂无对账报告。点击上方「触发对账」生成第一份日 / 窗口对账报告。"}
        </Text>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
              <tr>
                <th className="px-4 py-2 text-left font-medium">report_key</th>
                <th className="px-4 py-2 text-left font-medium">对账窗口</th>
                <th className="px-4 py-2 text-left font-medium">范围</th>
                <th className="px-4 py-2 text-left font-medium">状态</th>
                <th className="px-4 py-2 text-right font-medium">差异数</th>
                <th className="px-4 py-2 text-left font-medium">生成时间</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {reports.map((report) => {
                const active = selectedKey === report.report_key
                return (
                  <tr
                    key={report.id}
                    className={`align-top hover:bg-ui-bg-subtle ${active ? "bg-ui-bg-highlight" : ""}`}
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="break-all text-left font-mono text-xs text-ui-fg-interactive hover:underline"
                        onClick={() => openReport(report)}
                      >
                        {report.report_key}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs text-ui-fg-subtle">
                      {formatTime(report.window_start)}
                      <span className="mx-1">~</span>
                      {formatTime(report.window_end)}
                    </td>
                    <td className="px-4 py-3 text-xs text-ui-fg-subtle">{report.scope ?? "-"}</td>
                    <td className="px-4 py-3"><ReconStatusBadge status={report.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <span className={(report.issue_count ?? 0) > 0 ? "font-medium text-ui-fg-error" : "text-ui-fg-subtle"}>
                        {report.issue_count ?? 0}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-ui-fg-subtle">{formatTime(report.generated_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="small" variant="transparent" onClick={() => openReport(report)}>
                        查看报告
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 报告详情 */}
      {detail && (
        <div className="flex flex-col gap-y-4 bg-ui-bg-subtle/40 px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-y-1">
              <div className="flex items-center gap-x-2">
                <ExclamationCircle className={detail.issueCount > 0 ? "text-ui-fg-error" : "text-ui-fg-success"} />
                <Text size="small" weight="plus" className="break-all font-mono text-ui-fg-base">
                  {detail.reportKey}
                </Text>
                <ReconStatusBadge status={detail.status} />
                {!detail.persisted && <Badge size="2xsmall" color="grey">本次未持久化</Badge>}
              </div>
              <Text size="small" className="text-ui-fg-subtle">
                窗口：{formatTime(detail.windowStart)} ~ {formatTime(detail.windowEnd)} · 生成于 {formatTime(detail.generatedAt)}
              </Text>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard label="订单总数" value={summary?.ordersTotal ?? "-"} />
            <MetricCard label="订单完全匹配" value={summary?.ordersMatched ?? "-"} tone="good" />
            <MetricCard label="金额不一致" value={summary?.orderAmountMismatches ?? 0} tone={summary?.orderAmountMismatches ? "danger" : undefined} />
            <MetricCard label="订单行不一致" value={summary?.lineMismatches ?? 0} tone={summary?.lineMismatches ? "danger" : undefined} />
            <MetricCard label="售后单总数" value={summary?.afterSalesTotal ?? "-"} />
            <MetricCard label="售后完全匹配" value={summary?.afterSalesMatched ?? "-"} tone="good" />
            <MetricCard label="退款金额不一致" value={summary?.refundAmountMismatches ?? 0} tone={summary?.refundAmountMismatches ? "danger" : undefined} />
            <MetricCard label="差异总数" value={detail.issueCount} tone={detail.issueCount > 0 ? "danger" : "good"} />
          </div>

          {totals && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-md border border-ui-border-base bg-ui-bg-base px-4 py-3 text-xs text-ui-fg-subtle">
              <span>本地订单：{totals.localOrderCount ?? "-"}</span>
              <span>OFBiz 远程订单：{totals.remoteOrderCount ?? "-"}</span>
              <span>本地售后：{totals.localAfterSaleCount ?? "-"}</span>
              <span>OFBiz 远程售后：{totals.remoteAfterSaleCount ?? "-"}</span>
              <span>窗口内订单 ID：{Array.isArray(totals.orderIds) ? totals.orderIds.length : 0}</span>
            </div>
          )}

          <div className="flex flex-col gap-y-2">
            <Text size="small" weight="plus" className="text-ui-fg-base">
              差异明细（{detail.issues.length}）
            </Text>
            {detail.issues.length === 0 ? (
              <div className="rounded-md border border-ui-border-base bg-ui-bg-base px-4 py-6 text-center text-sm text-ui-fg-subtle">
                该窗口内 Medusa 与 OFBiz 的订单、订单行、售后单金额与状态全部匹配，无差异。
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-ui-border-base bg-ui-bg-base">
                <table className="w-full text-sm">
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">类型 / 字段</th>
                      <th className="px-3 py-2 text-left font-medium">级别</th>
                      <th className="px-3 py-2 text-left font-medium">单据标识</th>
                      <th className="px-3 py-2 text-left font-medium">预期</th>
                      <th className="px-3 py-2 text-left font-medium">实际</th>
                      <th className="px-3 py-2 text-left font-medium">说明</th>
                      <th className="px-3 py-2 text-left font-medium">建议动作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {detail.issues.map((issue, idx) => (
                      <tr key={`${issue.type}-${idx}`} className="align-top">
                        <td className="px-3 py-2">
                          <div className="flex flex-col gap-y-1">
                            <span className="text-xs font-medium text-ui-fg-base">
                              {ISSUE_TYPE_LABEL[issue.type] ?? issue.type}
                            </span>
                            {issue.field && (
                              <span className="break-all font-mono text-[11px] text-ui-fg-subtle">{issue.field}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2"><SeverityBadge severity={issue.severity} /></td>
                        <td className="px-3 py-2"><IssueIdentifiers issue={issue} /></td>
                        <td className="max-w-[140px] px-3 py-2">
                          <span className="block break-all font-mono text-[11px] text-ui-fg-base">
                            {formatDiffValue(issue.expected)}
                          </span>
                        </td>
                        <td className="max-w-[140px] px-3 py-2">
                          <span className="block break-all font-mono text-[11px] text-ui-fg-base">
                            {formatDiffValue(issue.actual)}
                          </span>
                        </td>
                        <td className="max-w-[220px] px-3 py-2 text-xs text-ui-fg-base">{issue.message}</td>
                        <td className="max-w-[240px] px-3 py-2 text-xs text-ui-fg-subtle">
                          {issueSuggestedAction(issue.type)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
