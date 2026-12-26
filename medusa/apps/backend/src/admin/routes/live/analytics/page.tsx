import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, ChartBar } from "@medusajs/icons"
import { Badge, Button, Container, Heading, Text, toast } from "@medusajs/ui"
import {
  adminFetch,
  AttributionRecord,
  downloadCsv,
  formatAmount,
  formatRate,
  formatTime,
  FUNNEL_STAGE_LABEL,
  inputClass,
  LiveAnalyticsFunnelStage,
  LiveAnalyticsProductRow,
  LiveCouponGrant,
  LiveMessage,
  LiveOverviewAnalytics,
  LiveSessionAnalytics,
  optionalText,
  SESSION_STATUS_LABEL,
} from "../../../components/live/shared"

interface SessionFilter {
  storeId?: string
  liveRoomId?: string
}

function sessionStatusBadge(status: string) {
  if (status === "LS_LIVE") return <Badge size="2xsmall" color="green">直播中</Badge>
  if (status === "LS_ENDED") return <Badge size="2xsmall" color="grey">已结束</Badge>
  if (status === "LS_CANCELLED") return <Badge size="2xsmall" color="red">已取消</Badge>
  return <Badge size="2xsmall" color="orange">{SESSION_STATUS_LABEL[status] ?? status}</Badge>
}

function formatFunnelValue(stage: LiveAnalyticsFunnelStage) {
  if (stage.stage === "GMV") return formatAmount(stage.value)
  return `${stage.value ?? 0} ${stage.unit ?? ""}`.trim()
}

function MetricCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <div className="text-xs text-ui-fg-subtle">{label}</div>
      <div className="mt-1 text-lg font-medium text-ui-fg-base">{value}</div>
      {hint && <div className="text-xs text-ui-fg-subtle">{hint}</div>}
    </div>
  )
}

const LiveAnalyticsPage = () => {
  const [storeIdInput, setStoreIdInput] = useState("")
  const [roomIdInput, setRoomIdInput] = useState("")
  const [filter, setFilter] = useState<SessionFilter>({})

  const [overview, setOverview] = useState<LiveOverviewAnalytics | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [analytics, setAnalytics] = useState<LiveSessionAnalytics | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadOverview = useCallback(async (nextFilter: SessionFilter) => {
    setOverviewLoading(true)
    setOverviewError(null)
    try {
      const search = new URLSearchParams()
      if (nextFilter.storeId) search.set("storeId", nextFilter.storeId)
      if (nextFilter.liveRoomId) search.set("liveRoomId", nextFilter.liveRoomId)
      const query = search.toString() ? `?${search.toString()}` : ""
      const data = await adminFetch<{ analytics: LiveOverviewAnalytics }>(
        `/admin/live/analytics/overview${query}`
      )
      setOverview(data.analytics)
    } catch (error) {
      setOverviewError(error instanceof Error ? error.message : "加载复盘汇总失败")
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const loadSessionAnalytics = useCallback(async (sessionId: string) => {
    setAnalyticsLoading(true)
    try {
      const data = await adminFetch<{ analytics: LiveSessionAnalytics }>(
        `/admin/live/sessions/${encodeURIComponent(sessionId)}/analytics`
      )
      setAnalytics(data.analytics)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载场次漏斗失败")
    } finally {
      setAnalyticsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview(filter)
  }, [loadOverview, filter])

  useEffect(() => {
    if (!selectedSessionId) {
      setAnalytics(null)
      return
    }
    void loadSessionAnalytics(selectedSessionId)
  }, [selectedSessionId, loadSessionAnalytics])

  function handleApplyFilter() {
    setFilter({
      storeId: optionalText(storeIdInput),
      liveRoomId: optionalText(roomIdInput),
    })
  }

  async function exportMessages() {
    if (!selectedSessionId) return
    setBusyKey("export-messages")
    try {
      const data = await adminFetch<{ items: LiveMessage[] }>(
        `/admin/live/sessions/${encodeURIComponent(selectedSessionId)}/messages?auditStatusId=ALL&limit=500`
      )
      downloadCsv(
        `live-messages-${selectedSessionId}.csv`,
        [
          "消息ID",
          "时间",
          "角色",
          "类型",
          "内容",
          "审核状态",
          "过滤/AI标识",
          "审核人",
          "审核时间",
        ],
        (data.items ?? []).map((m) => [
          m.liveMessageId,
          formatTime(m.createdDate),
          m.roleTypeId,
          m.msgType,
          m.content,
          m.auditStatusId,
          m.filteredFlag,
          m.auditedByUserLogin,
          formatTime(m.auditedDate),
        ])
      )
      toast.success("弹幕审计 CSV 已导出")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出弹幕失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function exportCoupons() {
    if (!selectedSessionId) return
    setBusyKey("export-coupons")
    try {
      const data = await adminFetch<{ items: LiveCouponGrant[] }>(
        `/admin/live/sessions/${encodeURIComponent(selectedSessionId)}/coupons`
      )
      downloadCsv(
        `live-coupons-${selectedSessionId}.csv`,
        ["发券ID", "促销ID", "券码", "领取人", "状态", "发放时间", "领取时间", "核销时间", "订单号"],
        (data.items ?? []).map((g) => [
          g.couponGrantId,
          g.productPromoId,
          g.couponCode,
          g.partyId,
          g.grantStatusId,
          formatTime(g.grantedDate),
          formatTime(g.claimedDate),
          formatTime(g.usedDate),
          g.orderId,
        ])
      )
      toast.success("发券记录 CSV 已导出")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出发券记录失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function exportAttributions() {
    if (!selectedSessionId) return
    setBusyKey("export-attributions")
    try {
      const data = await adminFetch<{ items: AttributionRecord[] }>(
        `/admin/live/attributions?session_id=${encodeURIComponent(selectedSessionId)}&limit=200`
      )
      downloadCsv(
        `live-attributions-${selectedSessionId}.csv`,
        ["Medusa订单", "OFBiz订单", "场次", "直播间", "主播类型", "归因状态", "错误", "下单时间"],
        (data.items ?? []).map((r) => [
          r.order_id,
          r.ofbiz_order_id,
          r.live_session_id,
          r.live_room_id,
          r.anchor_type,
          r.status,
          r.last_error,
          formatTime(r.created_at),
        ])
      )
      toast.success("订单归因 CSV 已导出")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出归因记录失败")
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <Heading level="h1">直播数据看板与复盘</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              多场次汇总与单场转化漏斗（观看 → 互动 → 点击 → 成交 → GMV），数值与 OFBiz analytics 端点同源
            </Text>
          </div>
          <div className="flex items-center gap-x-2">
            <Button size="small" variant="secondary" onClick={() => void loadOverview(filter)} disabled={overviewLoading}>
              <ArrowPath />
              刷新
            </Button>
            <Link
              to="/live"
              className="inline-flex items-center gap-x-1 rounded-md border border-ui-border-base px-2.5 py-1.5 text-sm text-ui-fg-base hover:bg-ui-bg-subtle"
            >
              返回运营台
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 bg-ui-bg-subtle px-6 py-4">
          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
            店铺 storeId（可选）
            <input
              className={`${inputClass} w-40`}
              value={storeIdInput}
              placeholder="留空为全量"
              onChange={(e) => setStoreIdInput(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
            直播间 liveRoomId（可选）
            <input
              className={`${inputClass} w-56`}
              value={roomIdInput}
              placeholder="LIVE-ROOM-9000"
              onChange={(e) => setRoomIdInput(e.target.value)}
            />
          </label>
          <Button size="small" onClick={handleApplyFilter}>
            查询
          </Button>
          {overview?.generatedAt && (
            <Text size="small" className="ml-auto text-ui-fg-subtle">
              统计口径校准时间：{formatTime(overview.calibratedAt)}
            </Text>
          )}
        </div>

        {overviewError ? (
          <Text className="px-6 py-4 text-ui-fg-error">{overviewError}</Text>
        ) : overviewLoading ? (
          <Text className="px-6 py-4 text-ui-fg-subtle">加载复盘汇总…</Text>
        ) : overview ? (
          <>
            <div className="grid grid-cols-2 gap-3 px-6 py-4 md:grid-cols-5">
              <MetricCard
                label="场次 / 直播中"
                value={`${overview.totals.sessionCount} / ${overview.totals.liveSessionCount}`}
              />
              <MetricCard label="累计观看" value={`${overview.totals.totalViewCount}`} />
              <MetricCard label="互动消息" value={`${overview.totals.messageCount}`} />
              <MetricCard label="商品点击" value={`${overview.totals.clickCount}`} />
              <MetricCard label="成交订单" value={`${overview.totals.orderCount}`} />
              <MetricCard label="成交 GMV" value={formatAmount(overview.totals.gmvAmount)} />
              <MetricCard label="发券数" value={`${overview.totals.couponGrantCount}`} />
              <MetricCard
                label="归因订单数"
                value={`${overview.totals.attributedOrders}`}
                hint="OrderAttribute LIVE_SESSION_ID"
              />
            </div>

            {overview.sessions.length === 0 ? (
              <Text className="px-6 py-4 text-ui-fg-subtle">当前筛选条件下暂无直播场次</Text>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-6 py-2 text-left font-medium">场次</th>
                      <th className="px-4 py-2 text-left font-medium">状态</th>
                      <th className="px-4 py-2 text-left font-medium">观看 / 峰值</th>
                      <th className="px-4 py-2 text-left font-medium">消息</th>
                      <th className="px-4 py-2 text-left font-medium">点击</th>
                      <th className="px-4 py-2 text-left font-medium">订单</th>
                      <th className="px-4 py-2 text-left font-medium">GMV</th>
                      <th className="px-4 py-2 text-left font-medium">发券</th>
                      <th className="px-4 py-2 text-left font-medium">归因订单</th>
                      <th className="px-4 py-2 text-right font-medium">复盘</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {overview.sessions.map((row) => {
                      const selected = row.liveSessionId === selectedSessionId
                      return (
                        <tr key={row.liveSessionId} className={selected ? "bg-ui-bg-highlight" : undefined}>
                          <td className="px-6 py-3">
                            <div className="font-mono text-xs">{row.liveSessionId}</div>
                            <div className="text-xs text-ui-fg-subtle">
                              房间 {row.liveRoomId} · 店铺 {row.storeId}
                            </div>
                          </td>
                          <td className="px-4 py-3">{sessionStatusBadge(row.statusId)}</td>
                          <td className="px-4 py-3 text-ui-fg-subtle">
                            {row.totalViewCount} / {row.peakViewerCount}
                          </td>
                          <td className="px-4 py-3">{row.messageCount}</td>
                          <td className="px-4 py-3">{row.clickCount}</td>
                          <td className="px-4 py-3">{row.orderCount}</td>
                          <td className="px-4 py-3">{formatAmount(row.gmvAmount)}</td>
                          <td className="px-4 py-3">{row.couponGrantCount}</td>
                          <td className="px-4 py-3">{row.attributedOrders}</td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              size="small"
                              variant={selected ? "secondary" : "primary"}
                              onClick={() => setSelectedSessionId(row.liveSessionId)}
                            >
                              {selected ? "查看中" : "看漏斗"}
                            </Button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </Container>

      {selectedSessionId && (
        <Container className="divide-y p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <div>
              <Heading level="h2">场次复盘：{selectedSessionId}</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                {analytics?.calibratedAt ? `统计校准时间 ${formatTime(analytics.calibratedAt)}` : "加载中…"}
              </Text>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <Button
                size="small"
                variant="secondary"
                isLoading={busyKey === "export-messages"}
                onClick={() => void exportMessages()}
              >
                导出弹幕审计 CSV
              </Button>
              <Button
                size="small"
                variant="secondary"
                isLoading={busyKey === "export-coupons"}
                onClick={() => void exportCoupons()}
              >
                导出发券记录 CSV
              </Button>
              <Button
                size="small"
                variant="secondary"
                isLoading={busyKey === "export-attributions"}
                onClick={() => void exportAttributions()}
              >
                导出订单归因 CSV
              </Button>
            </div>
          </div>

          {analyticsLoading || !analytics ? (
            <Text className="px-6 py-4 text-ui-fg-subtle">加载场次漏斗…</Text>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 px-6 py-4 md:grid-cols-4">
                <MetricCard label="累计观看" value={`${analytics.summary.totalViewCount}`} hint={`峰值 ${analytics.summary.peakViewerCount}`} />
                <MetricCard label="互动消息" value={`${analytics.summary.messageCount}`} />
                <MetricCard label="商品点击" value={`${analytics.summary.clickCount}`} />
                <MetricCard label="成交订单" value={`${analytics.summary.orderCount}`} hint={`归因订单 ${analytics.summary.attributedOrders}`} />
                <MetricCard label="成交 GMV" value={formatAmount(analytics.summary.gmvAmount)} />
                <MetricCard label="客单价" value={formatAmount(analytics.summary.avgOrderValue)} />
                <MetricCard label="点击成交转化率" value={formatRate(analytics.summary.clickToOrderRate)} />
                <MetricCard
                  label="券发放 / 领取 / 核销"
                  value={`${analytics.summary.couponGrantCount} / ${analytics.summary.couponClaimedCount} / ${analytics.summary.couponUsedCount}`}
                  hint={`领取率 ${formatRate(analytics.summary.couponClaimRate)} · 核销率 ${formatRate(analytics.summary.couponUseRate)}`}
                />
              </div>

              <div className="px-6 py-4">
                <Heading level="h3">转化漏斗</Heading>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                      <tr>
                        <th className="py-2 pr-4 text-left font-medium">阶段</th>
                        <th className="py-2 pr-4 text-left font-medium">数值</th>
                        <th className="py-2 text-left font-medium">相对上一阶段转化率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ui-border-base">
                      {analytics.funnel.map((stage) => (
                        <tr key={stage.stage}>
                          <td className="py-2 pr-4">{FUNNEL_STAGE_LABEL[stage.stage] ?? stage.stage}</td>
                          <td className="py-2 pr-4 font-medium">{formatFunnelValue(stage)}</td>
                          <td className="py-2 text-ui-fg-subtle">
                            {stage.stage === "VIEW" || stage.stage === "GMV"
                              ? "-"
                              : formatRate(stage.conversionFromPrev ?? null)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="px-6 py-4">
                <Heading level="h3">商品转化榜</Heading>
                {analytics.products.length === 0 ? (
                  <Text size="small" className="mt-2 text-ui-fg-subtle">
                    本场小黄车暂无商品
                  </Text>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                        <tr>
                          <th className="py-2 pr-4 text-left font-medium">商品</th>
                          <th className="py-2 pr-4 text-left font-medium">直播价</th>
                          <th className="py-2 pr-4 text-left font-medium">点击</th>
                          <th className="py-2 pr-4 text-left font-medium">成交订单</th>
                          <th className="py-2 pr-4 text-left font-medium">GMV</th>
                          <th className="py-2 pr-4 text-left font-medium">点击成交率</th>
                          <th className="py-2 text-left font-medium">配额 / 已售 / 余量</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ui-border-base">
                        {analytics.products.map((product: LiveAnalyticsProductRow) => (
                          <tr key={product.liveProductId}>
                            <td className="py-2 pr-4">
                              <span className="font-medium">{product.productId}</span>
                              <span className="ml-2 text-xs text-ui-fg-subtle">{product.lpStatusId}</span>
                            </td>
                            <td className="py-2 pr-4">{formatAmount(product.livePrice)}</td>
                            <td className="py-2 pr-4">{product.clickCount}</td>
                            <td className="py-2 pr-4">{product.orderCount}</td>
                            <td className="py-2 pr-4">{formatAmount(product.gmvAmount)}</td>
                            <td className="py-2 pr-4">{formatRate(product.clickToOrderRate ?? null)}</td>
                            <td className="py-2 text-ui-fg-subtle">
                              {product.stockQuota ?? "不限"} / {product.stockSold} / {product.stockRemaining ?? "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-3">
                <div>
                  <Heading level="h3">消息构成</Heading>
                  <div className="mt-2 space-y-1 text-sm">
                    <div>
                      总计 <span className="font-medium">{analytics.messages.total}</span> 条
                    </div>
                    {Object.entries(analytics.messages.byRoleType).map(([role, count]) => (
                      <div key={role} className="text-ui-fg-subtle">
                        {role}：{count}
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <Heading level="h3">审核状态分布</Heading>
                  <div className="mt-2 space-y-1 text-sm">
                    {Object.entries(analytics.messages.byAuditStatus).map(([status, count]) => (
                      <div key={status} className="text-ui-fg-subtle">
                        {status}：{count}
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <Heading level="h3">发券状态分布</Heading>
                  <div className="mt-2 space-y-1 text-sm">
                    <div>
                      总计 <span className="font-medium">{analytics.coupons.total}</span> 张
                    </div>
                    {Object.entries(analytics.coupons.byStatus).map(([status, count]) => (
                      <div key={status} className="text-ui-fg-subtle">
                        {status}：{count}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="px-6 py-4">
                <Heading level="h3">统计口径说明</Heading>
                <ul className="mt-2 space-y-1 text-xs text-ui-fg-subtle">
                  {Object.entries(analytics.caliber).map(([key, text]) => (
                    <li key={key}>
                      <span className="font-medium text-ui-fg-base">{key}</span>：{text}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </Container>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "直播数据看板",
  icon: ChartBar,
})

export default LiveAnalyticsPage
