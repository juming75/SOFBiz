"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Calendar } from "@medusajs/icons"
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
  getSchedulePlans,
  getSchedulePlanDetail,
  transitionSchedulePlan,
  getEfficiencyStation,
  type SchedulePlanRow,
  type SchedulePlanOpDetail,
  type SchedulePlanList,
  type SchedulePlanDetail,
  type EfficiencyStationData,
  formatDateTime,
  formatQty,
} from "../../components/mes/shared"

/**
 * APS 排程甘特图 Admin 页：
 * - 方案列表：选择已落库的排程方案（DRAFT/PUBLISHED/ARCHIVED）；
 * - 甘特图：消费 plannedStartAt/plannedEndAt 渲染连续时间甘特（工序条按工位泳道排列）；
 * - 状态流转：DRAFT→PUBLISHED→ARCHIVED 按钮，非法流转透传错误。
 */

type PlanStatus = "PS_PLAN_DRAFT" | "PS_PLAN_PUBLISHED" | "PS_PLAN_ARCHIVED"

const statusLabel: Record<string, string> = {
  PS_PLAN_DRAFT: "草稿",
  PS_PLAN_PUBLISHED: "已发布",
  PS_PLAN_ARCHIVED: "已归档",
}

const statusTone: Record<string, string> = {
  PS_PLAN_DRAFT: "bg-gray-100 text-gray-700",
  PS_PLAN_PUBLISHED: "bg-emerald-50 text-emerald-700",
  PS_PLAN_ARCHIVED: "bg-amber-50 text-amber-700",
}

const resourceColor: Record<string, string> = {
  MACHINE: "bg-sky-400",
  MANUAL: "bg-violet-400",
  HYBRID: "bg-teal-400",
}

/** 从 ISO 字符串解析出毫秒时间戳，无效返回 null。 */
function parseTs(value?: string | null): number | null {
  if (!value) return null
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? null : t
}

/** 把时间戳格式化为 MM-DD HH:mm。 */
function fmtShort(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  return `${mm}-${dd} ${hh}:${mi}`
}

/** 下钻面板里的统计卡片。 */
function DrillStat({
  label,
  value,
  tone,
  mono,
}: {
  label: string
  value: string
  tone?: "ok" | "warn" | "danger" | "muted"
  mono?: boolean
}) {
  const toneClass =
    tone === "ok"
      ? "bg-emerald-50 text-emerald-700"
      : tone === "warn"
        ? "bg-amber-50 text-amber-700"
        : tone === "danger"
          ? "bg-rose-50 text-rose-700"
          : "bg-white text-gray-700"
  return (
    <div className={`rounded-md p-3 ${toneClass}`}>
      <Text size="small" className="opacity-80">
        {label}
      </Text>
      <div className={`mt-1 text-base font-semibold ${mono ? "font-mono text-sm" : ""}`}>{value}</div>
    </div>
  )
}

interface GanttBar {
  detail: SchedulePlanOpDetail
  startTs: number
  endTs: number
}

const SchedulingApsPage = () => {
  const [plans, setPlans] = useState<SchedulePlanList | null>(null)
  const [plansLoading, setPlansLoading] = useState(false)
  const [plansError, setPlansError] = useState<string | null>(null)

  const [selectedPlanId, setSelectedPlanId] = useState<string>("")
  const [detail, setDetail] = useState<SchedulePlanDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [transitionMsg, setTransitionMsg] = useState<string | null>(null)
  const [transitionSaving, setTransitionSaving] = useState(false)

  // 甘特条点击下钻：选中工单（workEffortId）后拉取工单进度/工时/工序明细
  const [drillWo, setDrillWo] = useState<{ workEffortId: string; label: string } | null>(null)
  const [drillData, setDrillData] = useState<EfficiencyStationData | null>(null)
  const [drillLoading, setDrillLoading] = useState(false)
  const [drillError, setDrillError] = useState<string | null>(null)

  const loadDrill = useCallback(
    async (workEffortId: string, label: string) => {
      setDrillWo({ workEffortId, label })
      setDrillLoading(true)
      setDrillError(null)
      setDrillData(null)
      try {
        setDrillData(await getEfficiencyStation(workEffortId))
      } catch (e) {
        setDrillError(e instanceof Error ? e.message : String(e))
      } finally {
        setDrillLoading(false)
      }
    },
    []
  )

  const closeDrill = useCallback(() => {
    setDrillWo(null)
    setDrillData(null)
    setDrillError(null)
  }, [])

  const loadPlans = useCallback(async () => {
    setPlansLoading(true)
    setPlansError(null)
    try {
      const data = await getSchedulePlans()
      setPlans(data)
      // 默认选中第一个方案
      if (data.plans.length > 0 && !selectedPlanId) {
        setSelectedPlanId(data.plans[0].schedulePlanId)
      }
    } catch (e) {
      setPlansError(e instanceof Error ? e.message : String(e))
    } finally {
      setPlansLoading(false)
    }
  }, [selectedPlanId])

  const loadDetail = useCallback(async (planId: string) => {
    if (!planId) return
    setDetailLoading(true)
    setDetailError(null)
    try {
      const data = await getSchedulePlanDetail(planId)
      setDetail(data)
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : String(e))
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPlans()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (selectedPlanId) void loadDetail(selectedPlanId)
  }, [selectedPlanId, loadDetail])

  const doTransition = useCallback(
    async (targetStatus: PlanStatus) => {
      if (!selectedPlanId) return
      setTransitionSaving(true)
      setTransitionMsg(null)
      try {
        const res = await transitionSchedulePlan(selectedPlanId, targetStatus)
        // 发布联动：汇报承诺交期回写结果（回写工单数 + 跳过原因）
        const parts = [res.message]
        if (targetStatus === "PS_PLAN_PUBLISHED") {
          parts.push(`承诺交期回写 ${res.promisedWrittenCount ?? 0} 张工单`)
          if (res.promisedSkipped?.length) parts.push(`跳过：${res.promisedSkipped.join("；")}`)
        }
        setTransitionMsg(parts.join("；"))
        void loadPlans()
        void loadDetail(selectedPlanId)
      } catch (e) {
        setTransitionMsg(e instanceof Error ? e.message : String(e))
      } finally {
        setTransitionSaving(false)
      }
    },
    [selectedPlanId, loadPlans, loadDetail]
  )

  // 甘特图时间轴范围：所有工序条的 [minStart, maxEnd]
  const ganttRange = useMemo(() => {
    if (!detail?.details?.length) return null
    let minTs = Infinity
    let maxTs = -Infinity
    for (const d of detail.details) {
      const s = parseTs(d.plannedStartAt)
      const e = parseTs(d.plannedEndAt)
      if (s !== null && s < minTs) minTs = s
      if (e !== null && e > maxTs) maxTs = e
    }
    if (minTs === Infinity || maxTs === -Infinity) return null
    // 前后各留 1 小时边距
    const pad = 3600_000
    return { startTs: minTs - pad, endTs: maxTs + pad }
  }, [detail])

  // 按工位分组的甘特条
  const ganttRows = useMemo(() => {
    if (!detail?.details?.length || !ganttRange) return []
    const map = new Map<string, { workstationCode: string; resourceType: string; bars: GanttBar[] }>()
    for (const d of detail.details) {
      const s = parseTs(d.plannedStartAt)
      const e = parseTs(d.plannedEndAt)
      if (s === null || e === null) continue
      const wsKey = d.workstationCode ?? d.workstationId ?? "未指派"
      if (!map.has(wsKey)) {
        map.set(wsKey, {
          workstationCode: wsKey,
          resourceType: d.resourceType ?? "MANUAL",
          bars: [],
        })
      }
      map.get(wsKey)!.bars.push({ detail: d, startTs: s, endTs: e })
    }
    // 每个工位的条按开始时间排序
    for (const row of map.values()) {
      row.bars.sort((a, b) => a.startTs - b.startTs)
    }
    return Array.from(map.values())
  }, [detail, ganttRange])

  const { startTs: rangeStart, endTs: rangeEnd } = ganttRange ?? { startTs: 0, endTs: 0 }
  const rangeMs = rangeEnd - rangeStart || 1

  const selectedPlan = plans?.plans.find((p) => p.schedulePlanId === selectedPlanId) ?? null
  const currentStatus = selectedPlan?.statusId ?? "PS_PLAN_DRAFT"

  return (
    <Container className="p-4">
      <div className="mb-4 flex items-center justify-between">
        <Heading level="h1">APS 排程甘特图</Heading>
        <div className="flex items-center gap-2">
          <select
            className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm"
            value={selectedPlanId}
            onChange={(e) => setSelectedPlanId(e.target.value)}
          >
            {plans?.plans.map((p) => (
              <option key={p.schedulePlanId} value={p.schedulePlanId}>
                {p.planCode}（{statusLabel[p.statusId] ?? p.statusId}）
              </option>
            ))}
          </select>
          <Button size="small" variant="secondary" onClick={() => void loadPlans()}>
            刷新
          </Button>
        </div>
      </div>

      {plansError && <Alert>{plansError}</Alert>}
      {plansLoading && !plans ? (
        <Skeleton className="h-32 w-full" />
      ) : plans && plans.plans.length === 0 ? (
        <Text size="small" className="text-gray-500">
          暂无排程方案，请先在排产页调用 /aps/v1/solve 生成方案。
        </Text>
      ) : null}

      {selectedPlan && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className={`rounded px-2 py-0.5 text-xs font-medium ${statusTone[currentStatus] ?? "bg-gray-100"}`}>
              {statusLabel[currentStatus] ?? currentStatus}
            </span>
            <Text size="small" className="text-gray-500">
              {selectedPlan.planCode} · 槽位 {selectedPlan.slotCount} · 工序 {selectedPlan.operationCount} · 延期{" "}
              {selectedPlan.lateOperationCount} · 得分 {selectedPlan.hardScore}h/{selectedPlan.softScore}s
            </Text>
            {selectedPlan.statusId === "PS_PLAN_PUBLISHED" && (
              <Text size="small" className="text-gray-500">
                发布回写：承诺交期 {selectedPlan.promisedWrittenCount ?? 0} 张工单
                {selectedPlan.promisedDate ? ` · ${formatDateTime(selectedPlan.promisedDate)}` : ""}
              </Text>
            )}
          </div>
          <div className="flex items-center gap-1">
            {currentStatus !== "PS_PLAN_PUBLISHED" && (
              <Button
                size="small"
                variant="primary"
                disabled={transitionSaving}
                onClick={() => void doTransition("PS_PLAN_PUBLISHED")}
              >
                发布
              </Button>
            )}
            {currentStatus !== "PS_PLAN_ARCHIVED" && (
              <Button
                size="small"
                variant="secondary"
                disabled={transitionSaving}
                onClick={() => void doTransition("PS_PLAN_ARCHIVED")}
              >
                归档
              </Button>
            )}
            {currentStatus !== "PS_PLAN_DRAFT" && (
              <Button
                size="small"
                variant="secondary"
                disabled={transitionSaving}
                onClick={() => void doTransition("PS_PLAN_DRAFT")}
              >
                回退草稿
              </Button>
            )}
          </div>
          {transitionMsg && (
            <Text size="small" className="text-gray-600">
              {transitionMsg}
            </Text>
          )}
        </div>
      )}

      {detailError && <Alert>{detailError}</Alert>}
      {detailLoading && !detail ? (
        <Skeleton className="h-64 w-full" />
      ) : detail ? (
        <div className="flex flex-col gap-4">
          {/* 甘特图：工位泳道 × 连续时间轴 */}
          {ganttRange && ganttRows.length > 0 ? (
            <div>
              <Heading level="h3" className="mb-2">
                连续时间甘特图
              </Heading>
              <div className="overflow-x-auto rounded-md border border-gray-200">
                {/* 时间轴刻度 */}
                <div className="flex border-b border-gray-200 bg-gray-50">
                  <div className="w-32 shrink-0 px-2 py-1 text-xs font-medium text-gray-500">工位</div>
                  <div className="relative flex-1 py-1">
                    {/* 每 6 小时一个刻度 */}
                    {Array.from({ length: Math.ceil(rangeMs / (6 * 3600_000)) + 1 }).map((_, i) => {
                      const ts = rangeStart + i * 6 * 3600_000
                      if (ts > rangeEnd) return null
                      const pct = ((ts - rangeStart) / rangeMs) * 100
                      return (
                        <span
                          key={i}
                          className="absolute text-xs text-gray-400"
                          style={{ left: `${pct}%`, transform: "translateX(-50%)" }}
                        >
                          {fmtShort(ts)}
                        </span>
                      )
                    })}
                    <div className="h-5" />
                  </div>
                </div>
                {/* 泳道 */}
                {ganttRows.map((row) => (
                  <div key={row.workstationCode} className="flex border-b border-gray-100 last:border-b-0">
                    <div className="flex w-32 shrink-0 items-center gap-1 px-2 py-2">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${resourceColor[row.resourceType] ?? "bg-gray-300"}`}
                      />
                      <Text size="small" className="truncate">
                        {row.workstationCode}
                      </Text>
                    </div>
                    <div className="relative flex-1 py-2">
                      {/* 背景网格线（每 6 小时） */}
                      {Array.from({ length: Math.ceil(rangeMs / (6 * 3600_000)) + 1 }).map((_, i) => {
                        const ts = rangeStart + i * 6 * 3600_000
                        if (ts > rangeEnd) return null
                        const pct = ((ts - rangeStart) / rangeMs) * 100
                        return (
                          <div
                            key={i}
                            className="absolute top-0 bottom-0 w-px bg-gray-100"
                            style={{ left: `${pct}%` }}
                          />
                        )
                      })}
                      {/* 工序条 */}
                      {row.bars.map((bar) => {
                        const left = ((bar.startTs - rangeStart) / rangeMs) * 100
                        const width = ((bar.endTs - bar.startTs) / rangeMs) * 100
                        const late = (bar.detail.lateSlots ?? 0) > 0
                        const drilled = drillWo?.workEffortId === bar.detail.workEffortId
                        return (
                          <button
                            type="button"
                            key={bar.detail.opDetailId}
                            onClick={() => void loadDrill(bar.detail.workEffortId, bar.detail.workOrderId)}
                            className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded px-1 text-xs text-white transition-shadow hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-offset-1 ${
                              late ? "bg-rose-500" : resourceColor[bar.detail.resourceType ?? "MANUAL"] ?? "bg-sky-400"
                            } ${drilled ? "ring-2 ring-gray-900 ring-offset-1" : "cursor-pointer"}`}
                            style={{ left: `${left}%`, width: `${Math.max(width, 0.5)}%` }}
                            title={`点击查看工单 ${bar.detail.workOrderId} 详情\n${fmtShort(bar.startTs)} → ${fmtShort(bar.endTs)}${
                              late ? `\n（延期 ${bar.detail.lateSlots} 槽）` : ""
                            }`}
                          >
                            <span className="truncate">
                              {bar.detail.workOrderId} OP{bar.detail.opSeq}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {/* 图例 */}
              <div className="mt-2 flex items-center gap-4">
                <div className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-sky-400" />
                  <Text size="small" className="text-gray-500">MACHINE</Text>
                </div>
                <div className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-violet-400" />
                  <Text size="small" className="text-gray-500">MANUAL</Text>
                </div>
                <div className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-teal-400" />
                  <Text size="small" className="text-gray-500">HYBRID</Text>
                </div>
                <div className="flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-rose-500" />
                  <Text size="small" className="text-gray-500">延期工序</Text>
                </div>
              </div>
            </div>
          ) : (
            <Text size="small" className="text-gray-500">
              该方案无带时间的工序明细（可能未指派工位或无 plannedStartAt）。
            </Text>
          )}

          {/* 甘特条点击下钻：工单详情（来自 OFBiz 工效/回报聚合） */}
          {drillWo && (
            <div className="rounded-md border border-gray-200 bg-gray-50/50">
              <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2">
                <div className="flex items-center gap-2">
                  <Text size="base" className="font-semibold">
                    工单详情
                  </Text>
                  <Text size="small" className="text-gray-500">
                    {drillWo.label}
                    {drillData?.workEffortId ? `（${drillData.workEffortId}）` : ""}
                  </Text>
                </div>
                <Button size="small" variant="secondary" onClick={closeDrill}>
                  关闭
                </Button>
              </div>
              <div className="px-4 py-3">
                {drillLoading && <Skeleton className="h-16 w-full" />}
                {drillError && <Alert variant="error">{drillError}</Alert>}
                {!drillLoading && !drillError && drillData ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                      <DrillStat label="MES 工单号" value={drillData.woId ?? "—"} mono />
                      <DrillStat label="产品" value={drillData.productId ?? "—"} mono />
                      <DrillStat label="车间" value={drillData.facilityId ?? "—"} mono />
                      <DrillStat
                        label="效率"
                        value={drillData.efficiencyPct != null ? `${drillData.efficiencyPct}%` : "—"}
                        tone={
                          drillData.efficiencyPct == null
                            ? "muted"
                            : drillData.efficiencyPct >= 90
                              ? "ok"
                              : drillData.efficiencyPct >= 70
                                ? "warn"
                                : "danger"
                        }
                      />
                      <DrillStat label="累计合格" value={formatQty(drillData.goodQtyTotal)} />
                      <DrillStat label="人工工时" value={`${formatQty(drillData.laborHoursTotal)} h`} />
                      <DrillStat label="设备工时" value={`${formatQty(drillData.machineHoursTotal)} h`} />
                      <DrillStat label="标准工时" value={drillData.stdTotalHours != null ? `${formatQty(drillData.stdTotalHours)} h` : "—"} />
                    </div>
                    <div>
                      <Text size="small" className="mb-1 font-medium text-gray-600">
                        工序回报明细（实际工时 vs IEC 标准工时）
                      </Text>
                      {drillData.operations.length > 0 ? (
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>工序</Table.HeaderCell>
                              <Table.HeaderCell>人工 h</Table.HeaderCell>
                              <Table.HeaderCell>设备 h</Table.HeaderCell>
                              <Table.HeaderCell>回报数</Table.HeaderCell>
                              <Table.HeaderCell>标准分/件</Table.HeaderCell>
                              <Table.HeaderCell>效率</Table.HeaderCell>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {drillData.operations.map((op) => (
                              <Table.Row key={op.opSeqId}>
                                <Table.Cell className="font-mono text-xs">
                                  OP{op.opSeqId} {op.operationName ?? ""}
                                </Table.Cell>
                                <Table.Cell>{formatQty(op.laborHours)}</Table.Cell>
                                <Table.Cell>{formatQty(op.machineHours)}</Table.Cell>
                                <Table.Cell>{op.reportCount}</Table.Cell>
                                <Table.Cell>{op.stdMinutesPerPc != null ? `${formatQty(op.stdMinutesPerPc)}` : "—"}</Table.Cell>
                                <Table.Cell>
                                  {op.efficiencyPct != null ? (
                                    <span
                                      className={
                                        op.efficiencyPct >= 90
                                          ? "text-emerald-600"
                                          : op.efficiencyPct >= 70
                                            ? "text-amber-600"
                                            : "text-rose-600"
                                      }
                                    >
                                      {op.efficiencyPct}%
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table>
                      ) : (
                        <Text size="small" className="text-gray-400">
                          该工单暂无工序回报（可能尚未开工）。
                        </Text>
                      )}
                    </div>
                  </div>
                ) : null}
                {!drillLoading && !drillError && !drillData ? (
                  <Text size="small" className="text-gray-400">
                    无工单详情。
                  </Text>
                ) : null}
              </div>
            </div>
          )}

          {/* 工序明细表 */}
          <div>
            <Heading level="h3" className="mb-2">
              工序明细
            </Heading>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>工单</Table.HeaderCell>
                  <Table.HeaderCell>工序</Table.HeaderCell>
                  <Table.HeaderCell>工位</Table.HeaderCell>
                  <Table.HeaderCell>槽位</Table.HeaderCell>
                  <Table.HeaderCell>延期槽</Table.HeaderCell>
                  <Table.HeaderCell>人工 h</Table.HeaderCell>
                  <Table.HeaderCell>设备 h</Table.HeaderCell>
                  <Table.HeaderCell>计划开始</Table.HeaderCell>
                  <Table.HeaderCell>计划结束</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {detail.details.map((d) => (
                  <Table.Row key={d.opDetailId}>
                    <Table.Cell>{d.workOrderId}</Table.Cell>
                    <Table.Cell>
                      OP{d.opSeq} {d.operationName ?? ""}
                    </Table.Cell>
                    <Table.Cell>{d.workstationCode ?? "—"}</Table.Cell>
                    <Table.Cell>{d.slotIndex ?? "—"}</Table.Cell>
                    <Table.Cell>
                      {(d.lateSlots ?? 0) > 0 ? (
                        <span className="text-rose-600">{d.lateSlots}</span>
                      ) : (
                        "0"
                      )}
                    </Table.Cell>
                    <Table.Cell>{d.laborHours ?? "—"}</Table.Cell>
                    <Table.Cell>{d.machineHours ?? "—"}</Table.Cell>
                    <Table.Cell>{d.plannedStartAt ? fmtShort(parseTs(d.plannedStartAt)!) : "—"}</Table.Cell>
                    <Table.Cell>{d.plannedEndAt ? fmtShort(parseTs(d.plannedEndAt)!) : "—"}</Table.Cell>
                  </Table.Row>
                ))}
                {detail.details.length === 0 && (
                  <Table.Row>
                    <Table.Cell>
                      <Text size="small" className="text-gray-400">
                        无工序明细
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                )}
              </Table.Body>
            </Table>
          </div>
        </div>
      ) : null}
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "APS 甘特图",
  icon: Calendar,
})

export default SchedulingApsPage