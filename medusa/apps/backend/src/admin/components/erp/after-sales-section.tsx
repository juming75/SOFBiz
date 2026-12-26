import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ArrowPath, ArrowUturnLeft, DocumentText, MagnifyingGlass } from "@medusajs/icons"
import { Badge, Button, Drawer, Text, toast } from "@medusajs/ui"
import {
  AFTER_SALES_STATUS_LABEL,
  AFTER_SALES_TYPE_LABEL,
  AfterSalesItem,
  ErpAfterSalesCase,
  ListResponse,
  SYNC_STATUS_LABEL,
  erpFetch,
  formatTime,
  inputClass,
} from "./shared"

const STATUS_OPTIONS = [
  "submitted",
  "pushed",
  "accepted",
  "received",
  "refunded",
  "rejected",
  "cancelled",
  "failed",
]
const SYNC_OPTIONS = ["pending", "synced", "failed"]
const TYPE_OPTIONS = ["return", "refund", "exchange", "quality_dispute"]

function TypeBadge({ type }: { type: string }) {
  const color = type === "refund" ? "purple" : type === "quality_dispute" ? "red" : "blue"
  return <Badge size="2xsmall" color={color}>{AFTER_SALES_TYPE_LABEL[type] ?? type}</Badge>
}

function StatusBadge({ status }: { status: string }) {
  if (status === "refunded" || status === "received") return <Badge size="2xsmall" color="green">{AFTER_SALES_STATUS_LABEL[status] ?? status}</Badge>
  if (status === "rejected" || status === "failed") return <Badge size="2xsmall" color="red">{AFTER_SALES_STATUS_LABEL[status] ?? status}</Badge>
  if (status === "cancelled") return <Badge size="2xsmall" color="grey">{AFTER_SALES_STATUS_LABEL[status] ?? status}</Badge>
  return <Badge size="2xsmall" color="orange">{AFTER_SALES_STATUS_LABEL[status] ?? status}</Badge>
}

function SyncBadge({ syncStatus }: { syncStatus: string }) {
  if (syncStatus === "synced") return <Badge size="2xsmall" color="green">{SYNC_STATUS_LABEL.synced}</Badge>
  if (syncStatus === "failed") return <Badge size="2xsmall" color="red">{SYNC_STATUS_LABEL.failed}</Badge>
  return <Badge size="2xsmall" color="orange">{SYNC_STATUS_LABEL.pending}</Badge>
}

function DetailField({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-y-0.5">
      <dt className="text-xs text-ui-fg-subtle">{label}</dt>
      <dd className={`break-all text-sm text-ui-fg-base ${mono ? "font-mono text-xs" : ""}`}>{value}</dd>
    </div>
  )
}

function itemPrimary(item: AfterSalesItem): string {
  const title = item.title ?? item.name
  if (typeof title === "string" && title.trim()) return title
  if (typeof item.sku === "string" && item.sku.trim()) return `SKU ${item.sku}`
  try {
    return JSON.stringify(item)
  } catch {
    return "售后商品行"
  }
}

function AfterSalesItemsTable({ items }: { items: AfterSalesItem[] }) {
  if (!Array.isArray(items) || items.length === 0) {
    return <Text size="small" className="text-ui-fg-subtle">未登记商品明细。</Text>
  }
  return (
    <div className="overflow-x-auto rounded-md border border-ui-border-base">
      <table className="w-full text-sm">
        <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
          <tr>
            <th className="px-3 py-2 text-left font-medium">商品 / 明细</th>
            <th className="px-3 py-2 text-left font-medium">SKU</th>
            <th className="px-3 py-2 text-right font-medium">数量</th>
            <th className="px-3 py-2 text-right font-medium">单价</th>
            <th className="px-3 py-2 text-right font-medium">金额</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ui-border-base">
          {items.map((item, idx) => (
            <tr key={idx} className="align-top">
              <td className="max-w-[220px] px-3 py-2 text-ui-fg-base">{itemPrimary(item)}</td>
              <td className="px-3 py-2 font-mono text-xs text-ui-fg-subtle">
                {typeof item.sku === "string" ? item.sku : "-"}
              </td>
              <td className="px-3 py-2 text-right text-ui-fg-subtle">
                {item.quantity === null || item.quantity === undefined ? "-" : String(item.quantity)}
              </td>
              <td className="px-3 py-2 text-right text-ui-fg-subtle">
                {item.unit_price === null || item.unit_price === undefined ? "-" : String(item.unit_price)}
              </td>
              <td className="px-3 py-2 text-right text-ui-fg-subtle">
                {item.amount === null || item.amount === undefined ? "-" : String(item.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AfterSalesSection() {
  const [items, setItems] = useState<ErpAfterSalesCase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [statusDraft, setStatusDraft] = useState("")
  const [syncDraft, setSyncDraft] = useState("")
  const [typeDraft, setTypeDraft] = useState("")
  const [qDraft, setQDraft] = useState("")

  const [applied, setApplied] = useState({ status: "", syncStatus: "", type: "", q: "" })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({ limit: "200" })
    if (applied.status) params.set("status", applied.status)
    if (applied.syncStatus) params.set("sync_status", applied.syncStatus)
    if (applied.type) params.set("type", applied.type)
    const keyword = applied.q.trim()
    if (keyword) {
      params.set("order_id", keyword)
      params.set("q", keyword)
    }
    try {
      const data = await erpFetch<ListResponse<ErpAfterSalesCase>>(`/admin/erp/after-sales?${params.toString()}`)
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载售后同步记录失败")
    } finally {
      setLoading(false)
    }
  }, [applied])

  useEffect(() => {
    void load()
  }, [load])

  function applyFilters() {
    setApplied({ status: statusDraft, syncStatus: syncDraft, type: typeDraft, q: qDraft.trim() })
  }

  function resetFilters() {
    setStatusDraft("")
    setSyncDraft("")
    setTypeDraft("")
    setQDraft("")
    setApplied({ status: "", syncStatus: "", type: "", q: "" })
  }

  async function handleRetry(record: ErpAfterSalesCase) {
    setBusyId(record.id)
    try {
      await erpFetch(`/admin/erp/after-sales/${encodeURIComponent(record.id)}/retry`, { method: "POST" })
      toast.success(`售后单 ${record.id} 已重新推送 OFBiz`)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "重试失败")
      await load()
    } finally {
      setBusyId(null)
    }
  }

  const selected = selectedId ? items.find((it) => it.id === selectedId) ?? null : null
  const filtering = applied.status !== "" || applied.syncStatus !== "" || applied.type !== "" || applied.q !== ""
  const selectedRetryPending = selected ? busyId === selected.id : false

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-2 px-6 py-4">
        <label className="flex w-36 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          业务类型
          <select className={inputClass} value={typeDraft} onChange={(e) => setTypeDraft(e.target.value)}>
            <option value="">全部类型</option>
            {TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>{AFTER_SALES_TYPE_LABEL[t] ?? t}</option>
            ))}
          </select>
        </label>
        <label className="flex w-36 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          售后状态
          <select className={inputClass} value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
            <option value="">全部状态</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{AFTER_SALES_STATUS_LABEL[s] ?? s}</option>
            ))}
          </select>
        </label>
        <label className="flex w-36 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          同步状态
          <select className={inputClass} value={syncDraft} onChange={(e) => setSyncDraft(e.target.value)}>
            <option value="">全部</option>
            {SYNC_OPTIONS.map((s) => (
              <option key={s} value={s}>{SYNC_STATUS_LABEL[s] ?? s}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[220px] flex-1 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          订单 ID 搜索
          <input
            className={inputClass}
            placeholder="Medusa 订单 ID"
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
        <Text className="px-6 py-8 text-ui-fg-subtle">加载售后同步记录…</Text>
      ) : items.length === 0 ? (
        <Text className="px-6 py-8 text-ui-fg-subtle">
          {filtering ? "没有符合筛选条件的售后单，可调整筛选后重试。" : "暂无售后单。渠道客户提交退货 / 退款 / 换货 / 质量异议后会出现在这里。"}
        </Text>
      ) : (
        <div className="overflow-x-auto border-t border-ui-border-base">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
              <tr>
                <th className="px-4 py-2 text-left font-medium">售后单 ID</th>
                <th className="px-4 py-2 text-left font-medium">订单 ID</th>
                <th className="px-4 py-2 text-left font-medium">类型</th>
                <th className="px-4 py-2 text-left font-medium">售后状态</th>
                <th className="px-4 py-2 text-left font-medium">同步</th>
                <th className="px-4 py-2 text-left font-medium">OFBiz 单据</th>
                <th className="px-4 py-2 text-left font-medium">Return ID</th>
                <th className="px-4 py-2 text-left font-medium">Dispute ID</th>
                <th className="px-4 py-2 text-left font-medium">最后错误</th>
                <th className="px-4 py-2 text-left font-medium">更新时间</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {items.map((record) => {
                const retryPending = busyId === record.id
                return (
                  <tr key={record.id} className="align-top hover:bg-ui-bg-subtle">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="font-mono text-xs text-ui-fg-interactive hover:underline"
                        onClick={() => setSelectedId(record.id)}
                      >
                        {record.id}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ui-fg-base">{record.order_id}</td>
                    <td className="px-4 py-3"><TypeBadge type={record.type} /></td>
                    <td className="px-4 py-3"><StatusBadge status={record.status} /></td>
                    <td className="px-4 py-3"><SyncBadge syncStatus={record.sync_status} /></td>
                    <td className="px-4 py-3 font-mono text-xs text-ui-fg-subtle">{record.ofbiz_doc_id ?? "-"}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ui-fg-subtle">{record.ofbiz_return_id ?? "-"}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ui-fg-subtle">{record.ofbiz_dispute_id ?? "-"}</td>
                    <td className="max-w-[220px] px-4 py-3">
                      {record.last_error ? (
                        <span className="block truncate text-xs text-ui-fg-error" title={record.last_error}>
                          {record.last_error}
                        </span>
                      ) : (
                        <span className="text-xs text-ui-fg-subtle">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-ui-fg-subtle">{formatTime(record.updated_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-x-2">
                        <Button size="small" variant="transparent" onClick={() => setSelectedId(record.id)}>
                          <DocumentText />
                          详情
                        </Button>
                        {record.sync_status === "failed" && (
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
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="border-t border-ui-border-base px-4 py-2 text-xs text-ui-fg-subtle">
            共 {items.length} 条售后单
          </div>
        </div>
      )}

      <Drawer open={selectedId !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <Drawer.Content className="sm:max-w-[640px]">
          {selected && (
            <>
              <Drawer.Header>
                <Drawer.Title>
                  售后单 {selected.id}
                </Drawer.Title>
                <Drawer.Description>
                  <span className="flex items-center gap-x-2">
                    <TypeBadge type={selected.type} />
                    <StatusBadge status={selected.status} />
                    <SyncBadge syncStatus={selected.sync_status} />
                  </span>
                </Drawer.Description>
              </Drawer.Header>
              <Drawer.Body className="flex flex-col gap-y-5 overflow-y-auto">
                <section className="flex flex-col gap-y-2">
                  <Text size="small" weight="plus" className="text-ui-fg-base">单据信息</Text>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-ui-border-base p-4">
                    <DetailField label="Medusa 订单 ID" value={selected.order_id} mono />
                    <DetailField label="渠道订单号" value={selected.channel_order_id ?? "-"} mono />
                    <DetailField label="OFBiz 单据 ID" value={selected.ofbiz_doc_id ?? "-"} mono />
                    <DetailField label="OFBiz Return ID" value={selected.ofbiz_return_id ?? "-"} mono />
                    <DetailField label="OFBiz Dispute ID" value={selected.ofbiz_dispute_id ?? "-"} mono />
                    <DetailField label="尝试次数" value={String(selected.attempts ?? 0)} />
                    <DetailField label="申请金额" value={selected.requested_amount ? `${selected.requested_amount} ${selected.currency_code ?? ""}`.trim() : "-"} />
                    <DetailField label="原因码" value={selected.reason_code ?? "-"} />
                    <DetailField label="原因" value={selected.reason ?? "-"} />
                    <DetailField label="客户" value={selected.customer_email || selected.customer_id || "-"} />
                    <DetailField label="最近 Webhook 事件" value={selected.last_event_id ?? "-"} mono />
                    <DetailField label="事件时间" value={formatTime(selected.last_event_at)} />
                    <DetailField label="创建时间" value={formatTime(selected.created_at)} />
                    <DetailField label="同步时间" value={formatTime(selected.synced_at)} />
                    <DetailField label="更新时间" value={formatTime(selected.updated_at)} />
                    <DetailField label="幂等键" value={selected.idempotency_key ?? "-"} mono />
                  </dl>
                  {selected.description && (
                    <div className="rounded-md border border-ui-border-base p-3">
                      <Text size="small" className="mb-1 text-ui-fg-subtle">问题描述</Text>
                      <Text size="small" className="whitespace-pre-wrap text-ui-fg-base">{selected.description}</Text>
                    </div>
                  )}
                </section>

                <section className="flex flex-col gap-y-2">
                  <Text size="small" weight="plus" className="text-ui-fg-base">商品与金额明细</Text>
                  <AfterSalesItemsTable items={selected.items ?? []} />
                </section>

                <section className="flex flex-col gap-y-2">
                  <Text size="small" weight="plus" className="text-ui-fg-base">最近 Webhook 事件</Text>
                  {selected.payload?.lastStatusEvent ? (
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-ui-border-base p-4">
                      <DetailField label="eventId" value={selected.payload.lastStatusEvent.eventId ?? "-"} mono />
                      <DetailField label="OFBiz 状态" value={selected.payload.lastStatusEvent.status ?? "-"} />
                      <DetailField label="occurredAt" value={formatTime(selected.payload.lastStatusEvent.occurredAt)} />
                      <DetailField label="ofbizReturnId" value={selected.payload.lastStatusEvent.ofbizReturnId ?? "-"} mono />
                      <DetailField label="ofbizDisputeId" value={selected.payload.lastStatusEvent.ofbizDisputeId ?? "-"} mono />
                      <DetailField label="channelOrderId" value={selected.payload.lastStatusEvent.channelOrderId ?? "-"} mono />
                      {selected.payload.lastStatusEvent.message && (
                        <div className="col-span-2">
                          <DetailField label="事件消息" value={selected.payload.lastStatusEvent.message} />
                        </div>
                      )}
                    </dl>
                  ) : (
                    <Text size="small" className="text-ui-fg-subtle">尚未收到 OFBiz 状态 Webhook 事件。</Text>
                  )}
                </section>

                {selected.last_error && (
                  <section className="flex flex-col gap-y-2">
                    <Text size="small" weight="plus" className="text-ui-fg-base">最后同步错误</Text>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-ui-border-danger bg-ui-bg-subtle p-3 text-xs text-ui-fg-error">
                      {selected.last_error}
                    </pre>
                  </section>
                )}

                {selected.payload && Object.keys(selected.payload).length > 0 && (
                  <section className="flex flex-col gap-y-2">
                    <Text size="small" weight="plus" className="text-ui-fg-base">原始 Payload（不含签名 / Secret）</Text>
                    <pre className="max-h-56 overflow-auto rounded-md border border-ui-border-base bg-ui-bg-subtle p-3 font-mono text-[11px] leading-relaxed text-ui-fg-subtle">
                      {JSON.stringify(selected.payload, null, 2)}
                    </pre>
                  </section>
                )}
              </Drawer.Body>
              <Drawer.Footer>
                <Button size="small" variant="secondary" onClick={() => setSelectedId(null)}>
                  关闭
                </Button>
                {selected.sync_status === "failed" && (
                  <Button
                    size="small"
                    isLoading={selectedRetryPending}
                    disabled={busyId !== null && !selectedRetryPending}
                    onClick={() => void handleRetry(selected)}
                  >
                    {!selectedRetryPending && <ArrowUturnLeft />}
                    重新推送 OFBiz
                  </Button>
                )}
              </Drawer.Footer>
            </>
          )}
        </Drawer.Content>
      </Drawer>
    </div>
  )
}
