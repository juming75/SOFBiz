import { useCallback, useEffect, useState } from "react"
import { ArrowPath, MagnifyingGlass } from "@medusajs/icons"
import { Badge, Button, Text } from "@medusajs/ui"
import { ListResponse, erpFetch, formatTime, inputClass } from "./shared"

interface ErpAdminAuditLog {
  id: string
  actor_id: string
  actor_email?: string | null
  action: string
  target_type: string
  target_id?: string | null
  request_id?: string | null
  result: "success" | "failure" | string
  status_code?: number | null
  detail?: Record<string, unknown> | null
  created_at?: string | null
}

const ACTION_OPTIONS = [
  { value: "", label: "全部操作" },
  { value: "order_sync.retry", label: "订单重试" },
  { value: "after_sale.retry", label: "售后重试" },
  { value: "reconciliation.run", label: "触发对账" },
  { value: "settlement.generate", label: "生成/重算结算单" },
  { value: "settlement.confirm", label: "确认结算单" },
]

export default function AuditSection() {
  const [items, setItems] = useState<ErpAdminAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionDraft, setActionDraft] = useState("")
  const [targetDraft, setTargetDraft] = useState("")
  const [appliedAction, setAppliedAction] = useState("")
  const [appliedTarget, setAppliedTarget] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ limit: "100" })
    if (appliedAction) params.set("action", appliedAction)
    if (appliedTarget.trim()) params.set("target_id", appliedTarget.trim())
    try {
      const data = await erpFetch<ListResponse<ErpAdminAuditLog>>(`/admin/erp/audit-logs?${params.toString()}`)
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载操作审计失败")
    } finally {
      setLoading(false)
    }
  }, [appliedAction, appliedTarget])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-2 px-6 py-4">
        <label className="flex w-44 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          操作类型
          <select
            className={inputClass}
            value={actionDraft}
            onChange={(e) => setActionDraft(e.target.value)}
          >
            {ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-64 flex-1 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          目标 ID
          <input
            className={inputClass}
            value={targetDraft}
            onChange={(e) => setTargetDraft(e.target.value)}
            placeholder="订单同步记录 / 售后单 / 对账报告 ID"
          />
        </label>
        <Button
          variant="secondary"
          onClick={() => {
            setAppliedAction(actionDraft)
            setAppliedTarget(targetDraft)
          }}
        >
          <MagnifyingGlass />
          查询
        </Button>
        <Button
          variant="transparent"
          onClick={() => {
            setActionDraft("")
            setTargetDraft("")
            setAppliedAction("")
            setAppliedTarget("")
          }}
        >
          重置
        </Button>
        <Button variant="secondary" onClick={() => void load()}>
          <ArrowPath />
          刷新
        </Button>
      </div>

      <div className="overflow-x-auto px-6 pb-6">
        {loading ? <Text size="small">审计记录加载中…</Text> : null}
        {error ? <Text className="text-ui-fg-error" size="small">{error}</Text> : null}
        {!loading && !error && items.length === 0 ? (
          <div className="rounded-md border border-dashed border-ui-border-base p-6 text-center">
            <Text size="small" className="text-ui-fg-subtle">暂无审计记录。</Text>
          </div>
        ) : null}
        {!loading && !error && items.length > 0 ? (
          <table className="w-full min-w-[980px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-ui-border-base text-xs text-ui-fg-subtle">
                <th className="px-3 py-2">时间</th>
                <th className="px-3 py-2">操作者</th>
                <th className="px-3 py-2">操作</th>
                <th className="px-3 py-2">目标</th>
                <th className="px-3 py-2">结果</th>
                <th className="px-3 py-2">详情</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-ui-border-faint align-top">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-ui-fg-subtle">
                    {formatTime(item.created_at)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{item.actor_email || item.actor_id}</div>
                    <div className="text-xs text-ui-fg-subtle">{item.actor_id}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{item.action}</td>
                  <td className="px-3 py-2">
                    <div className="text-xs">{item.target_type}</div>
                    <div className="break-all font-mono text-xs text-ui-fg-subtle">{item.target_id || "-"}</div>
                  </td>
                  <td className="px-3 py-2">
                    <Badge size="2xsmall" color={item.result === "success" ? "green" : "red"}>
                      {item.result === "success" ? "成功" : "失败"} {item.status_code ? `HTTP ${item.status_code}` : ""}
                    </Badge>
                  </td>
                  <td className="max-w-[360px] px-3 py-2">
                    <pre className="whitespace-pre-wrap break-words rounded bg-ui-bg-subtle p-2 text-[11px] leading-4">
                      {JSON.stringify(item.detail ?? {}, null, 2)}
                    </pre>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </div>
  )
}
