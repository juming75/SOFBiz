"use client"

import { useCallback, useEffect, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ChartBar } from "@medusajs/icons"
import {
  Alert,
  Button,
  Container,
  Heading,
  Skeleton,
  Table,
  Text,
} from "@medusajs/ui"
import {
  getReportCost,
  getReportEfficiency,
  getReportQuality,
  type ReportCostData,
  type ReportEfficiencyData,
  type ReportQualityData,
} from "../../components/mes/shared"

/**
 * 高级报表 v1 Admin 页（追赶2）：三张固定模板（不做设计器）。
 * - 效率：工单级工时/产出/效率（IEC 标准工时对齐）
 * - 质量：一次合格率 FPY/缺陷帕累托（SVG 柱+累计线）/检验类型分布
 * - 成本：材料消耗台账按产品汇总
 * 数据来自 OFBiz carpaiReport*（/admin/mes/reports/* 代理）。
 */
type Tab = "efficiency" | "quality" | "cost"

const inputClass =
  "rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"

function Kpi({
  title,
  value,
  unit,
  tone,
}: {
  title: string
  value: string
  unit?: string
  tone?: string
}) {
  const cls =
    tone === "ok"
      ? "bg-emerald-50 text-emerald-700"
      : tone === "warn"
        ? "bg-amber-50 text-amber-700"
        : tone === "danger"
          ? "bg-rose-50 text-rose-700"
          : tone === "info"
            ? "bg-sky-50 text-sky-700"
            : "bg-gray-50 text-gray-700"
  return (
    <div className={`rounded-md p-3 ${cls}`}>
      <Text size="small" className="opacity-80">
        {title}
      </Text>
      <div className="mt-1 text-lg font-semibold">
        {value}
        {unit ? <span className="ml-1 text-xs font-normal">{unit}</span> : null}
      </div>
    </div>
  )
}

function pctText(v?: number | null): string {
  return v === null || v === undefined ? "—" : `${v.toFixed(2)}%`
}

export function ReportsPage() {
  const [tab, setTab] = useState<Tab>("efficiency")
  const [facility, setFacility] = useState("")
  const [appliedFacility, setAppliedFacility] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")

  const [eff, setEff] = useState<ReportEfficiencyData | null>(null)
  const [effError, setEffError] = useState<string | null>(null)
  const [effLoading, setEffLoading] = useState(false)
  const [qual, setQual] = useState<ReportQualityData | null>(null)
  const [qualError, setQualError] = useState<string | null>(null)
  const [qualLoading, setQualLoading] = useState(false)
  const [cost, setCost] = useState<ReportCostData | null>(null)
  const [costError, setCostError] = useState<string | null>(null)
  const [costLoading, setCostLoading] = useState(false)

  const filters = {
    dateFrom: dateFrom.trim() || undefined,
    dateTo: dateTo.trim() || undefined,
    facilityId: appliedFacility || undefined,
  }

  const loadEff = useCallback(async () => {
    setEffLoading(true)
    setEffError(null)
    try {
      setEff(await getReportEfficiency(filters))
    } catch (error) {
      setEffError(error instanceof Error ? error.message : String(error))
    } finally {
      setEffLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFacility, dateFrom, dateTo])

  const loadQual = useCallback(async () => {
    setQualLoading(true)
    setQualError(null)
    try {
      setQual(await getReportQuality(filters))
    } catch (error) {
      setQualError(error instanceof Error ? error.message : String(error))
    } finally {
      setQualLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFacility, dateFrom, dateTo])

  const loadCost = useCallback(async () => {
    setCostLoading(true)
    setCostError(null)
    try {
      setCost(await getReportCost(filters))
    } catch (error) {
      setCostError(error instanceof Error ? error.message : String(error))
    } finally {
      setCostLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFacility, dateFrom, dateTo])

  // 切 tab 懒加载对应模板
  useEffect(() => {
    if (tab === "efficiency" && eff === null && !effLoading) void loadEff()
    if (tab === "quality" && qual === null && !qualLoading) void loadQual()
    if (tab === "cost" && cost === null && !costLoading) void loadCost()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  const applyFilters = () => {
    setAppliedFacility(facility.trim())
    setEff(null)
    setQual(null)
    setCost(null)
  }

  const paretoMax = qual?.defectPareto.length
    ? Math.max(...qual.defectPareto.map((d) => d.count), 1)
    : 1
  const paretoXs = qual
    ? qual.defectPareto.map(
        (_d, i) =>
          40 + (qual.defectPareto.length > 1 ? (400 * i) / (qual.defectPareto.length - 1) : 0)
      )
    : []

  return (
    <Container className="p-4">
      <div className="mb-4 flex items-center justify-between">
        <Heading level="h1">高级报表 v1</Heading>
        <div className="flex items-center gap-2">
          <input
            className={inputClass}
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            placeholder="dateFrom（2026-12-01 00:00:00）"
          />
          <input
            className={inputClass}
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            placeholder="dateTo（2026-12-31 23:59:59）"
          />
          <input
            className={inputClass}
            value={facility}
            onChange={(e) => setFacility(e.target.value)}
            placeholder="facilityId 过滤"
          />
          <Button size="small" variant="secondary" onClick={applyFilters}>
            应用
          </Button>
        </div>
      </div>

      <Text size="small" className="mb-4 text-gray-500">
        三张固定模板：效率 / 质量 / 成本（固定口径聚合，非设计器）
      </Text>

      <div className="mb-4 flex items-center gap-2">
        {(["efficiency", "quality", "cost"] as Tab[]).map((t) => (
          <Button
            key={t}
            size="small"
            variant={tab === t ? "primary" : "secondary"}
            onClick={() => setTab(t)}
          >
            {t === "efficiency" ? "效率报表" : t === "quality" ? "质量报表" : "成本报表"}
          </Button>
        ))}
      </div>

      {tab === "efficiency" &&
        (effLoading && !eff ? (
          <Skeleton className="h-64 w-full" />
        ) : effError ? (
          <Alert>{effError}</Alert>
        ) : eff && eff.rows.length === 0 ? (
          <Alert>无符合条件的效率数据</Alert>
        ) : eff ? (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <Kpi title="总实际工时" value={eff.summary.laborHoursTotal.toFixed(1)} unit="h" tone="info" />
              <Kpi title="总合格量" value={String(eff.summary.goodQtyTotal)} />
              <Kpi
                title="单位合格量工时"
                value={
                  eff.summary.unitLaborHoursHint === null ||
                  eff.summary.unitLaborHoursHint === undefined
                    ? "—"
                    : eff.summary.unitLaborHoursHint.toFixed(4)
                }
                unit="h/件"
              />
            </div>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>工单</Table.HeaderCell>
                  <Table.HeaderCell>产品</Table.HeaderCell>
                  <Table.HeaderCell>状态</Table.HeaderCell>
                  <Table.HeaderCell>合格量</Table.HeaderCell>
                  <Table.HeaderCell>废品</Table.HeaderCell>
                  <Table.HeaderCell>实际(h)</Table.HeaderCell>
                  <Table.HeaderCell>标准(h)</Table.HeaderCell>
                  <Table.HeaderCell>效率</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {eff.rows.map((r) => (
                  <Table.Row key={r.workEffortId}>
                    <Table.Cell>{r.woId ?? r.workEffortId}</Table.Cell>
                    <Table.Cell>{r.productId ?? "—"}</Table.Cell>
                    <Table.Cell>{r.mesStatus ?? "—"}</Table.Cell>
                    <Table.Cell>{String(r.goodQty)}</Table.Cell>
                    <Table.Cell>{String(r.scrapQty ?? 0)}</Table.Cell>
                    <Table.Cell>{r.laborHours.toFixed(2)}</Table.Cell>
                    <Table.Cell>
                      {r.stdHours === null || r.stdHours === undefined ? "—" : r.stdHours.toFixed(2)}
                    </Table.Cell>
                    <Table.Cell>{pctText(r.efficiencyPct)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        ) : null)}

      {tab === "quality" &&
        (qualLoading && !qual ? (
          <Skeleton className="h-64 w-full" />
        ) : qualError ? (
          <Alert>{qualError}</Alert>
        ) : qual && qual.total === 0 ? (
          <Alert>无 QUALITY 质量回报</Alert>
        ) : qual ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Kpi title="回报总数" value={String(qual.total)} />
              <Kpi title="PASS" value={String(qual.passCount)} tone="ok" />
              <Kpi title="FAIL" value={String(qual.failCount)} tone="danger" />
              <Kpi title="REWORK" value={String(qual.reworkCount)} tone="warn" />
              <Kpi
                title="一次合格率 FPY"
                value={pctText(qual.firstPassYieldPct)}
                tone={
                  (qual.firstPassYieldPct ?? 0) >= 95
                    ? "ok"
                    : (qual.firstPassYieldPct ?? 0) >= 85
                      ? "info"
                      : "warn"
                }
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <Heading level="h3" className="mb-2">
                  缺陷帕累托（柱=次数，线=累计%）
                </Heading>
                {qual.defectPareto.length === 0 ? (
                  <Text size="small" className="text-gray-400">
                    无缺陷记录
                  </Text>
                ) : (
                  <svg
                    viewBox="0 0 480 180"
                    className="h-48 w-full rounded-md border border-gray-200 bg-white"
                  >
                    {qual.defectPareto.map((d, i) => {
                      const h = (d.count / paretoMax) * 120
                      const x = paretoXs[i]
                      return (
                        <g key={d.defectCode}>
                          <rect
                            x={x - 8}
                            y={150 - h}
                            width={16}
                            height={h}
                            fill="#e11d48"
                            opacity={0.75}
                          />
                          <text x={x} y={168} textAnchor="middle" fontSize={9} fill="#64748b">
                            {d.defectCode}
                          </text>
                        </g>
                      )
                    })}
                    {qual.defectPareto.map((d, i) =>
                      i > 0 ? (
                        <line
                          key={`cum-${i}`}
                          x1={paretoXs[i - 1]}
                          y1={150 - ((qual.defectPareto[i - 1].cumulativePct ?? 0) / 100) * 120}
                          x2={paretoXs[i]}
                          y2={150 - ((d.cumulativePct ?? 0) / 100) * 120}
                          stroke="#0284c7"
                          strokeWidth={1.5}
                        />
                      ) : null
                    )}
                  </svg>
                )}
              </div>
              <div>
                <Heading level="h3" className="mb-2">
                  缺陷明细
                </Heading>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>缺陷码</Table.HeaderCell>
                      <Table.HeaderCell>次数</Table.HeaderCell>
                      <Table.HeaderCell>累计%</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {qual.defectPareto.map((d) => (
                      <Table.Row key={d.defectCode}>
                        <Table.Cell>{d.defectCode}</Table.Cell>
                        <Table.Cell>{d.count}</Table.Cell>
                        <Table.Cell>{pctText(d.cumulativePct)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
                <Heading level="h3" className="mb-2 mt-4">
                  检验类型分布
                </Heading>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>类型</Table.HeaderCell>
                      <Table.HeaderCell>次数</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {Object.entries(qual.byInspectionType).map(([k, v]) => (
                      <Table.Row key={k}>
                        <Table.Cell>{k}</Table.Cell>
                        <Table.Cell>{v}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            </div>
          </div>
        ) : null)}

      {tab === "cost" &&
        (costLoading && !cost ? (
          <Skeleton className="h-64 w-full" />
        ) : costError ? (
          <Alert>{costError}</Alert>
        ) : cost && cost.rows.length === 0 ? (
          <Alert>无材料消耗台账</Alert>
        ) : cost ? (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Kpi title="消耗台账条数" value={String(cost.consumptionCount)} />
              <Kpi title="消耗总量" value={cost.totalQuantity.toFixed(2)} />
            </div>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>产品</Table.HeaderCell>
                  <Table.HeaderCell>消耗量</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {cost.rows.map((r) => (
                  <Table.Row key={r.productId}>
                    <Table.Cell>{r.productId}</Table.Cell>
                    <Table.Cell>{r.quantity.toFixed(2)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        ) : null)}
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "高级报表",
  icon: ChartBar,
})

export default ReportsPage