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
  formatDateTime,
  getEfficiencyOverview,
  getEfficiencyStation,
  type EfficiencyOverviewData,
  type EfficiencyStationData,
} from "../../components/mes/shared"

/**
 * 工效分析 Admin 页（追赶3，订阅版 v1 内容）：
 * - 总览：按操作员/班组两个维度聚合工时与停机分钟；
 * - 工位明细：单工单按工序聚合实际工时 + IEC 标准工时效率对比 + 按日效率折线（SVG）。
 * 数据全部来自 OFBiz carpaiEfficiency*（/admin/mes/efficiency/* 代理），错误码透传。
 */
type Tab = "overview" | "station"

const inputClass =
  "rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"

function kpiClass(tone?: string): string {
  if (tone === "ok") return "bg-emerald-50 text-emerald-700"
  if (tone === "warn") return "bg-amber-50 text-amber-700"
  if (tone === "danger") return "bg-rose-50 text-rose-700"
  if (tone === "info") return "bg-sky-50 text-sky-700"
  return "bg-gray-50 text-gray-700"
}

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
  return (
    <div className={`rounded-md p-3 ${kpiClass(tone)}`}>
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

export function EfficiencyPage() {
  const [tab, setTab] = useState<Tab>("overview")
  const [facility, setFacility] = useState("")
  const [appliedFacility, setAppliedFacility] = useState("")

  const [overview, setOverview] = useState<EfficiencyOverviewData | null>(null)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)

  const [workEffortId, setWorkEffortId] = useState("")
  const [station, setStation] = useState<EfficiencyStationData | null>(null)
  const [stationError, setStationError] = useState<string | null>(null)
  const [stationLoading, setStationLoading] = useState(false)

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true)
    setOverviewError(null)
    try {
      setOverview(
        await getEfficiencyOverview({ facilityId: appliedFacility || undefined })
      )
    } catch (error) {
      setOverviewError(error instanceof Error ? error.message : String(error))
    } finally {
      setOverviewLoading(false)
    }
  }, [appliedFacility])

  const loadStation = useCallback(async () => {
    if (!workEffortId.trim()) {
      setStationError("请输入 workEffortId 后查询")
      setStation(null)
      return
    }
    setStationLoading(true)
    setStationError(null)
    try {
      setStation(await getEfficiencyStation(workEffortId.trim()))
    } catch (error) {
      setStationError(error instanceof Error ? error.message : String(error))
      setStation(null)
    } finally {
      setStationLoading(false)
    }
  }, [workEffortId])

  useEffect(() => {
    if (tab === "overview" && overview === null && !overviewLoading) {
      void loadOverview()
    }
  }, [tab, overview, overviewLoading, loadOverview])

  const applyFilters = () => {
    setAppliedFacility(facility.trim())
    setOverview(null)
  }

  const maxDailyEff = station?.daily.length
    ? Math.max(...station.daily.map((d) => d.efficiencyPct ?? 0), 1)
    : 1

  return (
    <Container className="p-4">
      <div className="mb-4 flex items-center justify-between">
        <Heading level="h1">工效分析</Heading>
        <div className="flex items-center gap-2">
          <input
            className={inputClass}
            value={facility}
            onChange={(e) => setFacility(e.target.value)}
            placeholder="facilityId 过滤"
          />
          <Button size="small" variant="secondary" onClick={applyFilters}>
            应用
          </Button>
          <Button
            size="small"
            variant="secondary"
            onClick={() => {
              void loadOverview()
              if (tab === "station" && workEffortId.trim()) void loadStation()
            }}
          >
            刷新
          </Button>
        </div>
      </div>

      <Text size="small" className="mb-4 text-gray-500">
        工位/操作员/班组工时与标准工时效率对比（数据源：TIME 工时回报 + IEC 标准工时；订阅版 v1）
      </Text>

      <div className="mb-4 flex items-center gap-2">
        {(["overview", "station"] as Tab[]).map((t) => (
          <Button
            key={t}
            size="small"
            variant={tab === t ? "primary" : "secondary"}
            onClick={() => setTab(t)}
          >
            {t === "overview" ? "工效总览" : "工位工效明细"}
          </Button>
        ))}
      </div>

      {tab === "overview" &&
        (overviewLoading && !overview ? (
          <Skeleton className="h-64 w-full" />
        ) : overviewError ? (
          <Alert>{overviewError}</Alert>
        ) : overview && overview.reportCount === 0 ? (
          <Alert>暂无 TIME 工时回报</Alert>
        ) : overview ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Kpi title="总实际工时" value={overview.laborHoursTotal.toFixed(1)} unit="h" tone="info" />
              <Kpi title="总机时" value={overview.machineHoursTotal.toFixed(1)} unit="h" />
              <Kpi title="回报条数" value={String(overview.reportCount)} />
              <Kpi title="覆盖工单数" value={String(overview.workOrderCount)} />
              <Kpi
                title="停机分钟"
                value={overview.downtimeMinutes.toFixed(0)}
                unit="min"
                tone={overview.downtimeMinutes > 0 ? "warn" : "ok"}
              />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <Heading level="h3" className="mb-2">
                  按操作员
                </Heading>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>操作员</Table.HeaderCell>
                      <Table.HeaderCell>工时(h)</Table.HeaderCell>
                      <Table.HeaderCell>回报数</Table.HeaderCell>
                      <Table.HeaderCell>工单数</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {overview.byParty.map((p) => (
                      <Table.Row key={p.partyId}>
                        <Table.Cell>{p.partyId}</Table.Cell>
                        <Table.Cell>{p.laborHours.toFixed(2)}</Table.Cell>
                        <Table.Cell>{p.reportCount}</Table.Cell>
                        <Table.Cell>{p.workOrderCount}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
              <div>
                <Heading level="h3" className="mb-2">
                  按班组（排班）
                </Heading>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>班组</Table.HeaderCell>
                      <Table.HeaderCell>工时(h)</Table.HeaderCell>
                      <Table.HeaderCell>回报数</Table.HeaderCell>
                      <Table.HeaderCell>工单数</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {overview.byShift.map((s) => (
                      <Table.Row key={s.shiftId}>
                        <Table.Cell>{s.shiftId}</Table.Cell>
                        <Table.Cell>{s.laborHours.toFixed(2)}</Table.Cell>
                        <Table.Cell>{s.reportCount}</Table.Cell>
                        <Table.Cell>{s.workOrderCount}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            </div>
          </div>
        ) : null)}

      {tab === "station" && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <input
              className={`${inputClass} w-72`}
              value={workEffortId}
              onChange={(e) => setWorkEffortId(e.target.value)}
              placeholder="workEffortId（工单 ID）"
              onKeyDown={(e) => {
                if (e.key === "Enter") void loadStation()
              }}
            />
            <Button
              size="small"
              variant="primary"
              disabled={stationLoading}
              onClick={() => void loadStation()}
            >
              查询
            </Button>
          </div>

          {stationLoading && !station ? (
            <Skeleton className="h-64 w-full" />
          ) : stationError ? (
            <Alert>{stationError}</Alert>
          ) : station &&
            station.operations.length === 0 &&
            station.daily.length === 0 ? (
            <Alert>该工单暂无 TIME 工时回报</Alert>
          ) : station ? (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
                <Kpi title="工单" value={station.woId ?? station.workEffortId} />
                <Kpi title="合格量" value={String(station.goodQtyTotal)} />
                <Kpi title="实际工时" value={station.laborHoursTotal.toFixed(2)} unit="h" tone="info" />
                <Kpi
                  title="标准工时"
                  value={
                    station.stdTotalHours === null || station.stdTotalHours === undefined
                      ? "—"
                      : station.stdTotalHours.toFixed(2)
                  }
                  unit="h"
                />
                <Kpi
                  title="综合效率"
                  value={
                    station.efficiencyPct === null || station.efficiencyPct === undefined
                      ? "—"
                      : `${station.efficiencyPct.toFixed(2)}%`
                  }
                  tone={
                    (station.efficiencyPct ?? 0) >= 90
                      ? "ok"
                      : (station.efficiencyPct ?? 0) >= 70
                        ? "info"
                        : "warn"
                  }
                />
                <Kpi
                  title="停机"
                  value={station.downtimeMinutes.toFixed(0)}
                  unit="min"
                  tone={station.downtimeMinutes > 0 ? "warn" : "ok"}
                />
              </div>

              {!station.hasStdRoute && (
                <Text size="small" className="text-amber-600">
                  该产品暂无 IEC ACTIVE 标准工时，效率不可计算（先建标准工时才能对比）。
                </Text>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <Heading level="h3" className="mb-2">
                    按工序（实际 vs 标准）
                  </Heading>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>工序</Table.HeaderCell>
                        <Table.HeaderCell>名称</Table.HeaderCell>
                        <Table.HeaderCell>实际(h)</Table.HeaderCell>
                        <Table.HeaderCell>标准(h)</Table.HeaderCell>
                        <Table.HeaderCell>效率</Table.HeaderCell>
                        <Table.HeaderCell>人数</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {station.operations.map((op) => (
                        <Table.Row key={op.opSeqId}>
                          <Table.Cell>{op.opSeqId}</Table.Cell>
                          <Table.Cell>{op.operationName ?? "—"}</Table.Cell>
                          <Table.Cell>{op.laborHours.toFixed(2)}</Table.Cell>
                          <Table.Cell>
                            {op.stdTotalHours === null || op.stdTotalHours === undefined
                              ? "—"
                              : op.stdTotalHours.toFixed(2)}
                          </Table.Cell>
                          <Table.Cell>
                            {op.efficiencyPct === null || op.efficiencyPct === undefined
                              ? "—"
                              : `${op.efficiencyPct.toFixed(2)}%`}
                          </Table.Cell>
                          <Table.Cell>{op.operatorCount}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
                <div>
                  <Heading level="h3" className="mb-2">
                    按日效率曲线
                  </Heading>
                  {station.daily.length === 0 ? (
                    <Text size="small" className="text-gray-400">
                      暂无按日数据
                    </Text>
                  ) : (
                    <svg
                      viewBox="0 0 480 180"
                      className="h-44 w-full rounded-md border border-gray-200 bg-white"
                    >
                      {station.daily.map((d, i) => {
                        const step =
                          station.daily.length > 1 ? 440 / (station.daily.length - 1) : 0
                        const x = 20 + i * step
                        const pct = d.efficiencyPct ?? 0
                        const y = 150 - (pct / maxDailyEff) * 120
                        return (
                          <g key={d.day}>
                            {i > 0 && (
                              <line
                                x1={20 + (i - 1) * step}
                                y1={
                                  150 -
                                  ((station.daily[i - 1].efficiencyPct ?? 0) / maxDailyEff) * 120
                                }
                                x2={x}
                                y2={y}
                                stroke="#0284c7"
                                strokeWidth={1.5}
                              />
                            )}
                            <circle cx={x} cy={y} r={3} fill="#0284c7" />
                            <text x={x} y={168} textAnchor="middle" fontSize={9} fill="#64748b">
                              {d.day.slice(5)}
                            </text>
                            <text x={x} y={y - 8} textAnchor="middle" fontSize={9} fill="#0f172a">
                              {pct ? `${pct.toFixed(0)}%` : "—"}
                            </text>
                          </g>
                        )
                      })}
                    </svg>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "工效分析",
  icon: ChartBar,
})

export default EfficiencyPage