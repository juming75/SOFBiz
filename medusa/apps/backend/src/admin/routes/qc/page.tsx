/**
 * QC 质量分析 - 管理台页（Medusa Admin 文件路由 /app/qc）。
 * tabs：控制图（XBAR_R/XBAR_S/I_MR/P/C/U + 判异）/ 过程能力（Cp/Cpk/Pp/Ppk）/
 *       批次判定（AQL 加严放宽转移 + 判定记录回放）/ AQL 查表。
 * 数据来自 /admin/qc/{control-chart,capability,juge-lot,juge-lots,aql-lookup} 代理路由，
 * OFBiz /carpai/qc/v1/analysis/* 为权威数据源。菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏。
 */

import { useCallback, useState, useEffect } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ChartBar } from "@medusajs/icons"
import { Alert, Button, Container, Heading, Skeleton, Switch, Table, Text } from "@medusajs/ui"
import {
  AQL_SEVERITY_LABEL,
  AQL_VALUES,
  INSPECTION_TYPE_LABEL,
  formatDateTime,
  formatQty,
  inputClass,
  lookupQcAql,
  type QcAqlLookupResult,
} from "../../components/mes/shared"
import {
  QC_CHART_TYPE_LABEL,
  QC_VIOLATION_RULE_LABEL,
  getQcCapability,
  getQcControlChart,
  jugeQcLot,
  listQcLotJudgements,
  type QcCapabilityData,
  type QcControlChartData,
  type QcLotJudgeResult,
  type QcLotJudgesResult,
} from "../../components/qc/shared"

type TabKey = "charts" | "capability" | "judge" | "aql"

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "charts", label: "控制图" },
  { key: "capability", label: "过程能力" },
  { key: "judge", label: "批次判定" },
  { key: "aql", label: "AQL 查表" },
]

const INSPECTION_TYPES = ["IQC", "IPQC", "OQC", "FCT"]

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

function formatMetric(value?: number | null): string {
  if (value === undefined || value === null) {
    return "-"
  }
  return Number(value).toFixed(4)
}

const QcPage = () => {
  const [tab, setTab] = useState<TabKey>("charts")
  const [error, setError] = useState<string | null>(null)

  // 控制图状态
  const [chartType, setChartType] = useState("XBAR_R")
  const [chartInspectionType, setChartInspectionType] = useState("")
  const [chartFacility, setChartFacility] = useState("")
  const [chartItemName, setChartItemName] = useState("")
  const [chartDateFrom, setChartDateFrom] = useState("")
  const [chartDateTo, setChartDateTo] = useState("")
  const [chartSubgroup, setChartSubgroup] = useState("5")
  const [chartData, setChartData] = useState<QcControlChartData | null>(null)
  const [chartLoading, setChartLoading] = useState(false)

  // 过程能力状态
  const [capUsl, setCapUsl] = useState("")
  const [capLsl, setCapLsl] = useState("")
  const [capItemName, setCapItemName] = useState("")
  const [capSubgroup, setCapSubgroup] = useState("5")
  const [capData, setCapData] = useState<QcCapabilityData | null>(null)
  const [capLoading, setCapLoading] = useState(false)

  // 批次判定状态
  const [jdInspectionType, setJdInspectionType] = useState("IQC")
  const [jdProduct, setJdProduct] = useState("")
  const [jdFacility, setJdFacility] = useState("")
  const [jdAql, setJdAql] = useState("1.0")
  const [jdLotSize, setJdLotSize] = useState("500")
  const [jdDefectQty, setJdDefectQty] = useState("0")
  const [jdAproveReduced, setJdAproveReduced] = useState(false)
  const [jdRestart, setJdRestart] = useState(false)
  const [jdRemarks, setJdRemarks] = useState("")
  const [jdResult, setJdResult] = useState<QcLotJudgeResult | null>(null)
  const [jdList, setJdList] = useState<QcLotJudgesResult | null>(null)
  const [jdLoading, setJdLoading] = useState(false)

  // AQL 查表状态
  const [aqlLotSize, setAqlLotSize] = useState("500")
  const [aqlValue, setAqlValue] = useState("1.0")
  const [aqlSeverity, setAqlSeverity] = useState("NORMAL")
  const [aqlData, setAqlData] = useState<QcAqlLookupResult | null>(null)
  const [aqlLoading, setAqlLoading] = useState(false)

  const loadChart = useCallback(async () => {
    setChartLoading(true)
    setError(null)
    try {
      const result = await getQcControlChart({
        chartType,
        inspectionType: chartInspectionType || undefined,
        faciltyId: chartFacility.trim() || undefined,
        itemName: chartItemName.trim() || undefined,
        dateFrom: chartDateFrom || undefined,
        dateTo: chartDateTo || undefined,
        subgroupSize: Number.parseInt(chartSubgroup, 10) || undefined,
      })
      setChartData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setChartLoading(false)
    }
  }, [chartType, chartInspectionType, chartFacility, chartItemName, chartDateFrom, chartDateTo, chartSubgroup])

  const loadCap = useCallback(async () => {
    setCapLoading(true)
    setError(null)
    try {
      const result = await getQcCapability({
        usl: capUsl.trim() || undefined,
        lsl: capLsl.trim() || undefined,
        itemName: capItemName.trim() || undefined,
        subgroupSize: Number.parseInt(capSubgroup, 10) || undefined,
      })
      setCapData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCapLoading(false)
    }
  }, [capUsl, capLsl, capItemName, capSubgroup])

  const loadJudge = useCallback(async () => {
    if (!jdProduct.trim()) {
      setError("产品 ID（productId）必填")
      return
    }
    setJdLoading(true)
    setError(null)
    try {
      const result = await jugeQcLot({
        inspectionType: jdInspectionType,
        productId: jdProduct.trim(),
        faciltyId: jdFacility.trim() || undefined,
        aql: jdAql,
        lotSize: Number.parseInt(jdLotSize, 10) || 0,
        defectQty: Number.parseInt(jdDefectQty, 10) || 0,
        aproveReduced: jdAproveReduced ? "Y" : undefined,
        restart: jdRestart ? "Y" : undefined,
        remarks: jdRemarks.trim() || undefined,
      })
      setJdResult(result)
      const listResult = await listQcLotJudgements({
        productId: jdProduct.trim(),
        aql: jdAql,
        inspectionType: jdInspectionType,
        faciltyId: jdFacility.trim() || undefined,
        limit: 100,
      })
      setJdList(listResult)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setJdLoading(false)
    }
  }, [jdInspectionType, jdProduct, jdFacility, jdAql, jdLotSize, jdDefectQty, jdAproveReduced, jdRestart, jdRemarks])

  const loadJudgeList = useCallback(async () => {
    if (!jdProduct.trim()) {
      setError("产品 ID（productId）必填")
      return
    }
    setJdLoading(true)
    setError(null)
    try {
      const listResult = await listQcLotJudgements({
        productId: jdProduct.trim(),
        aql: jdAql,
        inspectionType: jdInspectionType,
        faciltyId: jdFacility.trim() || undefined,
        limit: 100,
      })
      setJdList(listResult)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setJdLoading(false)
    }
  }, [jdInspectionType, jdProduct, jdFacility, jdAql])

  const loadAql = useCallback(async () => {
    setAqlLoading(true)
    setError(null)
    try {
      const result = await lookupQcAql({
        lotSize: Number.parseInt(aqlLotSize, 10) || 0,
        aql: aqlValue,
        severity: aqlSeverity,
      })
      setAqlData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setAqlLoading(false)
    }
  }, [aqlLotSize, aqlValue, aqlSeverity])

  useEffect(() => {
    if (tab === "charts" && chartData === null && !chartLoading) {
      void loadChart()
    }
  }, [tab, chartData, chartLoading, loadChart])

  useEffect(() => {
    if (tab === "capability" && capData === null && !capLoading) {
      void loadCap()
    }
  }, [tab, capData, capLoading, loadCap])

  useEffect(() => {
    if (tab === "aql" && aqlData === null && !aqlLoading) {
      void loadAql()
    }
  }, [tab, aqlData, aqlLoading, loadAql])

  return (
    <div className="space-y-4">
      <Container className="divide-y divide-ui-border-base p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <Heading level="h2">QC 质量分析</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              SPC 控制图 / 过程能力 Cp Cpk / AQL 批次判定与严格度转移
            </Text>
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

      {tab === "charts" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                图表类型
                <select
                  className={`${inputClass} w-64`}
                  value={chartType}
                  onChange={(e) => {
                    setChartType(e.target.value)
                    setChartData(null)
                  }}
                >
                  {Object.entries(QC_CHART_TYPE_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select
                  className={`${inputClass} w-32`}
                  value={chartInspectionType}
                  onChange={(e) => {
                    setChartInspectionType(e.target.value)
                    setChartData(null)
                  }}
                >
                  <option value="">全部</option>
                  {INSPECTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {INSPECTION_TYPE_LABEL[type] ?? type}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂/车间（facilityId）
                <input
                  className={`${inputClass} w-40`}
                  value={chartFacility}
                  placeholder="留空=全部"
                  onChange={(e) => setChartFacility(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验项（itemName）
                <input
                  className={`${inputClass} w-32`}
                  value={chartItemName}
                  placeholder="如 Size"
                  onChange={(e) => setChartItemName(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                起始日
                <input
                  className={`${inputClass} w-32`}
                  value={chartDateFrom}
                  placeholder="yyyy-MM-dd"
                  onChange={(e) => setChartDateFrom(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                截止日
                <input
                  className={`${inputClass} w-32`}
                  value={chartDateTo}
                  placeholder="yyyy-MM-dd"
                  onChange={(e) => setChartDateTo(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                子组容量 n
                <select
                  className={`${inputClass} w-24`}
                  value={chartSubgroup}
                  onChange={(e) => {
                    setChartSubgroup(e.target.value)
                    setChartData(null)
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
                  setChartData(null)
                  void loadChart()
                }}
              >
                计算
              </Button>
            </div>

            {chartLoading && !chartData && <Skeleton className="h-24 w-full" />}
            {chartData && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="图表" value={chartData.chartType} />
                  <StatCell label="子组/批次组数" value={String(chartData.groupCount)} />
                  <StatCell label="中心线 CL" value={formatMetric(chartData.center)} />
                  <StatCell label="UCL" value={formatMetric(chartData.ucl)} />
                  <StatCell label="LCL" value={formatMetric(chartData.lcl)} />
                  <StatCell
                    label="判异点数"
                    value={String((chartData.violations ?? []).length)}
                  />
                  {chartData.sigmaEstimate !== undefined && chartData.sigmaEstimate !== null && (
                    <StatCell
                      label={`σ 估计（${chartData.sigmaEstimateSource ?? "-"}）`}
                      value={formatMetric(chartData.sigmaEstimate)}
                    />
                  )}
                  {chartData.sigma !== undefined && chartData.sigma !== null && (
                    <StatCell label="σ" value={formatMetric(chartData.sigma)} />
                  )}
                  {chartData.nBar !== undefined && chartData.nBar !== null && (
                    <StatCell label="平均批量 n̄" value={formatMetric(chartData.nBar)} />
                  )}
                  {chartData.ranges && chartData.rCenter !== undefined && (
                    <StatCell
                      label={`极差/标准差图 中心=${formatMetric(chartData.rCenter)} UCL=${formatMetric(chartData.rUcl)} LCL=${formatMetric(chartData.rLcl)}`}
                      value={`${(chartData.ranges ?? []).length} 点`}
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    主控制图（超限点标红；x 轴为子组/批次序号）
                  </Text>
                  <div className="overflow-x-auto">
                    <div className="flex items-end gap-1" style={{ minHeight: "120px" }}>
                      {(chartData.points ?? []).map((value, index) => {
                        const span = chartData.ucl - chartData.lcl || 1
                        const heightPct = ((value - chartData.lcl) / span) * 100
                        const outOf = value > chartData.ucl || value < chartData.lcl
                        const vio = (chartData.violations ?? []).filter(
                          (v) => v.index === index || v.index === index + 1
                        )
                        const bad = outOf || vio.length > 0
                        return (
                          <div
                            key={index}
                            className="flex w-10 shrink-0 flex-col items-center justify-end"
                            title={`#${index + 1} 值=${formatMetric(value)}${vio.length > 0 ? ` 规则=${vio.map((v) => v.rules.join(",")).join(";")}` : ""}`}
                          >
                            <div
                              className={`w-6 rounded-t ${bad ? "bg-ui-bg-error" : "bg-ui-bg-success"}`}
                              style={{ height: `${Math.max(2, heightPct)}px` }}
                            />
                            <span className="mt-1 text-[10px] text-ui-fg-subtle">
                              {index + 1}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <Text size="small" className="text-ui-fg-subtle">
                    UCL={formatMetric(chartData.ucl)} / CL={formatMetric(chartData.center)} /
                    LCL={formatMetric(chartData.lcl)}
                    {chartData.sampleCount !== undefined && chartData.sampleCount !== null
                      ? `；样本数=${chartData.sampleCount}`
                      : ""}
                    {chartData.subgroupSize !== undefined && chartData.subgroupSize !== null
                      ? `；子组容量=${chartData.subgroupSize}`
                      : ""}
                    {chartData.totalFailQty !== undefined && chartData.totalFailQty !== null
                      ? `；累计不合格数=${chartData.totalFailQty}`
                      : ""}
                    {chartData.totalInspectedQty !== undefined && chartData.totalInspectedQty !== null
                      ? `；累计检验数=${chartData.totalInspectedQty}`
                      : ""}
                  </Text>
                </div>

                {chartData.ranges && chartData.ranges.length > 0 && (
                  <div className="space-y-2">
                    <Text size="base" className="font-medium">
                      R / S 图（子组极差 / 子组标准差；中心={formatMetric(chartData.rCenter)}，
                      UCL={formatMetric(chartData.rUcl)}，LCL={formatMetric(chartData.rLcl)}）
                    </Text>
                    <div className="overflow-x-auto">
                      <div className="flex items-end gap-1" style={{ minHeight: "100px" }}>
                        {chartData.ranges.map((value, index) => {
                          const rUcl = chartData.rUcl ?? 1
                          const rLcl = chartData.rLcl ?? 0
                          const span = rUcl - rLcl || 1
                          const heightPct = ((value - rLcl) / span) * 100
                          const outOf = value > rUcl || value < rLcl
                          return (
                            <div
                              key={index}
                              className="flex w-10 shrink-0 flex-col items-center justify-end"
                              title={`#${index + 1} 值=${formatMetric(value)}`}
                            >
                              <div
                                className={`w-6 rounded-t ${outOf ? "bg-ui-bg-error" : "bg-ui-bg-success"}`}
                                style={{ height: `${Math.max(2, heightPct)}px` }}
                              />
                              <span className="mt-1 text-[10px] text-ui-fg-subtle">
                                {index + 1}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {(chartData.violations ?? []).length > 0 && (
                  <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                    <Text size="base" className="font-medium">
                      判异结果（SPC 判异规则 1/2/3/5）
                    </Text>
                    <div className="flex flex-wrap gap-2">
                      {(chartData.violations ?? []).map((v) => (
                        <span
                          key={v.index}
                          className="inline-flex items-center gap-1.5 rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-1 text-xs"
                        >
                          <span className="font-semibold">#{v.index}</span>
                          <span className="text-ui-fg-error">
                            {(v.rules ?? [])
                              .map((rule) => QC_VIOLATION_RULE_LABEL[rule] ?? rule)
                              .join("；")}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    判异规则说明
                  </Text>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(QC_VIOLATION_RULE_LABEL).map(([key, label]) => (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1.5 rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-1 text-xs"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    控制图数据点
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>序号</Table.HeaderCell>
                        <Table.HeaderCell>主图点值</Table.HeaderCell>
                        <Table.HeaderCell>R / S 图值</Table.HeaderCell>
                        <Table.HeaderCell>判异规则</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {(chartData.points ?? []).map((value, index) => {
                        const vio = (chartData.violations ?? []).filter(
                          (v) => v.index === index || v.index === index + 1
                        )
                        const rValue =
                          chartData.ranges && chartData.ranges.length > index
                            ? formatMetric(chartData.ranges[index])
                            : "-"
                        return (
                          <Table.Row key={index}>
                            <Table.Cell>{index + 1}</Table.Cell>
                            <Table.Cell>{formatMetric(value)}</Table.Cell>
                            <Table.Cell>{rValue}</Table.Cell>
                            <Table.Cell className="text-xs text-ui-fg-error">
                              {vio.length > 0
                                ? vio.map((v) => v.rules.join(",")).join(";")
                                : "-"}
                            </Table.Cell>
                          </Table.Row>
                        )
                      })}
                    </Table.Body>
                  </Table>
                </div>
              </div>
            )}
            {!chartLoading && !chartData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「计算」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "capability" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                规格上限 USL
                <input
                  className={`${inputClass} w-32`}
                  value={capUsl}
                  placeholder="如 15"
                  onChange={(e) => setCapUsl(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                规格下限 LSL
                <input
                  className={`${inputClass} w-32`}
                  value={capLsl}
                  placeholder="如 5"
                  onChange={(e) => setCapLsl(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验项（itemName）
                <input
                  className={`${inputClass} w-32`}
                  value={capItemName}
                  placeholder="如 Size"
                  onChange={(e) => setCapItemName(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                子组容量 n
                <select
                  className={`${inputClass} w-24`}
                  value={capSubgroup}
                  onChange={(e) => {
                    setCapSubgroup(e.target.value)
                    setCapData(null)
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
                  setCapData(null)
                  void loadCap()
                }}
              >
                计算
              </Button>
            </div>

            {capLoading && !capData && <Skeleton className="h-24 w-full" />}
            {capData && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="样本数 n" value={String(capData.n)} />
                  <StatCell label="总均值" value={formatMetric(capData.mean)} />
                  <StatCell label="平均极差 R̄" value={formatMetric(capData.rBar)} />
                  <StatCell label="组内 σ（WITHIN）" value={formatMetric(capData.sigmaWithin)} />
                  <StatCell label="总 σ（OVERALL）" value={formatMetric(capData.sigmaOverall)} />
                  <StatCell label="选用 σ" value={capData.sigmaUsedForCap ?? "-"} />
                  <StatCell label="超出规格数" value={formatQty(capData.outOfSpecCount)} />
                  <StatCell label="超出规格占比" value={formatQty(capData.outOfSpecPercents)} />
                </div>

                <div className="space-y-2">
                  <Text size="base" className="font-medium">
                    短期过程能力（组内 σ）与长期过程性能（总 σ）
                  </Text>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>指标</Table.HeaderCell>
                        <Table.HeaderCell>值</Table.HeaderCell>
                        <Table.HeaderCell>含义</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      <Table.Row>
                        <Table.Cell>Cp</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cp)}</Table.Cell>
                        <Table.Cell>组内 σ 规格跨度能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpk</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpk)}</Table.Cell>
                        <Table.Cell>组内 σ 偏向能力（min(Cpu,Cpl)）</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpu</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpu)}</Table.Cell>
                        <Table.Cell>上限能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Cpl</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Cpl)}</Table.Cell>
                        <Table.Cell>下限能力</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Pp</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Pp)}</Table.Cell>
                        <Table.Cell>总 σ 规格跨度性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppk</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppk)}</Table.Cell>
                        <Table.Cell>总 σ 偏向性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppu</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppu)}</Table.Cell>
                        <Table.Cell>上限性能</Table.Cell>
                      </Table.Row>
                      <Table.Row>
                        <Table.Cell>Ppl</Table.Cell>
                        <Table.Cell>{formatMetric(capData.Ppl)}</Table.Cell>
                        <Table.Cell>下限性能</Table.Cell>
                      </Table.Row>
                    </Table.Body>
                  </Table>
                </div>

                <Text size="small" className="text-ui-fg-subtle">
                  USL={formatMetric(capData.usl)} / LSL={formatMetric(capData.lsl)}；检验项=
                  {capData.itemName ?? "-"}；标准={capData.standard ?? "-"}；子组数=
                  {capData.groupCount ?? "-"}；子组容量={capData.subgroupSize ?? "-"}
                </Text>
              </div>
            )}
            {!capLoading && !capData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「计算」加载
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "judge" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                检验类型
                <select
                  className={`${inputClass} w-32`}
                  value={jdInspectionType}
                  onChange={(e) => setJdInspectionType(e.target.value)}
                >
                  {INSPECTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {INSPECTION_TYPE_LABEL[type] ?? type}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                产品 ID（必填）
                <input
                  className={`${inputClass} w-40`}
                  value={jdProduct}
                  placeholder="productId"
                  onChange={(e) => setJdProduct(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                工厂/车间（facilityId）
                <input
                  className={`${inputClass} w-32`}
                  value={jdFacility}
                  placeholder="可空"
                  onChange={(e) => setJdFacility(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                AQL
                <select
                  className={`${inputClass} w-24`}
                  value={jdAql}
                  onChange={(e) => setJdAql(e.target.value)}
                >
                  {AQL_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                批量 lotSize
                <input
                  className={`${inputClass} w-28`}
                  value={jdLotSize}
                  onChange={(e) => setJdLotSize(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                不合格数 defectQty
                <input
                  className={`${inputClass} w-28`}
                  value={jdDefectQty}
                  onChange={(e) => setJdDefectQty(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                批次号 lotId（可选）
                <input
                  className={`${inputClass} w-32`}
                  value={jdRemarks}
                  placeholder="备注/批次"
                  onChange={(e) => setJdRemarks(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                <Switch
                  size="small"
                  checked={jdAproveReduced}
                  onCheckedChange={(checked: boolean) => setJdAproveReduced(checked)}
                />
                负责部门批准转放宽
              </label>
              <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                <Switch
                  size="small"
                  checked={jdRestart}
                  onCheckedChange={(checked: boolean) => setJdRestart(checked)}
                />
                暂停检验后从加严重启
              </label>
              <Button variant="secondary" size="small" onClick={loadJudge}>
                执行判定
              </Button>
              <Button variant="secondary" size="small" onClick={loadJudgeList}>
                查判定记录
              </Button>
            </div>

            {jdLoading && <Skeleton className="h-24 w-full" />}

            {jdResult && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading level="h3">批次判定结果</Heading>
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-1 text-xs ${
                      jdResult.accepted
                        ? "bg-ui-bg-success text-ui-fg-on-color"
                        : "bg-ui-bg-error text-ui-fg-on-color"
                    }`}
                  >
                    {jdResult.accepted ? "接收批（ACCEPT）" : "不接收批（REJECT）"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="样品量字码" value={jdResult.judgement?.sampleSizeCode ?? "-"} />
                  <StatCell label="样本量 sampleQty" value={formatQty(jdResult.judgement?.sampleQty)} />
                  <StatCell label="Ac" value={formatQty(jdResult.judgement?.ac)} />
                  <StatCell label="Re" value={formatQty(jdResult.judgement?.re)} />
                  <StatCell label="判定等级 severity" value={jdResult.judgement?.severity ?? "-"} />
                  <StatCell label="下一严格度" value={jdResult.judgement?.nextSeverity ?? "-"} />
                  <StatCell label="转移得分" value={formatQty(jdResult.judgement?.tronsferScore)} />
                  <StatCell
                    label="当前严格度（状态回放）"
                    value={jdResult.state?.severity ?? "-"}
                  />
                  <StatCell
                    label="状态转移得分"
                    value={formatQty(jdResult.state?.tronsferScore)}
                  />
                  <StatCell
                    label="5 批窗口不接收"
                    value={`${jdResult.state?.rejectsInWindow5 ?? "-"} / ${jdResult.state?.window5Size ?? "-"}`}
                  />
                  <StatCell
                    label="加严连续接收/不接收"
                    value={`${jdResult.state?.tightAccepts ?? "-"} / ${jdResult.state?.tightRejects ?? "-"}`}
                  />
                  <StatCell
                    label="可转放宽"
                    value={
                      jdResult.state?.redusedReady !== undefined
                        ? jdResult.state.redusedReady
                          ? "是"
                          : "否"
                        : "-"
                    }
                  />
                </div>

                <div className="space-y-1 rounded-md border border-ui-border-base px-4 py-3">
                  <Text size="small" className="text-ui-fg-subtle">
                    转移/判定原因
                  </Text>
                  <Text size="base">{jdResult.reason ?? "-"}</Text>
                  <Text size="small" className="text-ui-fg-subtle">
                    判定单号 {jdResult.judgement?.judgeNo ?? jdResult.judgement?.judgeId ?? "-"}
                    {" "}判定时间 {formatDateTime(jdResult.judgement?.judgedTs)} 判定人{" "}
                    {jdResult.judgement?.judgedBy ?? "-"} 严格度窗口批数{" "}
                    {jdResult.state?.judgedLots ?? "-"}
                  </Text>
                </div>
              </div>
            )}

            {jdList && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Text size="base" className="font-medium">
                    判定记录回放（{jdList.productId} / AQL {jdList.aql} / {jdList.inspectionType}）
                  </Text>
                  <span className="text-xs text-ui-fg-subtle">
                    共 {jdList.total} 批；当前严格度={jdList.state?.severity ?? "-"}；转移得分=
                    {formatQty(jdList.state?.tronsferScore)}
                  </span>
                </div>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>判定单号</Table.HeaderCell>
                      <Table.HeaderCell>批量</Table.HeaderCell>
                      <Table.HeaderCell>样本量</Table.HeaderCell>
                      <Table.HeaderCell>Ac/Re</Table.HeaderCell>
                      <Table.HeaderCell>不合格数</Table.HeaderCell>
                      <Table.HeaderCell>判定</Table.HeaderCell>
                      <Table.HeaderCell>严格度</Table.HeaderCell>
                      <Table.HeaderCell>下一严格度</Table.HeaderCell>
                      <Table.HeaderCell>转移得分</Table.HeaderCell>
                      <Table.HeaderCell>原因</Table.HeaderCell>
                      <Table.HeaderCell>判定时间</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {(jdList.judments ?? []).map((row) => (
                      <Table.Row key={row.judgeId}>
                        <Table.Cell className="font-mono text-xs">
                          {row.judgeNo ?? row.judgeId}
                        </Table.Cell>
                        <Table.Cell>{formatQty(row.lotSize)}</Table.Cell>
                        <Table.Cell>
                          {row.sampleSizeCode ?? "-"}/{formatQty(row.sampleQty)}
                        </Table.Cell>
                        <Table.Cell>
                          {formatQty(row.ac)}/{formatQty(row.re)}
                        </Table.Cell>
                        <Table.Cell>{formatQty(row.defectQty)}</Table.Cell>
                        <Table.Cell>
                          {row.verdict === "ACCEPT" ? "接收" : row.verdict === "REJECT" ? "不接收" : row.verdict ?? "-"}
                        </Table.Cell>
                        <Table.Cell>{row.severity ?? "-"}</Table.Cell>
                        <Table.Cell>{row.nextSeverity ?? "-"}</Table.Cell>
                        <Table.Cell>{formatQty(row.tronsferScore)}</Table.Cell>
                        <Table.Cell className="max-w-64 truncate text-xs" title={row.reason ?? ""}>
                          {row.reason ?? "-"}
                        </Table.Cell>
                        <Table.Cell className="text-xs">{formatDateTime(row.judgedTs)}</Table.Cell>
                      </Table.Row>
                    ))}
                    {(jdList.judments ?? []).length === 0 && (
                      <Table.Row>
                        <td colSpan={11} className="px-4 py-3 text-sm text-ui-fg-subtle">
                          暂无判定记录
                        </td>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table>
              </div>
            )}
            {!jdLoading && !jdResult && !jdList && (
              <Text size="small" className="text-ui-fg-subtle">
                填产品 ID + AQL + 批量 + 不合格数后点击「执行判定」（应用 AQL 加严/放宽转移规则）。
              </Text>
            )}
          </div>
        </Container>
      )}

      {tab === "aql" && (
        <Container className="p-0">
          <div className="space-y-4 px-6 py-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                批量 lotSize
                <input
                  className={`${inputClass} w-32`}
                  value={aqlLotSize}
                  onChange={(e) => setAqlLotSize(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                AQL
                <select
                  className={`${inputClass} w-24`}
                  value={aqlValue}
                  onChange={(e) => setAqlValue(e.target.value)}
                >
                  {AQL_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                检验严格度
                <select
                  className={`${inputClass} w-32`}
                  value={aqlSeverity}
                  onChange={(e) => setAqlSeverity(e.target.value)}
                >
                  {Object.entries(AQL_SEVERITY_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  setAqlData(null)
                  void loadAql()
                }}
              >
                查表
              </Button>
            </div>

            {aqlLoading && !aqlData && <Skeleton className="h-24 w-full" />}
            {aqlData && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <StatCell label="批量" value={formatQty(aqlData.lotSize)} />
                  <StatCell label="AQL" value={String(aqlData.aql)} />
                  <StatCell label="严格度" value={aqlData.severity ?? "-"} />
                  <StatCell label="样品量字码" value={aqlData.plan?.sampleSizeCode ?? "-"} />
                  <StatCell label="样本量" value={formatQty(aqlData.plan?.sampleQty)} />
                  <StatCell
                    label="Ac / Re"
                    value={`${aqlData.plan?.ac ?? "-"} / ${aqlData.plan?.re ?? "-"}`}
                  />
                </div>
                <Text size="small" className="text-ui-fg-subtle">
                  标准={aqlData.standard ?? "-"}；批量区间上限={formatQty(aqlData.plan?.lotMax)}
                </Text>
              </div>
            )}
            {!aqlLoading && !aqlData && (
              <Text size="small" className="text-ui-fg-subtle">
                暂无数据，点击「查表」加载
              </Text>
            )}
          </div>
        </Container>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "QC 质量分析",
  icon: ChartBar,
})

export default QcPage
