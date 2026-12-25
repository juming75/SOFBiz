import { useCallback, useEffect, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, ChartBar, PlaySolid, StopCircleSolid } from "@medusajs/icons"
import { Badge, Button, Container, Heading, Text, toast } from "@medusajs/ui"

interface LiveSession {
  liveSessionId: string
  liveRoomId: string
  storeId: string
  sessionSeq?: number | null
  statusId: string
  totalViewCount?: number | null
  peakViewerCount?: number | null
  actualStartDate?: string | null
  actualEndDate?: string | null
}

interface LiveRoom {
  liveRoomId: string
  storeId: string
  roomName: string
  hostType: string
  statusId: string
  sessions: LiveSession[]
}

interface LiveProduct {
  liveProductId: string
  productId: string
  displaySeq?: number | null
  livePrice?: number | string | null
  stockQuota?: number | null
  stockSold?: number | null
  clickCount?: number | null
  orderCount?: number | null
  gmvAmount?: number | string | null
  lpStatusId?: string | null
}

interface LiveMessage {
  liveMessageId: string
  roleTypeId: string
  msgType: string
  content: string
  auditStatusId?: string | null
  filteredFlag?: string | null
  createdDate?: string | null
}

interface AttributionRecord {
  id: string
  order_id: string
  live_session_id: string
  live_room_id?: string | null
  anchor_type: string
  status: "pending" | "synced" | "failed"
  ofbiz_order_id?: string | null
  last_error?: string | null
  created_at?: string | null
}

interface AttributionSummary {
  total: number
  byStatus: Record<string, number>
  bySession: Record<string, { total: number; synced: number; failed: number; pending: number }>
}

const SESSION_STATUS_LABEL: Record<string, string> = {
  LS_SCHEDULED: "预告中",
  LS_LIVE: "直播中",
  LS_ENDED: "已结束",
  LS_CANCELLED: "已取消",
}

const AUDIT_LABEL: Record<string, string> = {
  MSG_VISIBLE: "可见",
  MSG_PENDING: "待审",
  MSG_BLOCKED: "已拦截",
}

const ROLE_LABEL: Record<string, string> = {
  VIEWER: "观众",
  ROBOT: "AI 主播",
  HOST: "主播",
  SYSTEM: "系统",
}

function statusBadge(status: string) {
  if (status === "LS_LIVE") return <Badge size="2xsmall" color="green">直播中</Badge>
  if (status === "LS_ENDED") return <Badge size="2xsmall" color="grey">已结束</Badge>
  if (status === "LS_CANCELLED") return <Badge size="2xsmall" color="red">已取消</Badge>
  return <Badge size="2xsmall" color="orange">{SESSION_STATUS_LABEL[status] ?? status}</Badge>
}

function attributionBadge(status: AttributionRecord["status"]) {
  if (status === "synced") return <Badge size="2xsmall" color="green">已回写</Badge>
  if (status === "failed") return <Badge size="2xsmall" color="red">失败</Badge>
  return <Badge size="2xsmall" color="orange">待回写</Badge>
}

function formatAmount(value?: number | string | null) {
  if (value === null || value === undefined || value === "") return "-"
  const n = Number(value)
  return Number.isFinite(n) ? `¥${n.toFixed(2)}` : String(value)
}

function formatTime(value?: string | null) {
  if (!value) return "-"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString("zh-CN", { hour12: false })
}

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(typeof body.message === "string" ? body.message : `请求失败 (${res.status})`)
  }
  return body as T
}

const LiveConsolePage = () => {
  const [rooms, setRooms] = useState<LiveRoom[]>([])
  const [roomsLoading, setRoomsLoading] = useState(true)
  const [roomsError, setRoomsError] = useState<string | null>(null)

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [products, setProducts] = useState<LiveProduct[]>([])
  const [messages, setMessages] = useState<LiveMessage[]>([])
  const [attributions, setAttributions] = useState<AttributionRecord[]>([])
  const [summary, setSummary] = useState<AttributionSummary | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadRooms = useCallback(async () => {
    setRoomsLoading(true)
    setRoomsError(null)
    try {
      const data = await adminFetch<{ rooms: LiveRoom[] }>("/admin/live/rooms")
      setRooms(data.rooms ?? [])
    } catch (error) {
      setRoomsError(error instanceof Error ? error.message : "加载直播间失败")
    } finally {
      setRoomsLoading(false)
    }
  }, [])

  const loadSessionDetail = useCallback(async (sessionId: string) => {
    setDetailLoading(true)
    try {
      const [productData, messageData, attributionData] = await Promise.all([
        adminFetch<{ items: LiveProduct[] }>(`/admin/live/sessions/${encodeURIComponent(sessionId)}/products`),
        adminFetch<{ items: LiveMessage[] }>(
          `/admin/live/sessions/${encodeURIComponent(sessionId)}/messages?auditStatusId=ALL&limit=100`
        ),
        adminFetch<{ items: AttributionRecord[]; summary: AttributionSummary }>(
          `/admin/live/attributions?session_id=${encodeURIComponent(sessionId)}&limit=50`
        ),
      ])
      setProducts(productData.items ?? [])
      setMessages((messageData.items ?? []).slice().reverse())
      setAttributions(attributionData.items ?? [])
      setSummary(attributionData.summary ?? null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载场次详情失败")
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRooms()
  }, [loadRooms])

  useEffect(() => {
    if (!selectedSessionId) return
    void loadSessionDetail(selectedSessionId)
  }, [selectedSessionId, loadSessionDetail])

  const allSessions = rooms.flatMap((room) =>
    room.sessions.map((session) => ({ ...session, roomName: room.roomName }))
  )
  const selectedSession = allSessions.find((s) => s.liveSessionId === selectedSessionId) ?? null

  async function handleToggleLive(session: LiveSession, action: "start" | "end") {
    const key = `${action}:${session.liveSessionId}`
    setBusyKey(key)
    try {
      await adminFetch(`/admin/live/sessions/${encodeURIComponent(session.liveSessionId)}/${action}`, {
        method: "POST",
        body: "{}",
      })
      toast.success(action === "start" ? "已开播" : "已关播")
      await loadRooms()
      if (selectedSessionId === session.liveSessionId) {
        await loadSessionDetail(session.liveSessionId)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleRetry(record: AttributionRecord) {
    setBusyKey(`retry:${record.id}`)
    try {
      await adminFetch("/admin/live/attributions", {
        method: "POST",
        body: JSON.stringify({ action: "retry", attribution_id: record.id }),
      })
      toast.success(`订单 ${record.order_id} 归因已回写 OFBiz`)
      if (selectedSessionId) await loadSessionDetail(selectedSessionId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "重试失败")
      if (selectedSessionId) await loadSessionDetail(selectedSessionId)
    } finally {
      setBusyKey(null)
    }
  }

  async function handleReconcile() {
    if (!selectedSessionId) return
    setBusyKey("reconcile")
    try {
      await adminFetch("/admin/live/attributions", {
        method: "POST",
        body: JSON.stringify({ action: "reconcile", live_session_id: selectedSessionId }),
      })
      toast.success("已按归因订单重算小黄车计数")
      await loadSessionDetail(selectedSessionId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "对账校准失败")
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <div>
            <Heading level="h1">直播运营台</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              直播间 / 场次开播控制 · 小黄车计数 · 弹幕审计 · 直播订单归因与对账
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => void loadRooms()}
            disabled={roomsLoading}
          >
            <ArrowPath />
            刷新
          </Button>
        </div>

        {roomsError ? (
          <Text className="px-6 py-4 text-ui-fg-error">{roomsError}</Text>
        ) : roomsLoading ? (
          <Text className="px-6 py-4 text-ui-fg-subtle">加载直播间…</Text>
        ) : allSessions.length === 0 ? (
          <Text className="px-6 py-4 text-ui-fg-subtle">
            暂无直播场次。请先在 OFBiz 侧创建直播间与场次（/rest/carpai/live/rooms、/live/sessions）。
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                <tr>
                  <th className="px-6 py-2 text-left font-medium">直播间 / 场次</th>
                  <th className="px-4 py-2 text-left font-medium">状态</th>
                  <th className="px-4 py-2 text-left font-medium">观看 / 峰值</th>
                  <th className="px-4 py-2 text-left font-medium">开始时间</th>
                  <th className="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ui-border-base">
                {allSessions.map((session) => {
                  const selected = session.liveSessionId === selectedSessionId
                  const isLive = session.statusId === "LS_LIVE"
                  return (
                    <tr
                      key={session.liveSessionId}
                      className={selected ? "bg-ui-bg-highlight" : undefined}
                    >
                      <td className="px-6 py-3">
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => setSelectedSessionId(session.liveSessionId)}
                        >
                          <span className="font-medium">{session.roomName}</span>
                          <span className="ml-2 font-mono text-xs text-ui-fg-subtle">
                            #{session.sessionSeq ?? "-"} · {session.liveSessionId}
                          </span>
                        </button>
                      </td>
                      <td className="px-4 py-3">{statusBadge(session.statusId)}</td>
                      <td className="px-4 py-3 text-ui-fg-subtle">
                        {session.totalViewCount ?? 0} / {session.peakViewerCount ?? 0}
                      </td>
                      <td className="px-4 py-3 text-ui-fg-subtle">
                        {formatTime(session.actualStartDate)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-x-2">
                          {isLive ? (
                            <Button
                              size="small"
                              variant="secondary"
                              isLoading={busyKey === `end:${session.liveSessionId}`}
                              onClick={() => void handleToggleLive(session, "end")}
                            >
                              <StopCircleSolid />
                              关播
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              isLoading={busyKey === `start:${session.liveSessionId}`}
                              onClick={() => void handleToggleLive(session, "start")}
                            >
                              <PlaySolid />
                              开播
                            </Button>
                          )}
                          <Button
                            size="small"
                            variant="transparent"
                            onClick={() => setSelectedSessionId(session.liveSessionId)}
                          >
                            查看
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Container>

      {selectedSession && (
        <>
          <Container className="divide-y p-0">
            <div className="flex items-center justify-between px-6 py-4">
              <div>
                <Heading level="h2">小黄车与归因计数</Heading>
                <Text size="small" className="text-ui-fg-subtle">
                  场次 {selectedSession.liveSessionId} · {statusBadge(selectedSession.statusId)}
                </Text>
              </div>
              <Button
                size="small"
                variant="secondary"
                isLoading={busyKey === "reconcile"}
                onClick={() => void handleReconcile()}
              >
                <ArrowPath />
                对账校准
              </Button>
            </div>
            {detailLoading ? (
              <Text className="px-6 py-4 text-ui-fg-subtle">加载中…</Text>
            ) : products.length === 0 ? (
              <Text className="px-6 py-4 text-ui-fg-subtle">本场小黄车暂无商品</Text>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-6 py-2 text-left font-medium">商品</th>
                      <th className="px-4 py-2 text-left font-medium">直播价</th>
                      <th className="px-4 py-2 text-left font-medium">配额 / 已售</th>
                      <th className="px-4 py-2 text-left font-medium">点击</th>
                      <th className="px-4 py-2 text-left font-medium">成交订单</th>
                      <th className="px-4 py-2 text-left font-medium">GMV（订单归因）</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {products.map((product) => (
                      <tr key={product.liveProductId}>
                        <td className="px-6 py-3">
                          <span className="font-medium">{product.productId}</span>
                          <span className="ml-2 text-xs text-ui-fg-subtle">{product.lpStatusId}</span>
                        </td>
                        <td className="px-4 py-3">{formatAmount(product.livePrice)}</td>
                        <td className="px-4 py-3 text-ui-fg-subtle">
                          {product.stockQuota ?? "-"} / {product.stockSold ?? 0}
                        </td>
                        <td className="px-4 py-3">{product.clickCount ?? 0}</td>
                        <td className="px-4 py-3">{product.orderCount ?? 0}</td>
                        <td className="px-4 py-3">{formatAmount(product.gmvAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Container>

          <Container className="divide-y p-0">
            <div className="flex items-center justify-between px-6 py-4">
              <div>
                <Heading level="h2">订单归因</Heading>
                <Text size="small" className="text-ui-fg-subtle">
                  下单后由 order.placed 订阅器回写 OFBiz OrderAttribute；失败可单条重试或整场对账校准
                </Text>
              </div>
              {summary && (
                <Text size="small" className="text-ui-fg-subtle">
                  合计 {summary.total} · 已回写 {summary.byStatus.synced ?? 0} · 待回写{" "}
                  {summary.byStatus.pending ?? 0} · 失败 {summary.byStatus.failed ?? 0}
                </Text>
              )}
            </div>
            {attributions.length === 0 ? (
              <Text className="px-6 py-4 text-ui-fg-subtle">
                本场暂无归因记录。观众从直播间加购并下单后，这里会出现订单与回写状态。
              </Text>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-ui-border-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-6 py-2 text-left font-medium">Medusa 订单</th>
                      <th className="px-4 py-2 text-left font-medium">OFBiz 订单</th>
                      <th className="px-4 py-2 text-left font-medium">主播类型</th>
                      <th className="px-4 py-2 text-left font-medium">状态</th>
                      <th className="px-4 py-2 text-left font-medium">错误</th>
                      <th className="px-4 py-2 text-left font-medium">下单时间</th>
                      <th className="px-4 py-2 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {attributions.map((record) => (
                      <tr key={record.id}>
                        <td className="px-6 py-3 font-mono text-xs">{record.order_id}</td>
                        <td className="px-4 py-3 font-mono text-xs">{record.ofbiz_order_id ?? "-"}</td>
                        <td className="px-4 py-3">{record.anchor_type}</td>
                        <td className="px-4 py-3">{attributionBadge(record.status)}</td>
                        <td className="max-w-[220px] truncate px-4 py-3 text-xs text-ui-fg-error">
                          {record.last_error ?? "-"}
                        </td>
                        <td className="px-4 py-3 text-ui-fg-subtle">{formatTime(record.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          {record.status !== "synced" ? (
                            <Button
                              size="small"
                              variant="secondary"
                              isLoading={busyKey === `retry:${record.id}`}
                              onClick={() => void handleRetry(record)}
                            >
                              重试回写
                            </Button>
                          ) : (
                            <Text size="small" className="text-ui-fg-subtle">-</Text>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Container>

          <Container className="divide-y p-0">
            <div className="px-6 py-4">
              <Heading level="h2">弹幕与 AI 回复审计</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                近 100 条（含待审/已拦截），AI 虚拟主播消息带 filteredFlag=Y 标识
              </Text>
            </div>
            {messages.length === 0 ? (
              <Text className="px-6 py-4 text-ui-fg-subtle">本场暂无消息</Text>
            ) : (
              <div className="max-h-[420px] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 border-b border-ui-border-base bg-ui-bg-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-6 py-2 text-left font-medium">时间</th>
                      <th className="px-4 py-2 text-left font-medium">角色</th>
                      <th className="px-4 py-2 text-left font-medium">内容</th>
                      <th className="px-4 py-2 text-left font-medium">审核</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {messages.map((message) => (
                      <tr key={message.liveMessageId}>
                        <td className="whitespace-nowrap px-6 py-2 text-xs text-ui-fg-subtle">
                          {formatTime(message.createdDate)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2">
                          {ROLE_LABEL[message.roleTypeId] ?? message.roleTypeId}
                        </td>
                        <td className="max-w-[520px] px-4 py-2">
                          <span className="line-clamp-2">{message.content}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2">
                          <Badge
                            size="2xsmall"
                            color={message.auditStatusId === "MSG_BLOCKED" ? "red" : "grey"}
                          >
                            {AUDIT_LABEL[message.auditStatusId ?? ""] ?? message.auditStatusId ?? "-"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Container>
        </>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "直播运营台",
  icon: ChartBar,
})

export default LiveConsolePage
