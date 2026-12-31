"use client"

import { useCallback, useEffect, useState } from "react"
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
  getSchedulingBoard,
  getSchedulingLoad,
  getSchedulingRisk,
  getSchedulingWarnings,
  saveSchedulingAssign,
  type SchedulingBoardData,
  type SchedulingLoadData,
  type SchedulingRiskData,
  type SchedulingWarningsData,
} from "../../components/mes/shared"

/**
 * 排产（PS）基础排班 Admin 页（蓝本遗留：排班表/负荷看板/交期风险/分配保存）：
 * - 负荷看板：工位×日窗口人/机负荷 vs 容量、利用率、超载/缺口预警；
 * - 排班表：日期×班次×工位分配矩阵 + 分配保存（幂等 upsert）；
 * - 交期风险：在制工单交期 vs 负荷窗口 HIGH/MEDIUM/LOW 提示（不做优化求解）。
 * 数据全部来自 OFBiz carpaiScheduling*（/admin/mes/scheduling/* 代理），错误码透传。
 */
type Tab = "load" | "board" | "risk"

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

function statusTone(status: string): string {
  if (status === "OVERLOAD") return "bg-rose-50 text-rose-700"
  if (status === "UNDERSTAFF") return "bg-amber-50 text-amber-700"
  if (status === "OK") return "bg-emerald-50 text-emerald-700"
  return "bg-gray-50 text-gray-600"
}

const statusLabel: Record<string, string> = {
  OVERLOAD: "超载",
  UNDERSTAFF: "人员缺口",
  OK: "正常",
  NO_ASSIGN: "无排班",
}

const SchedulingPage = () => {
  const [tab, setTab] = useState<Tab>("load")
  const [facility, setFacility] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")

  const [load, setLoad] = useState<SchedulingLoadData | null>(null)
  const [warnings, setWarnings] = useState<SchedulingWarningsData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadLoading, setLoadLoading] = useState(false)

  const [board, setBoard] = useState<SchedulingBoardData | null>(null)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [boardLoading, setBoardLoading] = useState(false)

  const [risk, setRisk] = useState<SchedulingRiskData | null>(null)
  const [riskError, setRiskError] = useState<string | null>(null)
  const [riskLoading, setRiskLoading] = useState(false)

  // 分配保存表单
  const [assignWs, setAssignWs] = useState("")
  const [assignShift, setAssignShift] = useState("")
  const [assignDate, setAssignDate] = useState("")
  const [assignParty, setAssignParty] = useState("")
  const [assignHours, setAssignHours] = useState("8")
  const [assignMsg, setAssignMsg] = useState<string | null>(null)
  const [assignSaving, setAssignSaving] = useState(false)

  const windowQuery = useCallback(
    () => ({
      facilityId: facility.trim() || undefined,
      dateFrom: dateFrom.trim() || undefined,
      dateTo: dateTo.trim() || undefined,
    }),
    [facility, dateFrom, dateTo]
  )

  const loadAll = useCallback(async () => {
    setLoadLoading(true)
    setBoardLoading(true)
    setRiskLoading(true)
    setLoadError(null)
    setBoardError(null)
    setRiskError(null)
    const query = windowQuery()
    const tasks: Array<Promise<void>> = [
      getSchedulingLoad(query)
        .then((d) => setLoad(d))
        .catch((e) => setLoadError(e instanceof Error ? e.message : String(e))),
      getSchedulingWarnings(query)
        .then((d) => setWarnings(d))
        .catch(() => setWarnings(null)),
      getSchedulingBoard(query)
        .then((d) => setBoard(d))
        .catch((e) => setBoardError(e instanceof Error ? e.message : String(e))),
      getSchedulingRisk(query)
        .then((d) => setRisk(d))
        .catch((e) => setRiskError(e instanceof Error ? e.message : String(e))),
    ]
    await Promise.allSettled(tasks)
    setLoadLoading(false)
    setBoardLoading(false)
    setRiskLoading(false)
  }, [windowQuery])

  useEffect(() => {
    void loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submitAssign = useCallback(async () => {
    if (!assignWs.trim()) {
      setAssignMsg("请选择工位")
      return
    }
    setAssignSaving(true)
    setAssignMsg(null)
    try {
      const res = await saveSchedulingAssign({
        workstationId: assignWs.trim(),
        shiftTemplateId: assignShift.trim() || undefined,
        assignDate: assignDate.trim() || undefined,
        partyId: assignParty.trim() || undefined,
        plannedHours: Number(assignHours) || undefined,
      })
      setAssignMsg(res.updated ? "已覆盖既有分配" : "分配已保存")
      void loadAll()
    } catch (error) {
      setAssignMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setAssignSaving(false)
    }
  }, [assignWs, assignShift, assignDate, assignParty, assignHours, loadAll])

  const shiftNameById = (id: string) =>
    board?.shifts.find((s) => s.shiftTemplateId === id)?.shiftCode ?? id

  return (
    <Container className="p-4">
      <div className="mb-4 flex items-center justify-between">
        <Heading level="h1">排产排班（PS）</Heading>
        <div className="flex items-center gap-2">
          <input
            className={inputClass}
            value={facility}
            onChange={(e) => setFacility(e.target.value)}
            placeholder="facilityId"
          />
          <input
            className={inputClass}
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            placeholder="dateFrom yyyy-MM-dd"
          />
          <input
            className={inputClass}
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            placeholder="dateTo yyyy-MM-dd"
          />
          <Button size="small" variant="secondary" onClick={() => void loadAll()}>
            查询
          </Button>
        </div>
      </div>

      <Text size="small" className="mb-4 text-gray-500">
        人机混合排班：MANUAL 按人数×班次工时、MACHINE 按机时容量；预警与交期风险为提示性口径，不做优化求解
      </Text>

      <div className="mb-4 flex items-center gap-2">
        {(["load", "board", "risk"] as Tab[]).map((t) => (
          <Button
            key={t}
            size="small"
            variant={tab === t ? "primary" : "secondary"}
            onClick={() => setTab(t)}
          >
            {t === "load" ? "负荷看板" : t === "board" ? "排班表" : "交期风险"}
          </Button>
        ))}
      </div>

      {tab === "load" &&
        (loadLoading && !load ? (
          <Skeleton className="h-64 w-full" />
        ) : loadError ? (
          <Alert>{loadError}</Alert>
        ) : load ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi title="工位数" value={String(load.stationCount)} tone="info" />
              <Kpi title="超载工位" value={String(load.overloadCount)} tone={load.overloadCount > 0 ? "danger" : "ok"} />
              <Kpi title="人员缺口" value={String(load.understaffCount)} tone={load.understaffCount > 0 ? "warn" : "ok"} />
              <Kpi
                title="预警总数"
                value={String(warnings?.warningCount ?? 0)}
                tone={(warnings?.warningCount ?? 0) > 0 ? "warn" : "ok"}
              />
            </div>
            {warnings && warnings.warnings.length > 0 && (
              <div>
                <Heading level="h3" className="mb-2">
                  预警清单
                </Heading>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>级别</Table.HeaderCell>
                      <Table.HeaderCell>类型</Table.HeaderCell>
                      <Table.HeaderCell>工位</Table.HeaderCell>
                      <Table.HeaderCell>说明</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {warnings.warnings.map((w, i) => (
                      <Table.Row key={`${w.workstationId}-${w.type}-${i}`}>
                        <Table.Cell>
                          <span className={statusTone(w.severity === "HIGH" ? "OVERLOAD" : w.severity === "MEDIUM" ? "UNDERSTAFF" : "OK")}>
                            {w.severity}
                          </span>
                        </Table.Cell>
                        <Table.Cell>{w.type}</Table.Cell>
                        <Table.Cell>{w.workstationCode}</Table.Cell>
                        <Table.Cell>{w.message}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
            <div>
              <Heading level="h3" className="mb-2">
                工位负荷
              </Heading>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>工位</Table.HeaderCell>
                    <Table.HeaderCell>资源类型</Table.HeaderCell>
                    <Table.HeaderCell>容量(h)</Table.HeaderCell>
                    <Table.HeaderCell>负荷(h)</Table.HeaderCell>
                    <Table.HeaderCell>利用率</Table.HeaderCell>
                    <Table.HeaderCell>人数(排/标)</Table.HeaderCell>
                    <Table.HeaderCell>状态</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {load.stations.map((s) => (
                    <Table.Row key={s.workstationId}>
                      <Table.Cell>{s.workstationCode}</Table.Cell>
                      <Table.Cell>{s.resourceType}</Table.Cell>
                      <Table.Cell>{Number(s.capacityHours).toFixed(1)}</Table.Cell>
                      <Table.Cell>{Number(s.loadHours).toFixed(1)}</Table.Cell>
                      <Table.Cell>{Number(s.utilizationPct).toFixed(1)}%</Table.Cell>
                      <Table.Cell>
                        {s.assignedHeadcount ?? 0} / {s.stdHeadcount ?? "—"}
                      </Table.Cell>
                      <Table.Cell>
                        <span className={statusTone(s.status)}>{statusLabel[s.status] ?? s.status}</span>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                  {load.stations.length === 0 && (
                    <Table.Row>
                      <Table.Cell>
                        <Text size="small" className="text-gray-400">
                          暂无工位（先在维护页建立工位与班次）
                        </Text>
                      </Table.Cell>
                    </Table.Row>
                  )}
                </Table.Body>
              </Table>
            </div>
          </div>
        ) : null)}

      {tab === "board" &&
        (boardLoading && !board ? (
          <Skeleton className="h-64 w-full" />
        ) : boardError ? (
          <Alert>{boardError}</Alert>
        ) : board ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-2 rounded-md border border-gray-200 bg-white p-3">
              <div className="flex flex-col gap-1">
                <Text size="small" className="text-gray-500">工位</Text>
                <select className={inputClass} value={assignWs} onChange={(e) => setAssignWs(e.target.value)}>
                  <option value="">选择工位…</option>
                  {board.stations.map((s) => (
                    <option key={s.workstationId} value={s.workstationId}>
                      {s.workstationCode}（{s.resourceType}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Text size="small" className="text-gray-500">班次</Text>
                <select className={inputClass} value={assignShift} onChange={(e) => setAssignShift(e.target.value)}>
                  <option value="">不指定</option>
                  {board.shifts.map((s) => (
                    <option key={s.shiftTemplateId} value={s.shiftTemplateId}>
                      {s.shiftCode}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Text size="small" className="text-gray-500">日期</Text>
                <input className={inputClass} value={assignDate} onChange={(e) => setAssignDate(e.target.value)} placeholder="yyyy-MM-dd" />
              </div>
              <div className="flex flex-col gap-1">
                <Text size="small" className="text-gray-500">人员 partyId</Text>
                <input className={inputClass} value={assignParty} onChange={(e) => setAssignParty(e.target.value)} placeholder="可留空（团队/设备分配）" />
              </div>
              <div className="flex flex-col gap-1">
                <Text size="small" className="text-gray-500">计划工时</Text>
                <input className={`${inputClass} w-20`} value={assignHours} onChange={(e) => setAssignHours(e.target.value)} />
              </div>
              <Button size="small" variant="primary" disabled={assignSaving} onClick={() => void submitAssign()}>
                保存分配
              </Button>
              {assignMsg && (
                <Text size="small" className={assignMsg.includes("已") ? "text-emerald-600" : "text-rose-600"}>
                  {assignMsg}
                </Text>
              )}
            </div>

            <Text size="small" className="text-gray-500">
              窗口 {board.window.dateFrom?.slice(0, 10) ?? "—"} → {board.window.dateTo?.slice(0, 10) ?? "—"}，共 {board.assignCount} 条分配
            </Text>

            {board.byDay.length === 0 ? (
              <Alert>窗口内暂无排班分配</Alert>
            ) : (
              board.byDay.map((day) => (
                <div key={day.day}>
                  <Heading level="h3" className="mb-2">
                    {day.day}
                  </Heading>
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>工位</Table.HeaderCell>
                        <Table.HeaderCell>班次</Table.HeaderCell>
                        <Table.HeaderCell>人员</Table.HeaderCell>
                        <Table.HeaderCell>团队/设备</Table.HeaderCell>
                        <Table.HeaderCell>计划(h)</Table.HeaderCell>
                        <Table.HeaderCell>状态</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {day.cells.map((c) => (
                        <Table.Row key={c.assignId}>
                          <Table.Cell>{c.workstationCode}</Table.Cell>
                          <Table.Cell>{shiftNameById(c.shiftTemplateId)}</Table.Cell>
                          <Table.Cell>{c.partyId ?? "—"}</Table.Cell>
                          <Table.Cell>{c.teamLabel ?? c.equipmentId ?? "—"}</Table.Cell>
                          <Table.Cell>{Number(c.plannedHours).toFixed(1)}</Table.Cell>
                          <Table.Cell>{c.statusId}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              ))
            )}
          </div>
        ) : null)}

      {tab === "risk" &&
        (riskLoading && !risk ? (
          <Skeleton className="h-64 w-full" />
        ) : riskError ? (
          <Alert>{riskError}</Alert>
        ) : risk ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <Kpi title="在制工单" value={String(risk.orderCount)} tone="info" />
              <Kpi title="HIGH" value={String(risk.highCount)} tone={risk.highCount > 0 ? "danger" : "ok"} />
              <Kpi title="MEDIUM" value={String(risk.mediumCount)} tone={risk.mediumCount > 0 ? "warn" : "ok"} />
              <Kpi title="LOW" value={String(risk.lowCount)} tone="ok" />
              <Kpi title="无交期" value={String(risk.unknownCount)} />
              <Kpi title="风险工位数" value={String(risk.riskyStationCount)} tone={risk.riskyStationCount > 0 ? "warn" : "ok"} />
            </div>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>风险</Table.HeaderCell>
                  <Table.HeaderCell>工单</Table.HeaderCell>
                  <Table.HeaderCell>产品</Table.HeaderCell>
                  <Table.HeaderCell>交期</Table.HeaderCell>
                  <Table.HeaderCell>状态</Table.HeaderCell>
                  <Table.HeaderCell>说明</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {risk.orders.map((o) => (
                  <Table.Row key={o.workEffortId}>
                    <Table.Cell>
                      <span className={statusTone(o.riskLevel === "HIGH" ? "OVERLOAD" : o.riskLevel === "MEDIUM" ? "UNDERSTAFF" : "OK")}>
                        {o.riskLevel}
                      </span>
                    </Table.Cell>
                    <Table.Cell>{o.woId ?? o.workEffortId}</Table.Cell>
                    <Table.Cell>{o.productId ?? "—"}</Table.Cell>
                    <Table.Cell>{o.dueDate ? o.dueDate.slice(0, 10) : "—"}</Table.Cell>
                    <Table.Cell>{o.mesStatus ?? "—"}</Table.Cell>
                    <Table.Cell>{o.riskMessage ?? "—"}</Table.Cell>
                  </Table.Row>
                ))}
                {risk.orders.length === 0 && (
                  <Table.Row>
                    <Table.Cell>
                      <Text size="small" className="text-gray-400">
                        窗口内无在制工单
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                )}
              </Table.Body>
            </Table>
          </div>
        ) : null)}
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "排产排班",
  icon: Calendar,
})

export default SchedulingPage