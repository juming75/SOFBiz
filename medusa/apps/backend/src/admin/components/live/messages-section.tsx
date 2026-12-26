import { useCallback, useEffect, useState } from "react"
import { Badge, Button, Heading, Text, toast } from "@medusajs/ui"
import {
  adminFetch,
  AUDIT_LABEL,
  formatTime,
  inputClass,
  LiveMessage,
  ROLE_LABEL,
} from "./shared"

const FILTERS = [
  { value: "ALL", label: "全部" },
  { value: "MSG_PENDING", label: "待审核" },
  { value: "MSG_VISIBLE", label: "可见" },
  { value: "MSG_BLOCKED", label: "已拦截" },
]

function auditBadge(status?: string | null) {
  if (status === "MSG_VISIBLE") return <Badge size="2xsmall" color="green">可见</Badge>
  if (status === "MSG_BLOCKED") return <Badge size="2xsmall" color="red">已拦截</Badge>
  return <Badge size="2xsmall" color="orange">{AUDIT_LABEL[status ?? ""] ?? status ?? "待审"}</Badge>
}

const MessagesSection = ({ sessionId }: { sessionId: string }) => {
  const [messages, setMessages] = useState<LiveMessage[]>([])
  const [filter, setFilter] = useState("ALL")
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const load = useCallback(
    async (auditStatusId: string) => {
      setLoading(true)
      try {
        const data = await adminFetch<{ items: LiveMessage[] }>(
          `/admin/live/sessions/${encodeURIComponent(sessionId)}/messages?auditStatusId=${encodeURIComponent(auditStatusId)}&limit=200`
        )
        setMessages((data.items ?? []).slice().reverse())
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "加载弹幕失败")
      } finally {
        setLoading(false)
      }
    },
    [sessionId]
  )

  useEffect(() => {
    void load(filter)
  }, [load, filter])

  async function handleModerate(message: LiveMessage, action: "APPROVE" | "BLOCK") {
    if (action === "BLOCK") {
      const confirmed = window.confirm(`确认拦截该条弹幕？\n\n${message.content.slice(0, 120)}`)
      if (!confirmed) return
    }
    setBusyKey(`${action}:${message.liveMessageId}`)
    try {
      await adminFetch(`/admin/live/messages/${encodeURIComponent(message.liveMessageId)}/moderate?sessionId=${encodeURIComponent(sessionId)}`, {
        method: "POST",
        body: JSON.stringify({ action }),
      })
      toast.success(action === "APPROVE" ? "已通过，观众端可见" : "已拦截，观众端不可见")
      await load(filter)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "审核操作失败")
    } finally {
      setBusyKey(null)
    }
  }

  const pendingCount = messages.filter((m) => m.auditStatusId === "MSG_PENDING").length

  return (
    <div className="divide-y">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <Heading level="h2">弹幕审核与处置</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            PRE_MODERATE 房间观众消息先审后显；通过/拦截会记录审核人与审核时间（OFBiz auditedByUserLogin / auditedDate）
          </Text>
        </div>
        <div className="flex items-center gap-x-2">
          <select
            className={`${inputClass} w-32`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {FILTERS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <Button size="small" variant="secondary" onClick={() => void load(filter)} disabled={loading}>
            刷新
          </Button>
        </div>
      </div>

      <div className="px-6 py-2 text-xs text-ui-fg-subtle">
        当前列表 {messages.length} 条，其中待审 {pendingCount} 条；AI 虚拟主播消息带 filteredFlag=Y 标识
      </div>

      {loading ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">加载弹幕…</Text>
      ) : messages.length === 0 ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">当前筛选条件下暂无消息</Text>
      ) : (
        <div className="max-h-[520px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 border-b border-ui-border-base bg-ui-bg-base text-ui-fg-subtle">
              <tr>
                <th className="px-6 py-2 text-left font-medium">时间</th>
                <th className="px-4 py-2 text-left font-medium">角色</th>
                <th className="px-4 py-2 text-left font-medium">内容</th>
                <th className="px-4 py-2 text-left font-medium">审核状态</th>
                <th className="px-4 py-2 text-left font-medium">审核留痕</th>
                <th className="px-4 py-2 text-right font-medium">处置</th>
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
                    {message.filteredFlag === "Y" && (
                      <Badge size="2xsmall" color="purple" className="ml-1">
                        AI/过滤
                      </Badge>
                    )}
                  </td>
                  <td className="max-w-[420px] px-4 py-2">
                    <span className="line-clamp-3">{message.content}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">{auditBadge(message.auditStatusId)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-ui-fg-subtle">
                    {message.auditedByUserLogin
                      ? `${message.auditedByUserLogin} · ${formatTime(message.auditedDate)}`
                      : "-"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">
                    <div className="flex justify-end gap-x-1">
                      {message.auditStatusId !== "MSG_VISIBLE" && (
                        <Button
                          size="small"
                          isLoading={busyKey === `APPROVE:${message.liveMessageId}`}
                          onClick={() => void handleModerate(message, "APPROVE")}
                        >
                          通过
                        </Button>
                      )}
                      {message.auditStatusId !== "MSG_BLOCKED" && (
                        <Button
                          size="small"
                          variant="secondary"
                          isLoading={busyKey === `BLOCK:${message.liveMessageId}`}
                          onClick={() => void handleModerate(message, "BLOCK")}
                        >
                          拦截
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default MessagesSection
