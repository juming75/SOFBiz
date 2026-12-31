/**
 * IE OEE 三因子 Tab：facility 级 时间开动率/性能率/良率/OEE，窗口选择（默认近 7 天）。
 * 数据：/admin/ie/facilities/{id}/oee、/admin/ie/facilities/{id}/utilization。
 */

import { useCallback, useState } from "react"
import { ArrowPath } from "@medusajs/icons"
import { Button, Container, Table, Text } from "@medusajs/ui"
import {
  formatDateTime,
  formatQty,
  getIeOee,
  getIeUtilization,
  inputClass,
  recentWindow,
  type IeOeeData,
  type IeUtilizationData,
} from "./shared"
import { SectionError, StatCell } from "./ui"

function PctBar({ label, pct, computed = true }: { label: string; pct?: number | null; computed?: boolean }) {
  const value = pct ?? 0
  const tone = value >= 85 ? "bg-ui-bg-success" : value >= 60 ? "bg-ui-bg-interactive" : "bg-ui-bg-error"
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 text-sm text-ui-fg-subtle">{label}</span>
      <div className="h-3 flex-1 overflow-hidden rounded-full bg-ui-bg-subtle">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      </div>
      <span className="w-24 shrink-0 text-right text-sm font-semibold">
        {formatQty(pct)}%
        {!computed ? <Text size="small" className="ml-1 font-normal text-ui-fg-subtle">（未算）</Text> : null}
      </span>
    </div>
  )
}

export const OeeSection = () => {
  const [facilityDraft, setFacilityDraft] = useState("")
  const [appliedFacility, setAppliedFacility] = useState("")
  const [windowDays, setWindowDays] = useState("7")
  const [lineId, setLineId] = useState("")
  const [data, setData] = useState<IeOeeData | null>(null)
  const [utilization, setUtilization] = useState<IeUtilizationData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!appliedFacility) {
      setError("请先填写 facilityId 并点击「计算」")
      return
    }
    setLoading(true)
    setError(null)
    const window = recentWindow(Number(windowDays) || 7)
    try {
      const query: Record<string, string> = { ...window }
      if (lineId.trim()) {
        query.lineId = lineId.trim()
      }
      const [oee, util] = await Promise.all([
        getIeOee(appliedFacility, query),
        getIeUtilization(appliedFacility, window).catch(() => null),
      ])
      setData(oee)
      setUtilization(util)
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [appliedFacility, windowDays, lineId])

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            车间/工厂 facilityId
            <input
              className={`${inputClass} w-52`}
              value={facilityDraft}
              placeholder="如 CARPAI_FAC_STL_01"
              onChange={(e) => setFacilityDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setAppliedFacility(facilityDraft.trim())
                  void load()
                }
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            窗口（近 N 天）
            <select className={`${inputClass} w-28`} value={windowDays} onChange={(e) => setWindowDays(e.target.value)}>
              <option value="1">1 天</option>
              <option value="3">3 天</option>
              <option value="7">7 天</option>
              <option value="14">14 天</option>
              <option value="30">30 天</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            性能率对照线（可选 lineId）
            <input
              className={`${inputClass} w-40`}
              value={lineId}
              placeholder="留空=性能率按 100%"
              onChange={(e) => setLineId(e.target.value)}
            />
          </label>
          <Button variant="secondary" size="small" onClick={() => void load()}>
            <ArrowPath />
            刷新
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={loading}
            onClick={() => {
              setAppliedFacility(facilityDraft.trim())
              void load()
            }}
          >
            计算 OEE
          </Button>
        </div>

        {!data && !loading && (
          <Text size="small" className="text-ui-fg-subtle">
            填写 facilityId 后计算。OEE = 时间开动率 × 性能率 × 良率；性能率需线 CT 数据（lineId 可选）。
          </Text>
        )}

        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCell
                label="OEE"
                value={`${formatQty(data.oeePct)}%`}
                tone={data.oeePct >= 65 ? "positive" : data.oeePct >= 40 ? "warning" : "error"}
              />
              <StatCell label="可用分钟" value={formatQty(data.availableMinutes)} />
              <StatCell label="停机分钟" value={formatQty(data.downtimeMinutes)} tone={data.downtimeMinutes > 0 ? "warning" : undefined} />
              <StatCell label="运行分钟" value={formatQty(data.runMinutes)} />
              <StatCell label="合格产量" value={formatQty(data.goodQty)} />
              <StatCell label="报废" value={formatQty(data.scrapQty)} />
              <StatCell label="返工" value={formatQty(data.reworkQty)} />
              <StatCell label="窗口" value={`${formatDateTime(data.windowFrom)} ~ ${formatDateTime(data.windowThru)}`} />
            </div>

            <div className="space-y-3 rounded-md border border-ui-border-base px-4 py-3">
              <Text size="base" className="font-medium">
                三因子分解（{data.facilityId}）
              </Text>
              <PctBar label="时间开动率" pct={data.availabilityPct} />
              <PctBar label="性能率" pct={data.performancePct} computed={data.performanceComputed} />
              <PctBar label="良率" pct={data.qualityPct} />
              {!data.performanceComputed && (
                <Text size="small" className="text-ui-fg-subtle">
                  性能率未提供线 CT（lineId）时按 100% 计；建议传入产线线 ID 以启用 min(1, 实际合格 ÷ 理论应产)
                </Text>
              )}
            </div>

            {utilization && (
              <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
                <Text size="base" className="font-medium">
                  利用率对照（IE-COST-1 口径）
                </Text>
                <div className="flex flex-wrap gap-4 text-sm">
                  <span>
                    利用率 <b>{formatQty(utilization.utilizationPct)}%</b>
                  </span>
                  <span>停机区间 {utilization.downtimeCount} 段（并集 {formatQty(utilization.downtimeMinutes)} 分钟）</span>
                  <Text size="small" className="text-ui-fg-subtle">
                    窗口 {formatDateTime(utilization.windowFrom)} ~ {formatDateTime(utilization.windowThru)}
                  </Text>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Text size="base" className="font-medium">
                说明
              </Text>
              <Table>
                <Table.Body>
                  <Table.Row>
                    <Table.Cell className="w-32">时间开动率</Table.Cell>
                    <Table.Cell className="text-xs">1 − 停机并集分钟 ÷ 窗口自然分钟（停机数据源 CarpaiDowntime，重叠区间自动并集）</Table.Cell>
                  </Table.Row>
                  <Table.Row>
                    <Table.Cell>性能率</Table.Cell>
                    <Table.Cell className="text-xs">min(1, 窗口合格产量 ÷ 理论应产)，理论应产 = 运行分钟 ÷ Σ工序 CT（lineId 提供 CT）</Table.Cell>
                  </Table.Row>
                  <Table.Row>
                    <Table.Cell>良率</Table.Cell>
                    <Table.Cell className="text-xs">合格 ÷ (合格 + 报废 + 返工)，窗口内 MES 工单累计；分母为 0 报 42270</Table.Cell>
                  </Table.Row>
                </Table.Body>
              </Table>
            </div>
          </>
        )}
      </div>
    </Container>
  )
}
