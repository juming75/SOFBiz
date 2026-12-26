import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, ChartBar, PlaySolid, StopCircleSolid } from "@medusajs/icons"
import { Badge, Button, Container, Heading, Text, toast } from "@medusajs/ui"
import CuesSection from "../../components/live/cues-section"
import CartSection from "../../components/live/cart-section"
import MessagesSection from "../../components/live/messages-section"
import RobotConfigsSection from "../../components/live/robot-configs-section"
import {
  adminFetch,
  AttributionRecord,
  AttributionSummary,
  formatTime,
  HOST_TYPE_LABEL,
  inputClass,
  LiveRobotConfig,
  LiveRoom,
  LiveSession,
  MODERATION_MODE_LABEL,
  optionalText,
  QUALIFICATION_STATUS_LABEL,
  RISK_LEVEL_LABEL,
  ROOM_STATUS_LABEL,
  SESSION_STATUS_LABEL,
} from "../../components/live/shared"

interface RoomDraft {
  storeId: string
  roomName: string
  hostType: string
  robotConfigId: string
  moderationMode: string
  categoryRiskLevel: string
  qualificationStatusId: string
  qualificationRef: string
  intro: string
}

interface SessionDraft {
  liveRoomId: string
  scheduledStartDate: string
  statusId: string
}

interface RoomSettingsDraft {
  roomName: string
  hostType: string
  robotConfigId: string
  moderationMode: string
  categoryRiskLevel: string
  qualificationStatusId: string
  qualificationRef: string
}

type DetailTab = "cues" | "cart" | "messages" | "attribution"

const TABS: Array<{ key: DetailTab; label: string }> = [
  { key: "cues", label: "讲解脚本" },
  { key: "cart", label: "小黄车" },
  { key: "messages", label: "弹幕审核" },
  { key: "attribution", label: "订单归因" },
]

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

/** datetime-local 值补秒，匹配 OFBiz parseTs 的 yyyy-MM-dd HH:mm:ss */
function toOfbizDate(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.length === 16 ? `${trimmed}:00` : trimmed
}

const LiveConsolePage = () => {
  const [rooms, setRooms] = useState<LiveRoom[]>([])
  const [roomsLoading, setRoomsLoading] = useState(true)
  const [roomsError, setRoomsError] = useState<string | null>(null)

  const [robotConfigs, setRobotConfigs] = useState<LiveRobotConfig[]>([])
  const [robotConfigsLoading, setRobotConfigsLoading] = useState(true)

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<DetailTab>("cues")
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const [attributions, setAttributions] = useState<AttributionRecord[]>([])
  const [summary, setSummary] = useState<AttributionSummary | null>(null)
  const [attributionLoading, setAttributionLoading] = useState(false)

  const [showRoomForm, setShowRoomForm] = useState(false)
  const [roomDraft, setRoomDraft] = useState<RoomDraft>({
    storeId: "9000",
    roomName: "",
    hostType: "ROBOT",
    robotConfigId: "",
    moderationMode: "AUTO_VISIBLE",
    categoryRiskLevel: "NORMAL",
    qualificationStatusId: "QUAL_PENDING",
    qualificationRef: "",
    intro: "",
  })

  const [showSessionForm, setShowSessionForm] = useState(false)
  const [sessionDraft, setSessionDraft] = useState<SessionDraft>({
    liveRoomId: "",
    scheduledStartDate: "",
    statusId: "LS_SCHEDULED",
  })

  const [roomSettings, setRoomSettings] = useState<RoomSettingsDraft>({
    roomName: "",
    hostType: "ROBOT",
    robotConfigId: "",
    moderationMode: "AUTO_VISIBLE",
    categoryRiskLevel: "NORMAL",
    qualificationStatusId: "QUAL_PENDING",
    qualificationRef: "",
  })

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

  const loadRobotConfigs = useCallback(async (storeId: string) => {
    if (!storeId) {
      setRobotConfigs([])
      setRobotConfigsLoading(false)
      return
    }
    setRobotConfigsLoading(true)
    try {
      const data = await adminFetch<{ items: LiveRobotConfig[] }>(
        `/admin/live/robot-configs?storeId=${encodeURIComponent(storeId)}`
      )
      setRobotConfigs(data.items ?? [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载机器人配置失败")
    } finally {
      setRobotConfigsLoading(false)
    }
  }, [])

  const loadAttribution = useCallback(async (sessionId: string) => {
    setAttributionLoading(true)
    try {
      const data = await adminFetch<{ items: AttributionRecord[]; summary: AttributionSummary }>(
        `/admin/live/attributions?session_id=${encodeURIComponent(sessionId)}&limit=50`
      )
      setAttributions(data.items ?? [])
      setSummary(data.summary ?? null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载订单归因失败")
    } finally {
      setAttributionLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRooms()
  }, [loadRooms])

  useEffect(() => {
    if (!selectedSessionId) {
      setAttributions([])
      setSummary(null)
      return
    }
    void loadAttribution(selectedSessionId)
  }, [selectedSessionId, loadAttribution])

  const allSessions = rooms.flatMap((room) =>
    room.sessions.map((session) => ({ ...session, roomName: room.roomName }))
  )
  const selectedSession = allSessions.find((s) => s.liveSessionId === selectedSessionId) ?? null
  const selectedRoom = selectedSession
    ? rooms.find((room) => room.liveRoomId === selectedSession.liveRoomId) ?? null
    : null
  // 机器人配置含内部提示词/过滤词表，列表接口按店铺授权查询
  const robotStoreId = selectedRoom?.storeId ?? rooms[0]?.storeId ?? ""

  useEffect(() => {
    void loadRobotConfigs(robotStoreId)
  }, [robotStoreId, loadRobotConfigs])

  useEffect(() => {
    if (!selectedRoom) return
    setRoomSettings({
      roomName: selectedRoom.roomName ?? "",
      hostType: selectedRoom.hostType ?? "ROBOT",
      robotConfigId: selectedRoom.robotConfigId ?? "",
      moderationMode: selectedRoom.moderationMode ?? "AUTO_VISIBLE",
      categoryRiskLevel: selectedRoom.categoryRiskLevel ?? "NORMAL",
      qualificationStatusId: selectedRoom.qualificationStatusId ?? "QUAL_PENDING",
      qualificationRef: selectedRoom.qualificationRef ?? "",
    })
  }, [
    selectedRoom?.liveRoomId,
    selectedRoom?.roomName,
    selectedRoom?.hostType,
    selectedRoom?.robotConfigId,
    selectedRoom?.moderationMode,
    selectedRoom?.categoryRiskLevel,
    selectedRoom?.qualificationStatusId,
    selectedRoom?.qualificationRef,
  ])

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
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleCreateRoom() {
    const storeId = optionalText(roomDraft.storeId)
    if (!storeId) {
      toast.error("请填写店铺 storeId")
      return
    }
    setBusyKey("create-room")
    try {
      const payload: Record<string, unknown> = {
        storeId,
        hostType: roomDraft.hostType,
        moderationMode: roomDraft.moderationMode,
        categoryRiskLevel: roomDraft.categoryRiskLevel,
        qualificationStatusId: roomDraft.qualificationStatusId,
      }
      const roomName = optionalText(roomDraft.roomName)
      if (roomName) payload.roomName = roomName
      const intro = optionalText(roomDraft.intro)
      if (intro) payload.intro = intro
      const robotConfigId = optionalText(roomDraft.robotConfigId)
      if (robotConfigId) payload.robotConfigId = robotConfigId
      const qualificationRef = optionalText(roomDraft.qualificationRef)
      if (qualificationRef) payload.qualificationRef = qualificationRef
      const data = await adminFetch<{ room: LiveRoom }>("/admin/live/rooms", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      toast.success(`直播间已创建：${data.room.roomName ?? data.room.liveRoomId}`)
      setShowRoomForm(false)
      setRoomDraft({ ...roomDraft, roomName: "", intro: "" })
      await loadRooms()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建直播间失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleCreateSession() {
    const liveRoomId = optionalText(sessionDraft.liveRoomId)
    if (!liveRoomId) {
      toast.error("请选择直播间")
      return
    }
    setBusyKey("create-session")
    try {
      const payload: Record<string, unknown> = { liveRoomId, statusId: sessionDraft.statusId }
      const scheduled = toOfbizDate(sessionDraft.scheduledStartDate)
      if (scheduled) payload.scheduledStartDate = scheduled
      const data = await adminFetch<{ session: LiveSession }>("/admin/live/sessions", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      toast.success(`场次已创建：${data.session.liveSessionId}`)
      setShowSessionForm(false)
      setSessionDraft({ ...sessionDraft, scheduledStartDate: "" })
      await loadRooms()
      setSelectedSessionId(data.session.liveSessionId)
      setActiveTab("cues")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建场次失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleSaveRoomSettings() {
    if (!selectedRoom) return
    setBusyKey("save-room")
    try {
      await adminFetch(`/admin/live/rooms/${encodeURIComponent(selectedRoom.liveRoomId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          roomName: roomSettings.roomName,
          hostType: roomSettings.hostType,
          robotConfigId: roomSettings.robotConfigId,
          moderationMode: roomSettings.moderationMode,
          categoryRiskLevel: roomSettings.categoryRiskLevel,
          qualificationStatusId: roomSettings.qualificationStatusId,
          qualificationRef: roomSettings.qualificationRef,
        }),
      })
      toast.success("直播间设置已保存（审核模式/资质/机器人绑定立即生效）")
      await loadRooms()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存直播间设置失败")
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
      if (selectedSessionId) await loadAttribution(selectedSessionId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "重试失败")
      if (selectedSessionId) await loadAttribution(selectedSessionId)
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <Heading level="h1">直播运营台</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              直播间 / 场次开播控制 · 脚本 cue 编排 · 小黄车选品改价 · 弹幕审核 · 机器人配置 · 订单归因
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-x-2">
            <Button size="small" variant="secondary" onClick={() => void loadRooms()} disabled={roomsLoading}>
              <ArrowPath />
              刷新
            </Button>
            <Button size="small" variant="secondary" onClick={() => setShowRoomForm((v) => !v)}>
              {showRoomForm ? "收起" : "新建直播间"}
            </Button>
            <Button
              size="small"
              variant="secondary"
              onClick={() => setShowSessionForm((v) => !v)}
              disabled={rooms.length === 0}
            >
              {showSessionForm ? "收起" : "新建场次"}
            </Button>
            <Link
              to="/live/analytics"
              className="inline-flex items-center gap-x-1 rounded-md border border-ui-border-base px-2.5 py-1.5 text-sm text-ui-fg-base hover:bg-ui-bg-subtle"
            >
              <ChartBar />
              数据看板
            </Link>
          </div>
        </div>

        {showRoomForm && (
          <div className="space-y-3 bg-ui-bg-subtle px-6 py-4">
            <Heading level="h3">新建直播间（一店一间）</Heading>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                店铺 storeId（唯一）
                <input
                  className={inputClass}
                  value={roomDraft.storeId}
                  onChange={(e) => setRoomDraft({ ...roomDraft, storeId: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                直播间名称
                <input
                  className={inputClass}
                  value={roomDraft.roomName}
                  placeholder="CarpAI 工业品直播厅"
                  onChange={(e) => setRoomDraft({ ...roomDraft, roomName: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                主播类型
                <select
                  className={inputClass}
                  value={roomDraft.hostType}
                  onChange={(e) => setRoomDraft({ ...roomDraft, hostType: e.target.value })}
                >
                  {Object.keys(HOST_TYPE_LABEL).map((type) => (
                    <option key={type} value={type}>
                      {HOST_TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                弹幕审核模式
                <select
                  className={inputClass}
                  value={roomDraft.moderationMode}
                  onChange={(e) => setRoomDraft({ ...roomDraft, moderationMode: e.target.value })}
                >
                  {Object.keys(MODERATION_MODE_LABEL).map((mode) => (
                    <option key={mode} value={mode}>
                      {MODERATION_MODE_LABEL[mode]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                绑定机器人配置
                <select
                  className={inputClass}
                  value={roomDraft.robotConfigId}
                  onChange={(e) => setRoomDraft({ ...roomDraft, robotConfigId: e.target.value })}
                >
                  <option value="">暂不绑定</option>
                  {robotConfigs.map((config) => (
                    <option key={config.robotConfigId} value={config.robotConfigId}>
                      {config.configName}（{config.robotConfigId}）
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                经营类目风险等级
                <select
                  className={inputClass}
                  value={roomDraft.categoryRiskLevel}
                  onChange={(e) => setRoomDraft({ ...roomDraft, categoryRiskLevel: e.target.value })}
                >
                  {Object.keys(RISK_LEVEL_LABEL).map((level) => (
                    <option key={level} value={level}>
                      {RISK_LEVEL_LABEL[level]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                类目资质审核状态
                <select
                  className={inputClass}
                  value={roomDraft.qualificationStatusId}
                  onChange={(e) => setRoomDraft({ ...roomDraft, qualificationStatusId: e.target.value })}
                >
                  {Object.keys(QUALIFICATION_STATUS_LABEL).map((status) => (
                    <option key={status} value={status}>
                      {QUALIFICATION_STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                资质证明引用（许可证号/附件链接）
                <input
                  className={inputClass}
                  value={roomDraft.qualificationRef}
                  placeholder="受限类目必填，如 许可证编号或审核单号"
                  onChange={(e) => setRoomDraft({ ...roomDraft, qualificationRef: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                直播间简介
                <input
                  className={inputClass}
                  value={roomDraft.intro}
                  placeholder="工业品直播讲解与专属价"
                  onChange={(e) => setRoomDraft({ ...roomDraft, intro: e.target.value })}
                />
              </label>
            </div>
            <div className="flex justify-end gap-x-2">
              <Button size="small" variant="transparent" onClick={() => setShowRoomForm(false)}>
                取消
              </Button>
              <Button size="small" isLoading={busyKey === "create-room"} onClick={() => void handleCreateRoom()}>
                创建直播间
              </Button>
            </div>
          </div>
        )}

        {showSessionForm && (
          <div className="space-y-3 bg-ui-bg-subtle px-6 py-4">
            <Heading level="h3">新建直播场次</Heading>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                所属直播间
                <select
                  className={inputClass}
                  value={sessionDraft.liveRoomId}
                  onChange={(e) => setSessionDraft({ ...sessionDraft, liveRoomId: e.target.value })}
                >
                  <option value="">请选择直播间</option>
                  {rooms.map((room) => (
                    <option key={room.liveRoomId} value={room.liveRoomId}>
                      {room.roomName}（{room.storeId}）
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                计划开播时间（留空取当前）
                <input
                  className={inputClass}
                  type="datetime-local"
                  value={sessionDraft.scheduledStartDate}
                  onChange={(e) => setSessionDraft({ ...sessionDraft, scheduledStartDate: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                初始状态
                <select
                  className={inputClass}
                  value={sessionDraft.statusId}
                  onChange={(e) => setSessionDraft({ ...sessionDraft, statusId: e.target.value })}
                >
                  <option value="LS_SCHEDULED">已预告</option>
                  <option value="LS_LIVE">直播中（直接开播）</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-x-2">
              <Button size="small" variant="transparent" onClick={() => setShowSessionForm(false)}>
                取消
              </Button>
              <Button size="small" isLoading={busyKey === "create-session"} onClick={() => void handleCreateSession()}>
                创建场次
              </Button>
            </div>
          </div>
        )}

        {roomsError ? (
          <Text className="px-6 py-4 text-ui-fg-error">{roomsError}</Text>
        ) : roomsLoading ? (
          <Text className="px-6 py-4 text-ui-fg-subtle">加载直播间…</Text>
        ) : allSessions.length === 0 ? (
          <Text className="px-6 py-4 text-ui-fg-subtle">
            暂无直播场次。点击「新建直播间」创建房间（一店一间），再「新建场次」开始编排。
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
                    <tr key={session.liveSessionId} className={selected ? "bg-ui-bg-highlight" : undefined}>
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
                      <td className="px-4 py-3 text-ui-fg-subtle">{formatTime(session.actualStartDate)}</td>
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
            <div className="flex flex-wrap items-end justify-between gap-3 px-6 py-4">
              <div>
                <Heading level="h2">直播间设置</Heading>
                <Text size="small" className="text-ui-fg-subtle">
                  房间 {selectedRoom?.liveRoomId ?? selectedSession.liveRoomId} ·{" "}
                  {ROOM_STATUS_LABEL[selectedRoom?.statusId ?? ""] ?? selectedRoom?.statusId ?? "-"}
                </Text>
              </div>
              <Button
                size="small"
                variant="secondary"
                isLoading={busyKey === "save-room"}
                onClick={() => void handleSaveRoomSettings()}
              >
                保存房间设置
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-3 px-6 py-4 md:grid-cols-4">
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                直播间名称
                <input
                  className={inputClass}
                  value={roomSettings.roomName}
                  onChange={(e) => setRoomSettings({ ...roomSettings, roomName: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                主播类型
                <select
                  className={inputClass}
                  value={roomSettings.hostType}
                  onChange={(e) => setRoomSettings({ ...roomSettings, hostType: e.target.value })}
                >
                  {Object.keys(HOST_TYPE_LABEL).map((type) => (
                    <option key={type} value={type}>
                      {HOST_TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                绑定机器人配置
                <select
                  className={inputClass}
                  value={roomSettings.robotConfigId}
                  onChange={(e) => setRoomSettings({ ...roomSettings, robotConfigId: e.target.value })}
                >
                  <option value="">暂不绑定</option>
                  {robotConfigs.map((config) => (
                    <option key={config.robotConfigId} value={config.robotConfigId}>
                      {config.configName}（{config.robotConfigId}）
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                弹幕审核模式
                <select
                  className={inputClass}
                  value={roomSettings.moderationMode}
                  onChange={(e) => setRoomSettings({ ...roomSettings, moderationMode: e.target.value })}
                >
                  {Object.keys(MODERATION_MODE_LABEL).map((mode) => (
                    <option key={mode} value={mode}>
                      {MODERATION_MODE_LABEL[mode]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                经营类目风险等级
                <select
                  className={inputClass}
                  value={roomSettings.categoryRiskLevel}
                  onChange={(e) => setRoomSettings({ ...roomSettings, categoryRiskLevel: e.target.value })}
                >
                  {Object.keys(RISK_LEVEL_LABEL).map((level) => (
                    <option key={level} value={level}>
                      {RISK_LEVEL_LABEL[level]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                类目资质审核状态
                <select
                  className={inputClass}
                  value={roomSettings.qualificationStatusId}
                  onChange={(e) => setRoomSettings({ ...roomSettings, qualificationStatusId: e.target.value })}
                >
                  {Object.keys(QUALIFICATION_STATUS_LABEL).map((status) => (
                    <option key={status} value={status}>
                      {QUALIFICATION_STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle md:col-span-2">
                资质证明引用（许可证号/附件链接/审核单号）
                <input
                  className={inputClass}
                  value={roomSettings.qualificationRef}
                  placeholder="受限类目开播前必须登记并通过审核"
                  onChange={(e) => setRoomSettings({ ...roomSettings, qualificationRef: e.target.value })}
                />
              </label>
            </div>
            {roomSettings.categoryRiskLevel === "RESTRICTED" &&
              roomSettings.qualificationStatusId !== "QUAL_APPROVED" && (
                <div className="mx-6 mb-4 border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  合规拦截提示：当前为受限类目且资质未通过审核（{QUALIFICATION_STATUS_LABEL[roomSettings.qualificationStatusId] ?? roomSettings.qualificationStatusId}），
                  开播与小黄车挂车将被后端以 422/42214 拒绝；请登记资质并将审核状态置为「已通过」。
                </div>
              )}
          </Container>

          <Container className="p-0">
            <div className="flex gap-x-1 border-b border-ui-border-base px-4 pt-2">
              {TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={
                    activeTab === tab.key
                      ? "border-b-2 border-ui-border-interactive px-4 py-2 text-sm font-medium text-ui-fg-base"
                      : "px-4 py-2 text-sm text-ui-fg-subtle hover:text-ui-fg-base"
                  }
                  onClick={() => setActiveTab(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {activeTab === "cues" && <CuesSection sessionId={selectedSession.liveSessionId} />}
            {activeTab === "cart" && <CartSection sessionId={selectedSession.liveSessionId} />}
            {activeTab === "messages" && <MessagesSection sessionId={selectedSession.liveSessionId} />}
            {activeTab === "attribution" && (
              <div className="divide-y">
                <div className="flex items-center justify-between px-6 py-4">
                  <div>
                    <Heading level="h2">订单归因</Heading>
                    <Text size="small" className="text-ui-fg-subtle">
                      下单后由 order.placed 订阅器回写 OFBiz OrderAttribute；失败可单条重试，或到「小黄车」页签做整场对账校准
                    </Text>
                  </div>
                  {summary && (
                    <Text size="small" className="text-ui-fg-subtle">
                      合计 {summary.total} · 已回写 {summary.byStatus.synced ?? 0} · 待回写 {summary.byStatus.pending ?? 0}{" "}
                      · 失败 {summary.byStatus.failed ?? 0}
                    </Text>
                  )}
                </div>
                {attributionLoading ? (
                  <Text className="px-6 py-4 text-ui-fg-subtle">加载归因记录…</Text>
                ) : attributions.length === 0 ? (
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
                                <Text size="small" className="text-ui-fg-subtle">
                                  -
                                </Text>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </Container>
        </>
      )}

      <Container className="p-0">
        <RobotConfigsSection
          configs={robotConfigs}
          loading={robotConfigsLoading}
          onReload={() => void loadRobotConfigs(robotStoreId)}
        />
      </Container>
    </div>
  )
}

export const config = defineRouteConfig({
  label: "直播运营台",
  icon: ChartBar,
})

export default LiveConsolePage
