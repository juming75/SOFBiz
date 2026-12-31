/**
 * IE 人效 Tab：产品级 标准小时 vs 实际小时、效率%、人工成本，窗口选择（默认近 30 天）。
 * 数据：/admin/ie/products/{id}/labor-efficiency。
 */

import { useCallback, useState } from "react"
import { ArrowPath } from "@medusajs/icons"
import { Button, Container, Text } from "@medusajs/ui"
import {
  formatDateTime,
  formatMoney,
  formatQty,
  getIeLaborEfficiency,
  inputClass,
  recentWindow,
  type IeLaborEfficiencyData,
} from "./shared"
import { SectionError, StatCell } from "./ui"

export const LaborEfficiencySection = () => {
  const [productId, setProductId] = useState("")
  const [windowDays, setWindowDays] = useState("30")
  const [data, setData] = useState<IeLaborEfficiencyData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const target = productId.trim()
    if (!target) {
      setError("请先填写产品 ID")
      return
    }
    setLoading(true)
    setError(null)
    try {
      const window = recentWindow(Number(windowDays) || 30)
      const result = await getIeLaborEfficiency(target, window)
      setData(result)
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [productId, windowDays])

  const efficiencyTone = data ? (data.efficiencyPct >= 95 ? "positive" : data.efficiencyPct >= 75 ? "warning" : "error") : undefined

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            产品 productId
            <input
              className={`${inputClass} w-52`}
              value={productId}
              placeholder="如 CTN-001"
              onChange={(e) => setProductId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void load()
                }
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            窗口（近 N 天）
            <select className={`${inputClass} w-28`} value={windowDays} onChange={(e) => setWindowDays(e.target.value)}>
              <option value="7">7 天</option>
              <option value="30">30 天</option>
              <option value="90">90 天</option>
            </select>
          </label>
          <Button variant="secondary" size="small" onClick={() => void load()}>
            <ArrowPath />
            刷新
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={loading}
            onClick={() => void load()}
          >
            计算人效
          </Button>
          <Text size="small" className="text-ui-fg-subtle">
            需产品有 ACTIVE 标准工时路线 + 窗口内 TIME 报工，否则 42269
          </Text>
        </div>

        {!data && !loading && (
          <Text size="small" className="text-ui-fg-subtle">
            填写产品 ID 后计算。效率 = 标准小时 ÷ 实际小时 × 100%（&gt;100% 表示实际用工少于标准，口径同后端 stdHours/actualHours）。
          </Text>
        )}

        {data && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCell
                label="人效"
                value={`${formatQty(data.efficiencyPct)}%`}
                tone={efficiencyTone}
              />
              <StatCell label="实际人工小时" value={formatQty(data.actualHours)} />
              <StatCell label="标准小时" value={formatQty(data.stdHours)} />
              <StatCell label="人工成本" value={formatMoney(data.laborCost)} />
              <StatCell label="窗口产量" value={formatQty(data.producedQty)} />
              <StatCell label="标准件时（分钟/件）" value={formatQty(data.standardMinutesPerPiece)} />
              <StatCell label="时薪（标准）" value={formatMoney(data.ratePerHour)} />
              <StatCell label="窗口" value={`${formatDateTime(data.windowFrom)} ~ ${formatDateTime(data.windowThru)}`} />
            </div>
            <div className="space-y-2 rounded-md border border-ui-border-base px-4 py-3">
              <Text size="base" className="font-medium">
                口径说明（{data.productId}）
              </Text>
              <Text size="small" className="text-ui-fg-subtle">
                标准小时 = 窗口内 MES 工单产量合计 × Σ(工序标准分钟 × 人数) ÷ 60（ACTIVE 标准路线）；
                实际小时 = 窗口内 TIME 报工 ΣlaborHours；人工成本 = 实际小时 × 首条 ACTIVE 工序时薪。
              </Text>
            </div>
          </div>
        )}
      </div>
    </Container>
  )
}
