/**
 * IE 产线拓扑 / 节拍 Tab：线列表（含节拍）+ 选中线工序展开 + 线平衡率 + 建线/加工序表单。
 * 数据：/admin/ie/lines（GET/POST）、/admin/ie/lines/{id}/balance。
 */

import { useCallback, useEffect, useState } from "react"
import { ArrowPath, Plus } from "@medusajs/icons"
import { Badge, Button, Container, Table, Text } from "@medusajs/ui"
import {
  getIeLine,
  getIeLineBalance,
  inputClass,
  listIeLines,
  LINE_STATUS_LABEL,
  formatQty,
  saveIeLine,
  type IeLineBalanceData,
  type IeLineList,
} from "./shared"
import { SectionEmpty, SectionError, SectionSkeleton } from "./ui"

export const LinesSection = () => {
  const [lineList, setLineList] = useState<IeLineList | null>(null)
  const [selected, setSelected] = useState<string>("")
  const [balance, setBalance] = useState<IeLineBalanceData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 建线表单
  const [draft, setDraft] = useState({ lineName: "", facilityId: "", availableMinutesPerDay: "", dailyDemand: "" })
  const [savingLine, setSavingLine] = useState(false)
  // 加工序表单
  const [opDraft, setOpDraft] = useState({ opSeqId: "", operationName: "", cycleTimeStd: "", laborCount: "1" })
  const [savingOp, setSavingOp] = useState(false)

  const loadLines = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await listIeLines({ pageSize: 50 })
      setLineList(result)
      if (result.items.length > 0 && !result.items.some((l) => l.lineId === selected)) {
        setSelected(result.items[0].lineId)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [selected])

  const loadBalance = useCallback(async () => {
    if (!selected) {
      setBalance(null)
      return
    }
    setError(null)
    try {
      const result = await getIeLineBalance(selected)
      setBalance(result)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      // 42268 空线属预期场景，降级为提示而非整页错误
      if (message.includes("42268") || message.includes("线平衡不可计算")) {
        setBalance(null)
      } else {
        setError(message)
      }
    }
  }, [selected])

  useEffect(() => {
    void loadLines()
  }, [loadLines])

  useEffect(() => {
    void loadBalance()
  }, [loadBalance])

  const submitLine = async () => {
    if (!draft.lineName.trim() || !draft.facilityId.trim()) {
      setError("线名与 facilityId 必填")
      return
    }
    setSavingLine(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        lineName: draft.lineName.trim(),
        facilityId: draft.facilityId.trim(),
      }
      if (draft.availableMinutesPerDay.trim()) payload.availableMinutesPerDay = Number(draft.availableMinutesPerDay)
      if (draft.dailyDemand.trim()) payload.dailyDemand = Number(draft.dailyDemand)
      const result = await saveIeLine(payload)
      setDraft({ lineName: "", facilityId: "", availableMinutesPerDay: "", dailyDemand: "" })
      setSelected(result.line.lineId)
      await loadLines()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSavingLine(false)
    }
  }

  const submitOp = async () => {
    if (!selected || !opDraft.opSeqId.trim()) {
      setError("先选择产线并填写工序序号")
      return
    }
    setSavingOp(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        lineId: selected,
        opSeqId: Number(opDraft.opSeqId),
      }
      if (opDraft.operationName.trim()) payload.operationName = opDraft.operationName.trim()
      if (opDraft.cycleTimeStd.trim()) payload.cycleTimeStd = Number(opDraft.cycleTimeStd)
      if (opDraft.laborCount.trim()) payload.laborCount = Number(opDraft.laborCount)
      await fetch(`/admin/ie/lines/${encodeURIComponent(selected)}/operations`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then(async (res) => {
        const text = await res.text()
        if (!res.ok) {
          let message = `请求失败 (${res.status})`
          try {
            const body = JSON.parse(text) as Record<string, unknown>
            if (typeof body.message === "string") message = body.message
          } catch {
            /* ignore */
          }
          throw new Error(message)
        }
      })
      setOpDraft({ opSeqId: "", operationName: "", cycleTimeStd: "", laborCount: "1" })
      await loadBalance()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSavingOp(false)
    }
  }

  const [detail, setDetail] = useState<IeLineList["items"][number] | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const selectedLine =
    detail && detail.lineId === selected
      ? detail
      : lineList?.items.find((l) => l.lineId === selected)

  // 列表项未内联 operations 时按线详情补拉（GET /lines/{id} → data.line）
  useEffect(() => {
    if (!selected || selectedLine?.operations?.length) {
      setDetail(null)
      return
    }
    let cancelled = false
    setDetailLoading(true)
    getIeLine(selected)
      .then((res) => {
        if (!cancelled && res.line) {
          setDetail(res.line)
        }
      })
      .catch(() => {
        /* 详情失败不阻断列表 */
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [selected, selectedLine?.operations?.length])

  const refresh = async () => {
    await Promise.all([loadLines(), loadBalance()])
  }

  const maxRatio = balance ? Math.max(100, ...balance.operations.map((o) => o.ratioPct ?? 0)) : 100

  return (
    <Container>
      <SectionError error={error} />
      {loading && !lineList ? (
        <SectionSkeleton />
      ) : (
        <div className="space-y-4 px-6 py-4">
          <div className="flex items-end gap-2">
            <Button variant="secondary" size="small" onClick={() => void refresh()}>
              <ArrowPath />
              刷新
            </Button>
            <Text size="small" className="text-ui-fg-subtle">
              共 {lineList?.count ?? 0} 条产线（节拍 = 日可用分钟 ÷ 日需求）
            </Text>
          </div>

          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>线 ID</Table.HeaderCell>
                <Table.HeaderCell>线名</Table.HeaderCell>
                <Table.HeaderCell>车间</Table.HeaderCell>
                <Table.HeaderCell>节拍（分/件）</Table.HeaderCell>
                <Table.HeaderCell>日可用分钟</Table.HeaderCell>
                <Table.HeaderCell>日需求</Table.HeaderCell>
                <Table.HeaderCell>状态</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {(lineList?.items ?? []).map((line) => (
                <Table.Row
                  key={line.lineId}
                  className="cursor-pointer"
                  onClick={() => setSelected(line.lineId)}
                >
                  <Table.Cell className="font-mono text-xs">
                    {selected === line.lineId ? "▶ " : ""}
                    {line.lineId}
                  </Table.Cell>
                  <Table.Cell>{line.lineName ?? "-"}</Table.Cell>
                  <Table.Cell className="font-mono text-xs">{line.facilityId ?? "-"}</Table.Cell>
                  <Table.Cell>
                    {formatQty(line.taktMinutesPerPiece)}
                    {line.taktComputed ? <Text size="small" className="text-ui-fg-subtle">（自动）</Text> : null}
                  </Table.Cell>
                  <Table.Cell>{formatQty(line.availableMinutesPerDay)}</Table.Cell>
                  <Table.Cell>{formatQty(line.dailyDemand)}</Table.Cell>
                  <Table.Cell>
                    <Badge
                      size="2xsmall"
                      color={line.statusId === "LINE_STATUS_ACTIVE" ? "green" : "grey"}
                    >
                      {LINE_STATUS_LABEL[line.statusId ?? ""] ?? line.statusId ?? "-"}
                    </Badge>
                  </Table.Cell>
                </Table.Row>
              ))}
              {(lineList?.items ?? []).length === 0 && (
                <Table.Row>
                  <td colSpan={7} className="px-4 py-3 text-sm text-ui-fg-subtle">
                    暂无产线，下方新建
                  </td>
                </Table.Row>
              )}
            </Table.Body>
          </Table>

          {/* 选中线：工序 + 线平衡 */}
          {selectedLine && (
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                <Text size="base" className="font-medium">
                  工序（{selectedLine.lineId}，共 {selectedLine.operations?.length ?? (detailLoading ? "…" : 0)} 道）
                </Text>
                {(selectedLine.operations ?? []).length === 0 && detailLoading ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    工序加载中…
                  </Text>
                ) : (selectedLine.operations ?? []).length === 0 ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    该线暂无工序（CT）
                  </Text>
                ) : (
                  <div className="space-y-1.5">
                    {selectedLine.operations?.map((op) => (
                      <div key={op.lineOpId} className="flex items-center gap-3">
                        <span className="w-12 shrink-0 font-mono text-xs">#{op.opSeqId}</span>
                        <span className="w-40 shrink-0 truncate text-sm">{op.operationName ?? "-"}</span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ui-bg-subtle">
                          <div
                            className="h-full rounded-full bg-ui-bg-interactive"
                            style={{ width: `${balance ? ((op.cycleTimeStd ?? 0) / (balance.maxCycleTime || 1)) * 100 : 0}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right text-xs">
                          CT {formatQty(op.cycleTimeStd)} 分
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-2 border-t border-ui-border-base pt-3">
                  <label className="flex flex-col gap-1 text-xs">
                    工序序号
                    <input
                      className={`${inputClass} w-20`}
                      value={opDraft.opSeqId}
                      placeholder="如 030"
                      onChange={(e) => setOpDraft((d) => ({ ...d, opSeqId: e.target.value }))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    工序名
                    <input
                      className={`${inputClass} w-32`}
                      value={opDraft.operationName}
                      onChange={(e) => setOpDraft((d) => ({ ...d, operationName: e.target.value }))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    CT（分/件）
                    <input
                      className={`${inputClass} w-20`}
                      value={opDraft.cycleTimeStd}
                      placeholder="2.0"
                      onChange={(e) => setOpDraft((d) => ({ ...d, cycleTimeStd: e.target.value }))}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    人数
                    <input
                      className={`${inputClass} w-16`}
                      value={opDraft.laborCount}
                      onChange={(e) => setOpDraft((d) => ({ ...d, laborCount: e.target.value }))}
                    />
                  </label>
                  <Button variant="secondary" size="small" disabled={savingOp} onClick={() => void submitOp()}>
                    <Plus />
                    {savingOp ? "保存中…" : "加工序"}
                  </Button>
                </div>
              </div>

              <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                <Text size="base" className="font-medium">
                  线平衡（{selectedLine.lineId}）
                </Text>
                {!balance ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    无有效 CT 数据，暂不可计算（42268）
                  </Text>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-4 text-sm">
                      <span>
                        平衡率{" "}
                        <b className={balance.balancePct >= 90 ? "text-ui-fg-positive" : balance.balancePct >= 75 ? "" : "text-ui-fg-error"}>
                          {formatQty(balance.balancePct)}%
                        </b>
                      </span>
                      <span>ΣCT {formatQty(balance.sumCycleTime)} 分</span>
                      <span>瓶颈 #{balance.bottleneckOpSeqId}（CT {formatQty(balance.maxCycleTime)} 分）</span>
                      {balance.taktMinutesPerPiece != null && (
                        <span className={balance.bottleneckExceedsTakt ? "text-ui-fg-error" : "text-ui-fg-positive"}>
                          节拍 {formatQty(balance.taktMinutesPerPiece)} 分/件
                          {balance.bottleneckExceedsTakt ? "（瓶颈超节拍 ⚠）" : "（达标）"}
                        </span>
                      )}
                    </div>
                    {balance.ctComplete ? null : (
                      <Text size="small" className="text-ui-fg-warning">
                        部分工序缺 CT，平衡率仅按有效工序计算
                      </Text>
                    )}
                    <div className="space-y-1.5">
                      {balance.operations.map((op) => (
                        <div key={String(op.opSeqId)} className="flex items-center gap-3">
                          <span className="w-12 shrink-0 font-mono text-xs">#{op.opSeqId}</span>
                          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ui-bg-subtle">
                            <div
                              className={`h-full rounded-full ${
                                op.opSeqId === balance.bottleneckOpSeqId ? "bg-ui-bg-error" : "bg-ui-bg-success"
                              }`}
                              style={{ width: `${Math.min(100, ((op.ratioPct ?? 0) / maxRatio) * 100)}%` }}
                            />
                          </div>
                          <span className="w-16 shrink-0 text-right text-xs">{formatQty(op.ratioPct)}%</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* 新建产线 */}
          <div className="flex flex-wrap items-end gap-2 rounded-md border border-ui-border-base px-4 py-3">
            <Text size="base" className="w-full font-medium sm:w-auto">
              新建产线
            </Text>
            <label className="flex flex-col gap-1 text-xs">
              线名
              <input
                className={`${inputClass} w-40`}
                value={draft.lineName}
                onChange={(e) => setDraft((d) => ({ ...d, lineName: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              车间 facilityId
              <input
                className={`${inputClass} w-40`}
                value={draft.facilityId}
                placeholder="如 CARPAI_FAC_STL_01"
                onChange={(e) => setDraft((d) => ({ ...d, facilityId: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              日可用分钟
              <input
                className={`${inputClass} w-24`}
                value={draft.availableMinutesPerDay}
                placeholder="480"
                onChange={(e) => setDraft((d) => ({ ...d, availableMinutesPerDay: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              日需求（件）
              <input
                className={`${inputClass} w-24`}
                value={draft.dailyDemand}
                placeholder="240"
                onChange={(e) => setDraft((d) => ({ ...d, dailyDemand: e.target.value }))}
              />
            </label>
            <Button variant="primary" size="small" disabled={savingLine} onClick={() => void submitLine()}>
              <Plus />
              {savingLine ? "保存中…" : "创建"}
            </Button>
            <Text size="small" className="text-ui-fg-subtle">
              两项均填时节拍自动 = 可用分钟 ÷ 日需求
            </Text>
          </div>
        </div>
      )}
      {!loading && !lineList && <SectionEmpty />}
    </Container>
  )
}
