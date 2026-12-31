/**
 * MES 车间看板 - 管理台页（Medusa Admin 文件路由 /app/mes）。
 * tabs：工单进度（MES 同步档案聚合）/ 检验看板（QC）/ 不良 Pareto（QC 缺陷 Top）/
 *       台账下钻（分页）/ SPC 控制图（X-bar/R + 判异规则）。
 * 数据真实来自 /admin/mes/dashboard、/admin/mes/reports、/admin/mes/spc 与 /admin/qc/dashboard 代理路由，
 * OFBiz /carpai/mes/v1/{dashboard,reports,spc} 与 /carpai/qc/v1/dashboard 为权威数据源。
 * 电子看板实时化：可开启 30s 自动轮询（大屏常驻场景），离开页面自动停止。
 * 菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏。
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, ChartBar } from "@medusajs/icons"
import {
  Alert,
  Button,
  Container,
  Heading,
  Skeleton,
  Switch,
  Table,
  Text,
} from "@medusajs/ui"
import {
  CONSERVATION_STATUS_LABEL,
  DOWNLOAD_STATUS_LABEL,
  INSPECTION_TYPE_LABEL,
  MES_STATUS_LABEL,
  PROCESSED_STATUS_LABEL,
  PROCESSED_STATUS_OPTIONS,
  QC_STATUS_LABEL,
  QUALITY_RESULT_LABEL,
  REPORT_TYPE_LABEL,
  SPC_ALARM_LABEL,
  SPC_METRIC_LABEL,
  formatDateTime,
  formatQty,
  getMesDashboard,
  getMesReports,
  getMesSpc,
  getQcDashboard,
  inputClass,
  type MesDashboardData,
  type MesReportsData,
  type MesSpcData,
  type QcDashboardData,
} from "../../components/mes/shared"

type TabKey = "workorders" | "qc" | "defects" | "reports" | "spc"

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "workorders", label: "工单进度" },
  { key: "qc", label: "检验看板" },
  { key: "defects", label: "不良 Pareto" },
  { key: "reports", label: "台账下钻" },
  { key: "spc", label: "SPC 控制图" },
]

const POLL_INTERVAL_MS = 30_000

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <Text size="small" className="text-ui-fg-subtle">
        {label}
      </Text>
      <Text size="large" className="font-semibold">
        {value}
      </Text>
    </div>
  )
}

function BadgeRow({
  map,
  labelMap,
  emptyHint,
}: {
  map: Record<string, number>
  labelMap: Record<string, string>
  emptyHint: string
}) {
  const entries = Object.entries(map ?? {})
  if (entries.length === 0) {
    return (
      <Text size="small" className="text-ui-fg-subtle">
        {emptyHint}
      </Text>
    )
  }
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([key, count]) => (
        <span
          key={key}
          className="inline-flex items-center gap-1.5 rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-1 text-xs"
        >
          <span className="text-ui-fg-subtle">{labelMap[key] ?? key}</span>
          <span className="font-semibold">{count}</span>
        </span>
      ))}
    </div>
  )
}

const MesPage = () => {
  const [tab, setTab] = useState<TabKey>("workorders")
  const [facilityDraft, setFacilityDraft] = useState("")
  const [appliedFacility, setAppliedFacility] = useState("")
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [lastUpdatedTs, setLastUpdatedTs] = useState<string | null>(null)

  const [mesData, setMesData] = useState<MesDashboardData | null>(null)
  const [qcData, setQcData] = useState<QcDashboardData | null>(null)
  const [mesLoading, setMesLoading] = useState(false)
  const [qcLoading, setQcLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 台账下钻状态
  const [reportTypeFilter, setReportTypeFilter] = useState("")
  const [reportStatusFilter, setReportStatusFilter] = useState("")
  const [reportPage, setReportPage] = useState(1)
  const [reportData, setReportData] = useState<MesReportsData | null>(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  // SPC 控制图状态
  const [spcMetric, setSpcMetric] = useState("MEASURE")
  const [spcSubgroup, setSpcSubgroup] = useState("5")
  const [spcData, setSpcData] = useState<MesSpcData | null>(null)
  const [spcLoading, setSpcLoading] = useState(false)

  const loadMes = useCallback(async () => {
    setMesLoading(true)
    setError(null)
    try {
      const result = await getMesDashboard({
        facilityId: appliedFacility || undefined,
      })
      setMesData(result)
      setLastUpdatedTs(new Date().toISOString())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setMesLoading(false)
    }
  }, [appliedFacility])

  const loadQc = useCallback(async () => {
    setQcLoading(true)
    setError(null)
    try {
      const result = await getQcDashboard({
        facilityId: appliedFacility || undefined,
      })
      setQcData(result)
      setLastUpdatedTs(new Date().toISOString())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setQcLoading(false)
    }
  }, [appliedFacility])

  const loadReports = useCallback(async () => {
    setReportLoading(true)
    setError(null)
    try {
      const result = await getMesReports({
        reportType: reportTypeFilter || undefined,
        processedStatus: reportStatusFilter || undefined,
        facilityId: appliedFacility || undefined,
        pageIndex: reportPage,
        pageSize: 20,
      })
      setReportData(result)
      setLastUpdatedTs(new Date().toISOString())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setReportLoading(false)
    }
  }, [appliedFacility, reportTypeFilter, reportStatusFilter, reportPage])

  const loadSpc = useCallback(async () => {
    setSpcLoading(true)
    setError(null)
    try {
      const result = await getMesSpc({
        metric: spcMetric,
        facilityId: appliedFacility || undefined,
        subgroupSize: Number.parseInt(spcSubgroup, 10) || 5,
      })
      setSpcData(result)
      setLastUpdatedTs(new Date().toISOString())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSpcLoading(false)
    }
  }, [appliedFacility, spcMetric, spcSubgroup])

  // 台账导出 CSV（带 BOM，Excel 直接打开不乱码）：按当前过滤条件拉全量分页后组装
  const exportReportsCsv = useCallback(async () => {
    setExporting(true)
    setError(null)
    try {
      const allItems: MesReportsData["items"] = []
      let pageIndex = 1
      // 逐页拉取（服务端单页上限 200），total 封顶防失控；最多 50 页 = 1 万条
      for (; pageIndex <= 50; pageIndex += 1) {
        const page = await getMesReports({
          reportType: reportTypeFilter || undefined,
          processedStatus: reportStatusFilter || undefined,
          facilityId: appliedFacility || undefined,
          pageIndex,
          pageSize: 200,
        })
        allItems.push(...page.items)
        if (allItems.length >= page.total || page.items.length === 0) {
          break
        }
      }
      const header = [
        "台账ID", "回传类型", "OFBiz工单", "MES工单号", "外部引用", "工厂",
        "回报时间", "处理状态", "守恒对账", "守恒说明", "完工数", "报废数",
        "返工数", "工时", "质量结果", "不良代码", "重放次数",
      ]
      const escape = (value: unknown): string => {
        const text = value === null || value === undefined ? "" : String(value)
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
      }
      const lines = [header.join(",")]
      for (const item of allItems) {
        lines.push([
          item.reportLogId,
          REPORT_TYPE_LABEL[item.reportType ?? ""] ?? item.reportType ?? "",
          item.workEffortId ?? "",
          item.woId ?? "",
          item.externalRefId ?? "",
          item.facilityId ?? "",
          formatDateTime(item.reportTs),
          PROCESSED_STATUS_LABEL[item.processedStatus ?? ""] ?? item.processedStatus ?? "",
          CONSERVATION_STATUS_LABEL[item.conservationStatus ?? ""] ?? item.conservationStatus ?? "",
          item.conservationMessage ?? "",
          formatQty(item.finishedGoodQty),
          formatQty(item.scrapQty),
          formatQty(item.reworkQty),
          formatQty(item.laborHours),
          QUALITY_RESULT_LABEL[item.qualityResult ?? ""] ?? item.qualityResult ?? "",
          item.defectCode ?? "",
          item.replayCount ?? "",
        ].map(escape).join(","))
      }
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
        type: "text/csv;charset=utf-8",
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
      anchor.href = url
      anchor.download = `mes-台账导出-${stamp}.csv`
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }, [appliedFacility, reportTypeFilter, reportStatusFilter])

  useEffect(() => {
    void loadMes()
  }, [loadMes])

  // 切到 QC 相关 tab 且无数据时懒加载
  useEffect(() => {
    if ((tab === "qc" || tab === "defects") && qcData === null) {
      void loadQc()
    }
  }, [tab, qcData, loadQc])

  // 切到台账下钻 tab 且无数据时懒加载
  useEffect(() => {
    if (tab === "reports" && reportData === null && !reportLoading) {
      void loadReports()
    }
  }, [tab, reportData, reportLoading, loadReports])

  // 切到 SPC tab 且无数据时懒加载
  useEffect(() => {
    if (tab === "spc" && spcData === null && !spcLoading) {
      void loadSpc()
    }
  }, [tab, spcData, spcLoading, loadSpc])

  // 电子看板实时化：开启后按当前 tab 30s 轮询对应数据源
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (!autoRefresh) {
      return
    }
    pollRef.current = setInterval(() => {
      void loadMes()
      if (tab === "qc" || tab === "defects") {
        void loadQc()
      }
      if (tab === "reports") {
        void loadReports()
      }
      if (tab === "spc") {
        void loadSpc()
      }
    }, POLL_INTERVAL_MS)
    return () => {
      if (pollRef.current !== null) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [autoRefresh, tab, loadMes, loadQc, loadReports, loadSpc])

  const applyFilters = () => {
    setAppliedFacility(facilityDraft.trim())
    setMesData(null)
    setQcData(null)
    setReportData(null)
    setReportPage(1)
    setSpcData(null)
  }

  const refresh = () => {
    setMesData(null)
    setQcData(null)
    setReportData(null)
    setReportPage(1)
    setSpcData(null)
    void loadMes()
    if (tab === "qc" || tab === "defects") {
      void loadQc()
    }
    if (tab === "reports") {
      void loadReports()
    }
    if (tab === "spc") {
      void loadSpc()
    }
  }

  const defectMax = Math.max(1, ...(qcData?.defectTop ?? []).map((d) => d.count))
  const reportTotalPages = reportData
    ? Math.max(1, Math.ceil(reportData.total / reportData.pageSize))
    : 1

  return (
    <div className="space-y-4">
      <Container className="divide-y divide-ui-border-base p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <Heading level="h2">车间看板</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              工单进度 / 检验 / 不良分析（OFBiz MES & QC 聚合）
            </Text>
          </div>
          <div className="flex items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              车间/工厂（facilityId）
              <input
                className={`${inputClass} w-52`}
                value={facilityDraft}
                placeholder="如 FAC-01（留空=全部）"
                onChange={(e) => setFacilityDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    applyFilters()
                  }
                }}
              />
            </label>
            <Button variant="secondary" size="small" onClick={applyFilters}>
              应用
            </Button>
            <Button variant="secondary" size="small" onClick={refresh}>
              <ArrowPath />
              刷新
            </Button>
            <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
              <Switch
                size="small"
                checked={autoRefresh}
                onCheckedChange={(checked: boolean) => setAutoRefresh(checked)}
              />
              30s 自动刷新
              {lastUpdatedTs && (
                <span className="whitespace-nowrap">
                  （更新于 {formatDateTime(lastUpdatedTs)}）
                </span>
              )}
            </label>
          </div>
        </div>

        <div className="flex gap-1 px-6 pt-3">
          {TABS.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`rounded-md px-3 py-1.5 text-sm ${
                tab === item.key
                  ? "bg-ui-bg-interactive text-ui-fg-on-color"
                  : "text-ui-fg-subtle hover:bg-ui-bg-subtle"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="px-6 py-3">
            <Alert variant="error" dismissible>
              {error}
            </Alert>
          </div>
        )}
      </Container>

      {tab === "workorders" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            {mesLoading && !mesData && <Skeleton className="h-24 w-full" />}
            {mesData && (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <StatCell label="工单总数" value={String(mesData.totals.workOrders)} />
                  <StatCell label="进行中" value={String(mesData.totals.inProgress)} />
                  <StatCell label="已完成" value={String(mesData.totals.completed)} />
                  <StatCell label="计划总量" value={formatQty(mesData.totals.quantityToProduce)} />
                  <StatCell label="累计合格" value={formatQty(mesData.totals.goodQtyTotal)} />
                  <StatCell label="累计报废" value={formatQty(mesData.totals.scrapQtyTotal)} />
                  <StatCell label="累计返工" value={formatQty(mesData.totals.reworkQtyTotal)} />
                  <StatCell
                    label="整体合格率"
                    value={
                      mesData.totals.goodQtyTotal + mesData.totals.scrapQtyTotal + mesData.totals.reworkQtyTotal > 0
                        ? `${(
                            (mesData.totals.goodQtyTotal /
                              (mesData.totals.goodQtyTotal +
                                mesData.totals.scrapQtyTotal +
                                mesData.totals.reworkQtyTotal)) *
                            100
                          ).toFixed(2)}%`
                        : "-"
                    }
                  />
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                    <Text size="base" className="font-medium">
                      MES 状态分布
                    </Text>
                    <BadgeRow
                      map={mesData.byMesStatus}
                      labelMap={MES_STATUS_LABEL}
                      emptyHint="暂无工单档案"
                    />
                  </div>
                  <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                    <Text size="base" className="font-medium">
                      下发状态分布
                    </Text>
                    <BadgeRow
                      map={mesData.byDownloadStatus}
                      labelMap={DOWNLOAD_STATUS_LABEL}
                      emptyHint="暂无工单档案"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    进行中工单（进度 = 累计合格/计划，Top 10）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>OFBiz 工单</Table.HeaderCell>
                        <Table.HeaderCell>MES 工单号</Table.HeaderCell>
                        <Table.HeaderCell>产品</Table.HeaderCell>
                        <Table.HeaderCell>车间</Table.HeaderCell>
                        <Table.HeaderCell>计划数</Table.HeaderCell>
                        <Table.HeaderCell>合格</Table.HeaderCell>
                        <Table.HeaderCell>报废</Table.HeaderCell>
                        <Table.HeaderCell>进度</Table.HeaderCell>
                        <Table.HeaderCell>最近回报</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {mesData.inProgressList.map((wo) => (
                        <Table.Row key={wo.workEffortId}>
                          <Table.Cell className="font-mono text-xs">{wo.workEffortId}</Table.Cell>
                          <Table.Cell className="font-mono text-xs">{wo.woId ?? "-"}</Table.Cell>
                          <Table.Cell className="font-mono text-xs">{wo.productId ?? "-"}</Table.Cell>
                          <Table.Cell className="font-mono text-xs">{wo.facilityId ?? "-"}</Table.Cell>
                          <Table.Cell>{formatQty(wo.quantityToProduce)}</Table.Cell>
                          <Table.Cell>{formatQty(wo.goodQtyTotal)}</Table.Cell>
                          <Table.Cell>{formatQty(wo.scrapQtyTotal)}</Table.Cell>
                          <Table.Cell>
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-ui-bg-subtle">
                                <div
                                  className="h-full rounded-full bg-ui-bg-interactive"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, wo.progressPct ?? 0))}%`,
                                  }}
                                />
                              </div>
                              <span className="text-xs">
                                {wo.progressPct !== null && wo.progressPct !== undefined
                                  ? `${wo.progressPct}%`
                                  : "-"}
                              </span>
                            </div>
                          </Table.Cell>
                          <Table.Cell className="text-xs">{formatDateTime(wo.lastReportTs)}</Table.Cell>
                        </Table.Row>
                      ))}
                      {mesData.inProgressList.length === 0 && (
                        <Table.Row>
                          <td colSpan={9} className="px-4 py-3 text-sm text-ui-fg-subtle">
                            暂无进行中工单
                          </td>
                        </Table.Row>
                      )}
                    </Table.Body>
                  </Table>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    最近回传台账（Top 10）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>类型</Table.HeaderCell>
                        <Table.HeaderCell>OFBiz 工单</Table.HeaderCell>
                        <Table.HeaderCell>MES 工单号</Table.HeaderCell>
                        <Table.HeaderCell>幂等主键</Table.HeaderCell>
                        <Table.HeaderCell>回报时间</Table.HeaderCell>
                        <Table.HeaderCell>处理状态</Table.HeaderCell>
                        <Table.HeaderCell>守恒对账</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {mesData.recentReports.map((report) => (
                        <Table.Row key={report.reportLogId}>
                          <Table.Cell>
                            {REPORT_TYPE_LABEL[report.reportType ?? ""] ?? report.reportType}
                          </Table.Cell>
                          <Table.Cell className="font-mono text-xs">{report.workEffortId ?? "-"}</Table.Cell>
                          <Table.Cell className="font-mono text-xs">{report.woId ?? "-"}</Table.Cell>
                          <Table.Cell className="max-w-48 truncate font-mono text-xs">
                            {report.externalRefId ?? "-"}
                          </Table.Cell>
                          <Table.Cell className="text-xs">{formatDateTime(report.reportTs)}</Table.Cell>
                          <Table.Cell
                            className={
                              report.processedStatus === "FAILED"
                                ? "text-ui-fg-error"
                                : report.processedStatus === "WARNING"
                                  ? "text-ui-fg-warning"
                                  : "text-ui-fg-positive"
                            }
                          >
                            {PROCESSED_STATUS_LABEL[report.processedStatus ?? ""] ?? report.processedStatus}
                          </Table.Cell>
                          <Table.Cell
                            className={
                              report.conservationStatus === "DEVIATION" ? "text-ui-fg-error" : "text-xs"
                            }
                          >
                            {report.conservationStatus === "OK"
                              ? "通过"
                              : report.conservationStatus === "DEVIATION"
                                ? "偏差"
                                : "NA"}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                      {mesData.recentReports.length === 0 && (
                        <Table.Row>
                          <td colSpan={7} className="px-4 py-3 text-sm text-ui-fg-subtle">
                            暂无回传台账
                          </td>
                        </Table.Row>
                      )}
                    </Table.Body>
                  </Table>
                </div>
              </>
            )}
            {!mesLoading && !mesData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「刷新」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "qc" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            {qcLoading && !qcData && <Skeleton className="h-24 w-full" />}
            {qcData && (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <StatCell label="检验单总数" value={String(qcData.totals.orders)} />
                  <StatCell label="累计检验数" value={formatQty(qcData.totals.inspectedQty)} />
                  <StatCell label="累计不合格数" value={formatQty(qcData.totals.failQty)} />
                  <StatCell
                    label="整体合格率"
                    value={
                      qcData.totals.inspectedQty > 0
                        ? `${(
                            ((qcData.totals.inspectedQty - qcData.totals.failQty) /
                              qcData.totals.inspectedQty) *
                            100
                          ).toFixed(2)}%`
                        : "-"
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    检验类型统计
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>检验类型</Table.HeaderCell>
                        <Table.HeaderCell>总数</Table.HeaderCell>
                        <Table.HeaderCell>合格</Table.HeaderCell>
                        <Table.HeaderCell>不合格</Table.HeaderCell>
                        <Table.HeaderCell>进行中</Table.HeaderCell>
                        <Table.HeaderCell>通过率</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {Object.entries(qcData.typeStats ?? {}).map(([type, stats]) => (
                        <Table.Row key={type}>
                          <Table.Cell>{INSPECTION_TYPE_LABEL[type] ?? type}</Table.Cell>
                          <Table.Cell>{stats.total}</Table.Cell>
                          <Table.Cell className="text-ui-fg-positive">{stats.passed}</Table.Cell>
                          <Table.Cell className="text-ui-fg-error">{stats.failed}</Table.Cell>
                          <Table.Cell>{stats.inProgress}</Table.Cell>
                          <Table.Cell>{stats.passRate !== null && stats.passRate !== undefined ? `${stats.passRate}%` : "-"}</Table.Cell>
                        </Table.Row>
                      ))}
                      {Object.keys(qcData.typeStats ?? {}).length === 0 && (
                        <Table.Row>
                          <td colSpan={6} className="px-4 py-3 text-sm text-ui-fg-subtle">
                            暂无检验记录
                          </td>
                        </Table.Row>
                      )}
                    </Table.Body>
                  </Table>
                </div>

                <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                  <Text size="base" className="font-medium">
                    检验单状态分布
                  </Text>
                  <BadgeRow map={qcData.statusCounts} labelMap={QC_STATUS_LABEL} emptyHint="暂无检验单" />
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    待检清单（最旧优先，Top 10）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>检验单号</Table.HeaderCell>
                        <Table.HeaderCell>类型</Table.HeaderCell>
                        <Table.HeaderCell>来源单据</Table.HeaderCell>
                        <Table.HeaderCell>产品</Table.HeaderCell>
                        <Table.HeaderCell>来源数</Table.HeaderCell>
                        <Table.HeaderCell>抽样数</Table.HeaderCell>
                        <Table.HeaderCell>状态</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {qcData.pendingList.map((order) => (
                        <Table.Row key={order.inspectionId}>
                          <Table.Cell className="font-mono text-xs">
                            {order.inspectionNo ?? order.inspectionId}
                          </Table.Cell>
                          <Table.Cell>
                            {INSPECTION_TYPE_LABEL[order.inspectionType ?? ""] ?? order.inspectionType}
                          </Table.Cell>
                          <Table.Cell className="font-mono text-xs">
                            {order.sourceType ?? "-"}/{order.sourceRefId ?? "-"}
                          </Table.Cell>
                          <Table.Cell className="font-mono text-xs">{order.productId ?? "-"}</Table.Cell>
                          <Table.Cell>{formatQty(order.sourceQty)}</Table.Cell>
                          <Table.Cell>{formatQty(order.sampleQty)}</Table.Cell>
                          <Table.Cell>{QC_STATUS_LABEL[order.statusId ?? ""] ?? order.statusId}</Table.Cell>
                        </Table.Row>
                      ))}
                      {qcData.pendingList.length === 0 && (
                        <Table.Row>
                          <td colSpan={7} className="px-4 py-3 text-sm text-ui-fg-subtle">
                            暂无待检工单
                          </td>
                        </Table.Row>
                      )}
                    </Table.Body>
                  </Table>
                </div>
              </>
            )}
            {!qcLoading && !qcData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「刷新」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "defects" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            {qcLoading && !qcData && <Skeleton className="h-24 w-full" />}
            {qcData && (
              <div className="space-y-2">
                <Text size="base" className="font-medium">
                  不良缺陷 Top 10（按缺陷代码聚合，近窗口检验单 FAIL 记录）
                </Text>
                {qcData.defectTop.length === 0 && (
                  <Text size="small" className="text-ui-fg-subtle">
                    暂无不良记录
                  </Text>
                )}
                <div className="space-y-2">
                  {qcData.defectTop.map((defect) => (
                    <div
                      key={defect.defectCode}
                      className="flex items-center gap-3 rounded-md border border-ui-border-base px-4 py-2"
                    >
                      <span className="w-40 shrink-0 font-mono text-xs">{defect.defectCode}</span>
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ui-bg-subtle">
                        <div
                          className="h-full rounded-full bg-ui-bg-error"
                          style={{ width: `${(defect.count / defectMax) * 100}%` }}
                        />
                      </div>
                      <span className="w-12 shrink-0 text-right text-sm font-semibold">
                        {defect.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {!qcLoading && !qcData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「刷新」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "reports" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                回传类型
                <select
                  className={`${inputClass} w-40`}
                  value={reportTypeFilter}
                  onChange={(e) => {
                    setReportTypeFilter(e.target.value)
                    setReportPage(1)
                  }}
                >
                  <option value="">全部</option>
                  {Object.entries(REPORT_TYPE_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                处理状态
                <select
                  className={`${inputClass} w-32`}
                  value={reportStatusFilter}
                  onChange={(e) => {
                    setReportStatusFilter(e.target.value)
                    setReportPage(1)
                  }}
                >
                  <option value="">全部</option>
                  {PROCESSED_STATUS_OPTIONS.map((key) => (
                    <option key={key} value={key}>
                      {PROCESSED_STATUS_LABEL[key]}
                    </option>
                  ))}
                </select>
              </label>
              {reportData && (
                <Text size="small" className="text-ui-fg-subtle">
                  共 {reportData.total} 条台账
                </Text>
              )}
              <Button
                size="small"
                variant="secondary"
                disabled={exporting || reportLoading}
                onClick={() => void exportReportsCsv()}
              >
                {exporting ? "导出中…" : "导出 CSV"}
              </Button>
            </div>

            {reportLoading && !reportData && <Skeleton className="h-24 w-full" />}
            {reportData && (
              <>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>台账 ID</Table.HeaderCell>
                      <Table.HeaderCell>类型</Table.HeaderCell>
                      <Table.HeaderCell>OFBiz 工单</Table.HeaderCell>
                      <Table.HeaderCell>MES 工单号</Table.HeaderCell>
                      <Table.HeaderCell>回报时间</Table.HeaderCell>
                      <Table.HeaderCell>处理状态</Table.HeaderCell>
                      <Table.HeaderCell>守恒对账</Table.HeaderCell>
                      <Table.HeaderCell>数量/工时</Table.HeaderCell>
                      <Table.HeaderCell>说明</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {reportData.items.map((report) => (
                      <Table.Row key={report.reportLogId}>
                        <Table.Cell className="font-mono text-xs">{report.reportLogId}</Table.Cell>
                        <Table.Cell>
                          {REPORT_TYPE_LABEL[report.reportType ?? ""] ?? report.reportType}
                        </Table.Cell>
                        <Table.Cell className="font-mono text-xs">{report.workEffortId ?? "-"}</Table.Cell>
                        <Table.Cell className="font-mono text-xs">{report.woId ?? "-"}</Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(report.reportTs)}</Table.Cell>
                        <Table.Cell
                          className={
                            report.processedStatus === "FAILED"
                              ? "text-ui-fg-error"
                              : report.processedStatus === "WARNING"
                                ? "text-ui-fg-warning"
                                : "text-ui-fg-positive"
                          }
                        >
                          {PROCESSED_STATUS_LABEL[report.processedStatus ?? ""] ?? report.processedStatus}
                        </Table.Cell>
                        <Table.Cell
                          className={
                            report.conservationStatus === "DEVIATION" ? "text-ui-fg-error" : "text-xs"
                          }
                        >
                          {CONSERVATION_STATUS_LABEL[report.conservationStatus ?? ""] ??
                            report.conservationStatus}
                        </Table.Cell>
                        <Table.Cell className="text-xs">
                          {report.reportType === "COMPLETION"
                            ? `合格 ${formatQty(report.finishedGoodQty)} / 报废 ${formatQty(report.scrapQty)} / 返工 ${formatQty(report.reworkQty)}`
                            : report.reportType === "TIME"
                              ? `工时 ${formatQty(report.laborHours)}`
                              : report.reportType === "QUALITY"
                                ? QUALITY_RESULT_LABEL[report.qualityResult ?? ""] ?? report.qualityResult ?? "-"
                                : "-"}
                        </Table.Cell>
                        <Table.Cell className="max-w-64 truncate text-xs" title={
                          report.conservationMessage ?? report.processingMessage ?? ""
                        }>
                          {report.conservationMessage ?? report.processingMessage ?? "-"}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                    {reportData.items.length === 0 && (
                      <Table.Row>
                        <td colSpan={9} className="px-4 py-3 text-sm text-ui-fg-subtle">
                          暂无台账记录
                        </td>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table>

                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={reportPage <= 1 || reportLoading}
                    onClick={() => setReportPage((page) => Math.max(1, page - 1))}
                  >
                    上一页
                  </Button>
                  <Text size="small" className="text-ui-fg-subtle">
                    第 {reportPage} / {reportTotalPages} 页
                  </Text>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={reportPage >= reportTotalPages || reportLoading}
                    onClick={() => setReportPage((page) => page + 1)}
                  >
                    下一页
                  </Button>
                </div>
              </>
            )}
            {!reportLoading && !reportData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「刷新」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "spc" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                分析指标
                <select
                  className={`${inputClass} w-52`}
                  value={spcMetric}
                  onChange={(e) => {
                    setSpcMetric(e.target.value)
                    setSpcData(null)
                  }}
                >
                  {Object.entries(SPC_METRIC_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                子组容量 n
                <select
                  className={`${inputClass} w-24`}
                  value={spcSubgroup}
                  onChange={(e) => {
                    setSpcSubgroup(e.target.value)
                    setSpcData(null)
                  }}
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  setSpcData(null)
                  void loadSpc()
                }}
              >
                计算
              </Button>
            </div>

            {spcLoading && !spcData && <Skeleton className="h-24 w-full" />}
            {spcData && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="子组数" value={String(spcData.stats.subgroups)} />
                  <StatCell label="样本数" value={String(spcData.stats.samples)} />
                  <StatCell label="总均值 X̄̄" value={formatQty(spcData.stats.grandMean)} />
                  <StatCell label="平均极差 R̄" value={formatQty(spcData.stats.rBar)} />
                  <StatCell label="σ 估计" value={formatQty(spcData.stats.sigma)} />
                  <StatCell
                    label="判异数"
                    value={String(spcData.alarms.length)}
                  />
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    X-bar 控制图（UCL/LCL 见控制限说明；超限点标红）
                  </Text>
                  <div className="overflow-x-auto">
                    <div className="flex items-end gap-1" style={{ minHeight: "120px" }}>
                      {spcData.subgroups.map((sg) => {
                        const cl = spcData.controlLimits
                        const span = cl.uclX - cl.lclX || 1
                        const heightPct = ((sg.xbar - cl.lclX) / span) * 100
                        const outOf = sg.xbar > cl.uclX || sg.xbar < cl.lclX
                        return (
                          <div
                            key={sg.index}
                            className="flex w-10 shrink-0 flex-col items-center justify-end"
                            title={`#${sg.index} ${sg.groupKey} X̄=${sg.xbar}`}
                          >
                            <div
                              className={`w-6 rounded-t ${outOf ? "bg-ui-bg-error" : "bg-ui-bg-success"}`}
                              style={{ height: `${Math.max(2, heightPct)}px` }}
                            />
                            <span className="mt-1 text-[10px] text-ui-fg-subtle">
                              {sg.index}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <Text size="small" className="text-ui-fg-subtle">
                    控制限：UCL={formatQty(spcData.controlLimits.uclX)} /
                    CL={formatQty(spcData.controlLimits.centerLine)} /
                    LCL={formatQty(spcData.controlLimits.lclX)}；
                    R 图：UCL={formatQty(spcData.controlLimits.uclR)} /
                    R̄={formatQty(spcData.controlLimits.centerR)} /
                    LCL={formatQty(spcData.controlLimits.lclR)}
                  </Text>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    判异告警（Westgard 简化规则 1/2/5/8）
                  </Text>
                  {spcData.alarms.length === 0 && (
                    <Text size="small" className="text-ui-fg-subtle">
                      无判异告警，过程受控
                    </Text>
                  )}
                  <div className="space-y-1">
                    {spcData.alarms.map((alarm, idx) => (
                      <Alert
                        key={`${alarm.rule}-${alarm.index}-${idx}`}
                        className="py-2"
                      >
                        <Text size="small">
                          {SPC_ALARM_LABEL[alarm.rule] ?? alarm.rule}（子组 #{alarm.index}{" "}
                          {alarm.groupKey}）：{alarm.message}
                        </Text>
                      </Alert>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    子组明细（按记录时间分块）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>#</Table.HeaderCell>
                        <Table.HeaderCell>分组键</Table.HeaderCell>
                        <Table.HeaderCell>容量 n</Table.HeaderCell>
                        <Table.HeaderCell>均值 X̄</Table.HeaderCell>
                        <Table.HeaderCell>极差 R</Table.HeaderCell>
                        <Table.HeaderCell>子组时间</Table.HeaderCell>
                        <Table.HeaderCell>样本值</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {spcData.subgroups.map((sg) => (
                        <Table.Row key={sg.index}>
                          <Table.Cell>{sg.index}</Table.Cell>
                          <Table.Cell className="font-mono text-xs">{sg.groupKey}</Table.Cell>
                          <Table.Cell>{sg.n}</Table.Cell>
                          <Table.Cell>{formatQty(sg.xbar)}</Table.Cell>
                          <Table.Cell>{formatQty(sg.range)}</Table.Cell>
                          <Table.Cell className="text-xs">
                            {formatDateTime(sg.subgroupTs)}
                          </Table.Cell>
                          <Table.Cell className="max-w-64 truncate text-xs" title={sg.values.join(", ")}>
                            {sg.values.join(", ")}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              </div>
            )}
            {!spcLoading && !spcData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「刷新」加载
              </Text>
            )}
          </div>
        </Container>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "车间看板",
  icon: ChartBar,
})

export default MesPage
