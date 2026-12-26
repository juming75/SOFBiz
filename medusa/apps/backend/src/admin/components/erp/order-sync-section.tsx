import { Fragment, useCallback, useEffect, useState } from "react"
import { ArrowPath, ArrowUturnLeft, MagnifyingGlass } from "@medusajs/icons"
import { Badge, Button, Text, toast } from "@medusajs/ui"
import {
  ErpOrderSync,
  ListResponse,
  ORDER_SYNC_STATUS_LABEL,
  erpFetch,
  formatTime,
  inputClass,
} from "./shared"

const STATUS_OPTIONS = ["pending", "synced", "failed"]

function statusBadge(status: string) {
  if (status === "synced") return <Badge size="2xsmall" color="green">已同步</Badge>
  if (status === "failed") return <Badge size="2xsmall" color="red">同步失败</Badge>
  return <Badge size="2xsmall" color="orange">待同步</Badge>
}

export default function OrderSyncSection() {
  const [items, setItems] = useState<ErpOrderSync[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [statusDraft, setStatusDraft] = useState("")
  const [qDraft, setQDraft] = useState("")
  const [appliedStatus, setAppliedStatus] = useState("")
  const [appliedQ, setAppliedQ] = useState("")

  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ limit: "200" })
    if (appliedStatus) params.set("status", appliedStatus)
    const keyword = appliedQ.trim()
    if (keyword) {
      // 当前后端按 order_id 精确过滤；q 为契约别名，前向兼容支持模糊搜索的版本
      params.set("order_id", keyword)
      params.set("q", keyword)
    }
    try {
      const data = await erpFetch<ListResponse<ErpOrderSync>>(`/admin/erp/order-sync?${params.toString()}`)
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载订单同步记录失败")
    } finally {
      setLoading(false)
    }
  }, [appliedStatus, appliedQ])

  useEffect(() => {
    void load()
  }, [load])

  function applyFilters() {
    setAppliedStatus(statusDraft)
    setAppliedQ(qDraft.trim())
  }

  function resetFilters() {
    setStatusDraft("")
    setQDraft("")
    setAppliedStatus("")
    setAppliedQ("")
  }

  async function handleRetry(record: ErpOrderSync) {
    setBusyId(record.id)
    try {
      await erpFetch("/admin/erp/order-sync", {
        method: "POST",
        body: JSON.stringify({ action: "retry", id: record.id, order_id: record.order_id }),
      })
      toast.success(`订单 ${record.order_id} 已重新触发 OFBiz 同步`)
      await load()
    } catch (e) {
      // 仅展示后端 message，不拼接请求头或任何鉴权信息
      toast.error(e instanceof Error ? e.message : "重试失败")
      await load()
    } finally {
      setBusyId(null)
    }
  }

  const filtering = appliedStatus !== "" || appliedQ !== ""

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-2 px-6 py-4">
        <label className="flex w-40 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          同步状态
          <select className={inputClass} value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
            <option value="">全部状态</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {ORDER_SYNC_STATUS_LABEL[s] ?? s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[240px] flex-1 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          订单号 / Medusa 订单 ID
          <input
            className={inputClass}
            placeholder="如 order_01J… 或渠道订单号"
            value={qDraft}
            onChange={(e) => setQDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyFilters()
            }}
          />
        </label>
        <Button size="small" onClick={applyFilters} disabled={loading}>
          <MagnifyingGlass />
          查询
        </Button>
        <Button size="small" variant="secondary" onClick={resetFilters} disabled={loading || !filtering}>
          重置
        </Button>
        <Button size="small" variant="secondary" onClick={() => void load()} disabled={loading}>
          <ArrowPath className={loading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      {error ? (
        <div className="flex flex-col items-start gap-2 px-6 py-6">
          <Text className="text-ui-fg-error">{error}</Text>
          <Button size="small" variant="secondary" onClick={() => void load()}>
            重新加载
          </Button>
        </div>
      ) : loading ? (
        <Text className="px-6 py-8 text-ui-fg-subtle">加载订单同步记录…</Text>
      ) : items.length === 0 ? (
        <Text className="px-6 py-8 text-ui-fg-subtle">
          {filtering ? "没有符合筛选条件的订单同步记录，可调整筛选后重试。" : "暂无订单同步记录。订单下单并触发 M4 同步后会出现在这里。"}
        </Text>
      ) : (
        <div className="overflow-x-auto border-t border-ui-border-base">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Medusa 订单 ID</th>
                <th className="px-4 py-2 text-left font-medium">渠道订单号</th>
                <th className="px-4 py-2 text-left font-medium">OFBiz 订单</th>
                <th className="px-4 py-2 text-left font-medium">状态</th>
                <th className="px-4 py-2 text-right font-medium">尝试</th>
                <th className="px-4 py-2 text-left font-medium">最后错误</th>
                <th className="px-4 py-2 text-left font-medium">更新时间</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {items.map((record) => {
                const retryPending = busyId === record.id
                const splits = record.splits ?? []
                return (
                  <Fragment key={record.id}>
                    <tr className="align-top hover:bg-ui-bg-subtle">
                      <td className="px-4 py-3 font-mono text-xs text-ui-fg-base">{record.order_id}</td>
                      <td className="px-4 py-3 font-mono text-xs text-ui-fg-subtle">
                        {record.channel_order_id ?? "-"}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ui-fg-subtle">
                        {record.ofbiz_order_id ?? "-"}
                        {splits.length > 1 ? (
                          <span className="ml-1 text-ui-fg-muted">（主记录 / {splits.length} 店）</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">{statusBadge(record.status)}</td>
                      <td className="px-4 py-3 text-right text-ui-fg-subtle">{record.attempts ?? 0}</td>
                      <td className="max-w-[260px] px-4 py-3">
                        {record.last_error ? (
                          <span
                            className="block truncate text-xs text-ui-fg-error"
                            title={record.last_error}
                          >
                            {record.last_error}
                          </span>
                        ) : (
                          <span className="text-xs text-ui-fg-subtle">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-ui-fg-subtle">{formatTime(record.updated_at)}</td>
                      <td className="px-4 py-3 text-right">
                        {record.status === "failed" ? (
                          <Button
                            size="small"
                            variant="secondary"
                            isLoading={retryPending}
                            disabled={busyId !== null && !retryPending}
                            onClick={() => void handleRetry(record)}
                          >
                            {!retryPending && <ArrowUturnLeft />}
                            重试
                          </Button>
                        ) : (
                          <Text size="small" className="text-ui-fg-subtle">-</Text>
                        )}
                      </td>
                    </tr>
                    {splits.map((split) => (
                      <tr key={split.id} className="bg-ui-bg-subtle/40 align-top">
                        <td className="px-4 py-2 pl-8 text-xs text-ui-fg-subtle">
                          └ {split.store_code}
                          <span className="ml-2 font-mono">{split.channel_order_id ?? "-"}</span>
                        </td>
                        <td className="px-4 py-2 font-mono text-xs text-ui-fg-subtle" colSpan={2}>
                          OFBiz {split.ofbiz_order_id ?? "-"} · 应付 {split.currency_code ?? "CNY"} {String(split.payable_amount ?? "0.00")}
                        </td>
                        <td className="px-4 py-2">
                          {split.sync_status === "synced"
                            ? <Badge size="2xsmall" color="green">店铺单已同步</Badge>
                            : split.sync_status === "failed"
                              ? <Badge size="2xsmall" color="red">店铺单失败</Badge>
                              : <Badge size="2xsmall" color="orange">店铺单待同步</Badge>}
                        </td>
                        <td className="px-4 py-2 text-right text-xs text-ui-fg-subtle">{split.attempts ?? 0}</td>
                        <td className="max-w-[260px] px-4 py-2">
                          {split.sync_error ? (
                            <span className="block truncate text-xs text-ui-fg-error" title={split.sync_error}>
                              {split.sync_error}
                            </span>
                          ) : <span className="text-xs text-ui-fg-subtle">{split.item_ids?.length ?? 0} 行</span>}
                        </td>
                        <td className="px-4 py-2 text-xs text-ui-fg-subtle" colSpan={2} />
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          <div className="border-t border-ui-border-base px-4 py-2 text-xs text-ui-fg-subtle">
            共 {items.length} 条{appliedQ ? `（订单号：${appliedQ}）` : ""}
          </div>
        </div>
      )}
    </div>
  )
}
