import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowPath, ExclamationCircle, MagnifyingGlass } from "@medusajs/icons"
import { Badge, Button, Text, toast } from "@medusajs/ui"
import {
  ErpApiError,
  SETTLEMENT_STATUS_LABEL,
  SETTLEMENT_STORE_OPTIONS,
  SettlementConfirmResult,
  SettlementGenerateResult,
  SettlementIssue,
  SettlementListResponse,
  SettlementSnapshot,
  SettlementStatement,
  erpFetch,
  formatTime,
  inputClass,
} from "./shared"

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "draft", label: "草稿" },
  { value: "confirmed", label: "已确认" },
]

const CURRENCY_OPTIONS = [
  { value: "", label: "全部币种" },
  { value: "CNY", label: "CNY 人民币" },
  { value: "EUR", label: "EUR 欧元（历史 M3-A 数据）" },
]

interface ApiErrorView {
  message: string
  code?: number
  details?: Record<string, unknown>
}

function toDateInputValue(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function getApiErrorView(error: unknown): ApiErrorView {
  if (error instanceof ErpApiError) {
    const payload = error.payload as
      | { code?: number; message?: string; details?: Record<string, unknown> }
      | null
    return {
      message: error.message,
      code: typeof payload?.code === "number" ? payload.code : undefined,
      details: payload?.details ?? undefined,
    }
  }
  return {
    message: error instanceof Error ? error.message : "结算请求失败，请稍后重试",
  }
}

function StatusBadge({ status }: { status: string }) {
  if (status === "confirmed") {
    return <Badge size="2xsmall" color="green">{SETTLEMENT_STATUS_LABEL.confirmed}</Badge>
  }
  return <Badge size="2xsmall" color="blue">{SETTLEMENT_STATUS_LABEL.draft}</Badge>
}

function MetricCard({ label, value, tone }: { label: string; value: string; tone?: "danger" | "good" }) {
  const valueClass =
    tone === "danger" ? "text-ui-fg-error" : tone === "good" ? "text-ui-fg-success" : "text-ui-fg-base"
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <div className="text-xs text-ui-fg-subtle">{label}</div>
      <div className={`mt-1 break-words text-lg font-medium ${valueClass}`}>{value}</div>
    </div>
  )
}

function IssueList({
  title,
  issues,
  tone,
  emptyText,
}: {
  title: string
  issues: SettlementIssue[]
  tone: "blocking" | "warning" | "excluded"
  emptyText: string
}) {
  const headerClass =
    tone === "blocking"
      ? "text-ui-fg-error"
      : tone === "warning"
        ? "text-ui-fg-warning"
        : "text-ui-fg-subtle"

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Text size="small" weight="plus" className={headerClass}>
          {title}（{issues.length}）
        </Text>
      </div>
      {issues.length === 0 ? (
        <Text size="small" className="text-ui-fg-subtle">{emptyText}</Text>
      ) : (
        <div className="flex flex-col gap-2">
          {issues.map((issue, index) => (
            <div
              key={`${issue.reason_code}-${issue.source_id}-${index}`}
              className={`rounded-md border px-3 py-2 text-xs ${
                tone === "blocking"
                  ? "border-ui-border-error bg-ui-bg-subtle"
                  : tone === "warning"
                    ? "border-ui-border-strong bg-ui-bg-subtle"
                    : "border-ui-border-base bg-ui-bg-subtle"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge size="2xsmall" color={tone === "blocking" ? "red" : tone === "warning" ? "orange" : "grey"}>
                  {issue.reason_code}
                </Badge>
                <span className="text-ui-fg-base">{issue.message}</span>
              </div>
              <div className="mt-1 break-all font-mono text-[11px] text-ui-fg-subtle">
                {issue.source_type}: {issue.source_id}
                {issue.order_id ? ` · order ${issue.order_id}` : ""}
                {issue.amount_minor ? ` · amount_minor ${issue.amount_minor}` : ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function SettlementDetail({
  statement,
  loading,
  error,
  confirming,
  regenerating,
  ackNegative,
  onAckNegativeChange,
  onRegenerate,
  onConfirm,
}: {
  statement: SettlementStatement | null
  loading: boolean
  error: ApiErrorView | null
  confirming: boolean
  regenerating: boolean
  ackNegative: boolean
  onAckNegativeChange: (value: boolean) => void
  onRegenerate: () => void
  onConfirm: () => void
}) {
  const snapshot: SettlementSnapshot | null = statement?.snapshot ?? null
  const blockingCount = snapshot?.counts.blocking_issue_count ?? snapshot?.blocking_issues.length ?? 0
  const negativeWarning = useMemo(
    () => Boolean(snapshot?.warnings.some((issue) => issue.reason_code === "negative_payable")),
    [snapshot]
  )
  const payableValue = snapshot?.totals.payable_amount ?? String(statement?.payable_amount ?? "-")
  const currency = snapshot?.totals.currency_code ?? statement?.currency_code ?? ""
  const requiresNegativeAck = negativeWarning || Number(statement?.payable_amount ?? 0) < 0
  const isDraft = statement?.status === "draft"
  const confirmDisabled = !statement || !isDraft || confirming || blockingCount > 0 || (requiresNegativeAck && !ackNegative)

  if (loading) {
    return <Text className="px-6 py-6 text-ui-fg-subtle">结算单详情加载中…</Text>
  }

  if (!statement) {
    return (
      <div className="px-6 py-6">
        <Text size="small" className="text-ui-fg-subtle">
          从下方列表选择一张结算单，可查看金额快照、纳入订单/退款、排除项、阻塞项与确认审计信息。
        </Text>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 border-b border-ui-border-base bg-ui-bg-subtle/40 px-6 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Text weight="plus">
              {snapshot?.store_name ?? statement.store_code} · {currency}
            </Text>
            <StatusBadge status={statement.status} />
            <Badge size="2xsmall" color="grey">v{statement.version}</Badge>
            <Badge size="2xsmall" color="grey">
              {snapshot?.schema_version ?? "snapshot-missing"}
            </Badge>
          </div>
          <div className="text-xs text-ui-fg-subtle">
            账期：{formatTime(statement.period_start)} ～ {formatTime(statement.period_end)}（半开区间，开始包含、结束不包含；日期按 UTC 解释）
          </div>
          <div className="break-all font-mono text-[11px] text-ui-fg-subtle">
            {statement.id} · {statement.statement_key}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDraft ? (
            <>
              <Button
                size="small"
                variant="secondary"
                onClick={onRegenerate}
                isLoading={regenerating}
                disabled={confirming}
              >
                {!regenerating && <ArrowPath />}
                重算草稿
              </Button>
              <Button
                size="small"
                variant="primary"
                onClick={onConfirm}
                isLoading={confirming}
                disabled={confirmDisabled}
                title={blockingCount > 0 ? "存在阻塞项，不能确认" : undefined}
              >
                确认结算单
              </Button>
            </>
          ) : (
            <Badge size="2xsmall" color="green">
              已冻结；更正请走后续调整单
            </Badge>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-ui-border-error bg-ui-bg-base px-3 py-2 text-sm text-ui-fg-error">
          <div className="flex items-center gap-2 font-medium">
            <ExclamationCircle />
            <span>{error.message}</span>
            {typeof error.code === "number" && <span className="font-mono text-xs">code={error.code}</span>}
          </div>
          {error.details ? (
            <pre className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-4 text-ui-fg-subtle">
              {JSON.stringify(error.details, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}

      {blockingCount > 0 ? (
        <div className="rounded-md border border-ui-border-error px-3 py-2 text-sm text-ui-fg-error">
          当前快照存在 {blockingCount} 个阻塞项；请先修复订单、币种或同步状态后重算。confirmed 后不能原地修改。
        </div>
      ) : null}

      {isDraft && requiresNegativeAck ? (
        <label className="flex items-start gap-2 rounded-md border border-ui-border-strong bg-ui-bg-base px-3 py-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-ui-bg-interactive"
            checked={ackNegative}
            onChange={(event) => onAckNegativeChange(event.target.checked)}
          />
          <span>
            本单应付金额为 <strong className="text-ui-fg-error">{payableValue} {currency}</strong>。
            我已复核负应付原因，并确认以当前快照确认结算单；该显式确认会写入审计日志。
          </span>
        </label>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricCard label="订单/拆单金额（gross）" value={`${snapshot?.totals.gross_amount ?? statement.gross_amount ?? "-"} ${currency}`} />
        <MetricCard label="佣金合计" value={`${snapshot?.totals.commission_amount ?? statement.commission_amount ?? "0.00"} ${currency}`} />
        <MetricCard label="退款快照合计" value={`${snapshot?.totals.refund_amount ?? statement.refund_amount ?? "0.00"} ${currency}`} />
        <MetricCard
          label="应付金额"
          value={`${payableValue} ${currency}`}
          tone={Number(snapshot?.totals.payable_minor ?? statement.payable_amount ?? 0) < 0 ? "danger" : "good"}
        />
      </div>

      <div className="grid gap-2 text-xs text-ui-fg-subtle md:grid-cols-4">
        <span>纳入拆单：{snapshot?.counts.included_split_count ?? statement.line_count ?? 0}</span>
        <span>纳入订单：{snapshot?.counts.included_order_count ?? statement.order_count ?? 0}</span>
        <span>纳入退款：{snapshot?.counts.included_refund_count ?? snapshot?.included_refunds.length ?? 0}</span>
        <span>排除记录：{snapshot?.counts.excluded_count ?? snapshot?.excluded.length ?? 0}</span>
      </div>

      {snapshot ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Text size="small" weight="plus">纳入拆单与 OFBiz 销售订单</Text>
            {snapshot.included_splits.length === 0 ? (
              <Text size="small" className="text-ui-fg-subtle">窗口内没有可纳入的已同步拆单。</Text>
            ) : (
              <div className="overflow-x-auto rounded-md border border-ui-border-base">
                <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                  <thead className="bg-ui-bg-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">订单</th>
                      <th className="px-3 py-2">渠道单号</th>
                      <th className="px-3 py-2">OFBiz 销售单</th>
                      <th className="px-3 py-2">订单创建时间</th>
                      <th className="px-3 py-2 text-right">gross</th>
                      <th className="px-3 py-2 text-right">佣金</th>
                      <th className="px-3 py-2 text-right">应付</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.included_splits.map((split) => (
                      <tr key={split.split_id} className="border-t border-ui-border-faint">
                        <td className="px-3 py-2">
                          <div>{split.order_display_id ?? split.order_id}</div>
                          <div className="break-all font-mono text-[10px] text-ui-fg-subtle">{split.split_id}</div>
                        </td>
                        <td className="break-all px-3 py-2 font-mono text-[11px]">{split.channel_order_id ?? "-"}</td>
                        <td className="break-all px-3 py-2 font-mono text-[11px]">{split.ofbiz_order_id ?? "-"}</td>
                        <td className="whitespace-nowrap px-3 py-2">{formatTime(split.order_created_at)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{split.gross_amount}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{split.commission_amount}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">{split.payable_amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Text size="small" weight="plus">纳入退款（按原订单 created_at 归属，金额为 Medusa 售后登记 requested_amount 快照）</Text>
            {snapshot.included_refunds.length === 0 ? (
              <Text size="small" className="text-ui-fg-subtle">窗口内没有按原订单账期归属且 status=refunded 的售后退款记录。</Text>
            ) : (
              <div className="overflow-x-auto rounded-md border border-ui-border-base">
                <table className="w-full min-w-[880px] border-collapse text-left text-xs">
                  <thead className="bg-ui-bg-base text-ui-fg-subtle">
                    <tr>
                      <th className="px-3 py-2">售后单</th>
                      <th className="px-3 py-2">订单</th>
                      <th className="px-3 py-2">订单账期</th>
                      <th className="px-3 py-2">店铺</th>
                      <th className="px-3 py-2">币种</th>
                      <th className="px-3 py-2 text-right">申请退款金额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.included_refunds.map((refund) => (
                      <tr key={refund.after_sales_id} className="border-t border-ui-border-faint">
                        <td className="break-all px-3 py-2 font-mono text-[11px]">{refund.after_sales_id}</td>
                        <td className="break-all px-3 py-2 font-mono text-[11px]">{refund.order_id ?? "-"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-[11px]">{refund.order_created_at ? formatTime(refund.order_created_at) : "-"}</td>
                        <td className="px-3 py-2">{refund.store_code}</td>
                        <td className="px-3 py-2">{refund.currency_code}</td>
                        <td className="px-3 py-2 text-right">{refund.requested_amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <IssueList title="阻塞项" issues={snapshot.blocking_issues} tone="blocking" emptyText="没有阻塞项，可按版本并发控制确认。" />
          <IssueList title="警告（含负应付）" issues={snapshot.warnings} tone="warning" emptyText="没有警告。" />
          <IssueList title="排除项（不进入金额）" issues={snapshot.excluded} tone="excluded" emptyText="没有排除记录。" />

          <details className="rounded-md border border-ui-border-base bg-ui-bg-base p-3">
            <summary className="cursor-pointer text-xs font-medium text-ui-fg-subtle">查看完整 m3-s1-v1 快照 JSON</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-ui-bg-subtle p-2 text-[11px] leading-4">
              {JSON.stringify(snapshot, null, 2)}
            </pre>
          </details>
        </div>
      ) : (
        <Text size="small" className="text-ui-fg-subtle">该结算单缺少 m3-s1-v1 快照；草稿请重算后再确认。</Text>
      )}

      <div className="grid gap-1 text-[11px] text-ui-fg-subtle md:grid-cols-2">
        <span>创建人：{statement.created_by ?? "-"} · 创建时间：{formatTime(statement.created_at)}</span>
        <span>确认人：{statement.confirmed_by ?? "-"} · 确认时间：{formatTime(statement.confirmed_at)}</span>
      </div>
    </div>
  )
}

export default function SettlementSection() {
  const [items, setItems] = useState<SettlementStatement[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [storeDraft, setStoreDraft] = useState("")
  const [statusDraft, setStatusDraft] = useState("")
  const [currencyDraft, setCurrencyDraft] = useState("")
  const [appliedFilters, setAppliedFilters] = useState({ store: "", status: "", currency: "" })

  const [generateStore, setGenerateStore] = useState("default")
  const [generateCurrency, setGenerateCurrency] = useState("CNY")
  const [periodStart, setPeriodStart] = useState(() => toDateInputValue(new Date()))
  const [periodEnd, setPeriodEnd] = useState(() => toDateInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000)))
  const [generating, setGenerating] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<SettlementStatement | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<ApiErrorView | null>(null)
  const [ackNegative, setAckNegative] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const detailRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setListError(null)
    const params = new URLSearchParams({ limit: "100" })
    if (appliedFilters.store) params.set("store_code", appliedFilters.store)
    if (appliedFilters.status) params.set("status", appliedFilters.status)
    if (appliedFilters.currency) params.set("currency_code", appliedFilters.currency)
    try {
      const data = await erpFetch<SettlementListResponse>(`/admin/erp/settlements?${params.toString()}`)
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch (error) {
      setListError(error instanceof Error ? error.message : "加载周期结算单失败")
    } finally {
      setLoading(false)
    }
  }, [appliedFilters])

  useEffect(() => {
    void load()
  }, [load])

  const openDetail = useCallback(async (id: string) => {
    setSelectedId(id)
    setDetailLoading(true)
    setDetailError(null)
    setAckNegative(false)
    try {
      const data = await erpFetch<{ settlement: SettlementStatement }>(`/admin/erp/settlements/${id}`)
      setSelected(data.settlement)
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
    } catch (error) {
      const view = getApiErrorView(error)
      setDetailError(view)
      toast.error(view.message)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  async function handleGenerate() {
    if (!periodStart || !periodEnd) {
      toast.error("请选择账期开始日期和结束日期")
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
      toast.error("账期日期格式应为 YYYY-MM-DD")
      return
    }
    if (periodStart >= periodEnd) {
      toast.error("结束日期必须晚于开始日期；结束日期为半开区间的排他边界")
      return
    }

    setGenerating(true)
    setDetailError(null)
    try {
      const result = await erpFetch<SettlementGenerateResult>("/admin/erp/settlements/generate", {
        method: "POST",
        body: JSON.stringify({
          store_code: generateStore,
          currency_code: generateCurrency,
          period_start: `${periodStart}T00:00:00.000Z`,
          period_end: `${periodEnd}T00:00:00.000Z`,
        }),
      })
      setSelected(result.statement)
      setSelectedId(result.statement.id)
      setAckNegative(false)
      if (result.created) {
        toast.success("结算单草稿已生成", { description: `版本 v${result.statement.version}` })
      } else if (result.regenerated) {
        toast.success("结算单草稿已重算", { description: `版本递增到 v${result.statement.version}` })
      } else {
        toast.success("命中同账期草稿，已返回既有结算单")
      }
      await load()
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }))
    } catch (error) {
      const view = getApiErrorView(error)
      setDetailError(view)
      toast.error(view.message, { description: view.code ? `错误码 ${view.code}` : undefined })
    } finally {
      setGenerating(false)
    }
  }

  async function handleRegenerate() {
    if (!selected) return
    setRegenerating(true)
    setDetailError(null)
    try {
      const result = await erpFetch<SettlementGenerateResult>("/admin/erp/settlements/generate", {
        method: "POST",
        body: JSON.stringify({
          store_code: selected.store_code,
          currency_code: selected.currency_code,
          period_start: selected.period_start,
          period_end: selected.period_end,
          regenerate: true,
        }),
      })
      setSelected(result.statement)
      setAckNegative(false)
      toast.success("草稿已按最新拆单与售后记录重算", { description: `版本 v${result.statement.version}` })
      await load()
    } catch (error) {
      const view = getApiErrorView(error)
      setDetailError(view)
      toast.error(view.message, { description: view.code ? `错误码 ${view.code}` : undefined })
    } finally {
      setRegenerating(false)
    }
  }

  async function handleConfirm() {
    if (!selected) return
    const snapshot = selected.snapshot
    const requiresAck =
      Boolean(snapshot?.warnings.some((issue) => issue.reason_code === "negative_payable")) ||
      Number(selected.payable_amount ?? 0) < 0
    if (requiresAck && !ackNegative) {
      setDetailError({ message: "负应付结算单必须勾选显式确认后才能提交。", code: 42216 })
      return
    }

    setConfirming(true)
    setDetailError(null)
    try {
      const result = await erpFetch<SettlementConfirmResult>(
        `/admin/erp/settlements/${selected.id}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            expected_version: selected.version,
            acknowledge_negative: requiresAck ? true : undefined,
          }),
        }
      )
      setSelected(result.statement)
      setAckNegative(false)
      toast.success(result.reused ? "结算单此前已确认，本次操作幂等返回" : "结算单已确认并冻结")
      await load()
    } catch (error) {
      const view = getApiErrorView(error)
      setDetailError(view)
      toast.error(view.message, { description: view.code ? `错误码 ${view.code}` : undefined })
      await openDetail(selected.id).catch(() => undefined)
    } finally {
      setConfirming(false)
    }
  }

  const filtering = Boolean(appliedFilters.store || appliedFilters.status || appliedFilters.currency)
  const filterCurrencyOptions = storeDraft
    ? CURRENCY_OPTIONS.filter((option) => option.value === "" || option.value === "CNY")
    : CURRENCY_OPTIONS

  return (
    <div className="flex flex-col divide-y divide-ui-border-base">
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <div className="text-sm font-medium">生成周期结算单</div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex w-56 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            店铺
            <select
              className={inputClass}
              value={generateStore}
              onChange={(event) => {
                const nextStore = event.target.value
                setGenerateStore(nextStore)
                const option = SETTLEMENT_STORE_OPTIONS.find((item) => item.value === nextStore)
                if (option?.label.includes("CNY")) setGenerateCurrency("CNY")
              }}
            >
              {SETTLEMENT_STORE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="flex w-36 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            币种
            <select className={inputClass} value={generateCurrency} onChange={(event) => setGenerateCurrency(event.target.value)}>
              <option value="CNY">CNY</option>
            </select>
          </label>
          <label className="flex w-44 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            账期开始日期（UTC，含）
            <input type="date" className={inputClass} value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
          </label>
          <label className="flex w-44 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            账期结束日期（UTC，不含）
            <input type="date" className={inputClass} value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
          </label>
          <Button size="small" onClick={() => void handleGenerate()} isLoading={generating}>
            {!generating && <MagnifyingGlass />}
            生成结算单
          </Button>
        </div>
        <Text size="small" className="text-ui-fg-subtle">
          账期按订单 <code>created_at</code> 落在半开区间 <code>[开始日 00:00 UTC, 结束日 00:00 UTC)</code> 过滤；同一店铺、币种和账期重复生成会幂等返回同一单据，草稿可重算，confirmed 后冻结。
        </Text>
      </div>

      <div className="flex flex-wrap items-end gap-2 px-6 py-4">
        <label className="flex w-48 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          店铺筛选
          <select
            className={inputClass}
            value={storeDraft}
            onChange={(event) => {
              const nextStore = event.target.value
              setStoreDraft(nextStore)
              if (nextStore && currencyDraft && currencyDraft !== "CNY") {
                setCurrencyDraft("")
              }
            }}
          >
            <option value="">全部店铺</option>
            {SETTLEMENT_STORE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="flex w-36 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          状态
          <select className={inputClass} value={statusDraft} onChange={(event) => setStatusDraft(event.target.value)}>
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="flex w-40 flex-col gap-y-1 text-xs text-ui-fg-subtle">
          币种
          <select className={inputClass} value={currencyDraft} onChange={(event) => setCurrencyDraft(event.target.value)}>
            {filterCurrencyOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <Button
          size="small"
          onClick={() => setAppliedFilters({ store: storeDraft, status: statusDraft, currency: currencyDraft })}
          disabled={loading}
        >
          <MagnifyingGlass />
          查询
        </Button>
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            setStoreDraft("")
            setStatusDraft("")
            setCurrencyDraft("")
            setAppliedFilters({ store: "", status: "", currency: "" })
          }}
          disabled={loading || !filtering}
        >
          重置
        </Button>
        <Button size="small" variant="secondary" onClick={() => void load()} disabled={loading}>
          <ArrowPath className={loading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      <div ref={detailRef} className="scroll-mt-4">
        <SettlementDetail
          statement={selected}
          loading={detailLoading}
          error={detailError}
          confirming={confirming}
          regenerating={regenerating}
          ackNegative={ackNegative}
          onAckNegativeChange={setAckNegative}
          onRegenerate={() => void handleRegenerate()}
          onConfirm={() => void handleConfirm()}
        />
      </div>

      <div className="overflow-x-auto px-6 py-5">
        {listError ? (
          <div className="flex flex-col items-start gap-2">
            <Text className="text-ui-fg-error">{listError}</Text>
            <Button size="small" variant="secondary" onClick={() => void load()}>重新加载</Button>
          </div>
        ) : loading ? (
          <Text size="small" className="text-ui-fg-subtle">周期结算单加载中…</Text>
        ) : items.length === 0 ? (
          <div className="rounded-md border border-dashed border-ui-border-base p-6 text-center">
            <Text size="small" className="text-ui-fg-subtle">
              {filtering ? "没有符合筛选条件的结算单。" : "暂无周期结算单。请在上方选择店铺和 UTC 账期后生成第一份草稿。"}
            </Text>
          </div>
        ) : (
          <table className="w-full min-w-[1080px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-ui-border-base text-xs text-ui-fg-subtle">
                <th className="px-3 py-2">店铺 / 账期</th>
                <th className="px-3 py-2">币种</th>
                <th className="px-3 py-2 text-right">应付</th>
                <th className="px-3 py-2">状态</th>
                <th className="px-3 py-2">版本</th>
                <th className="px-3 py-2">更新时间</th>
                <th className="px-3 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((statement) => (
                <tr
                  key={statement.id}
                  className={`cursor-pointer border-b border-ui-border-faint align-top hover:bg-ui-bg-subtle ${
                    selectedId === statement.id ? "bg-ui-bg-subtle" : ""
                  }`}
                  onClick={() => void openDetail(statement.id)}
                >
                  <td className="px-3 py-2">
                    <div className="font-medium">{statement.snapshot?.store_name ?? statement.store_code}</div>
                    <div className="text-xs text-ui-fg-subtle">
                      {formatTime(statement.period_start)} ～ {formatTime(statement.period_end)}
                    </div>
                    <div className="break-all font-mono text-[10px] text-ui-fg-subtle">{statement.statement_key}</div>
                  </td>
                  <td className="px-3 py-2">{statement.currency_code}</td>
                  <td className={`px-3 py-2 text-right font-medium ${Number(statement.payable_amount ?? 0) < 0 ? "text-ui-fg-error" : ""}`}>
                    {statement.payable_amount ?? statement.snapshot?.totals.payable_amount ?? "-"}
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={statement.status} /></td>
                  <td className="px-3 py-2">v{statement.version}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-ui-fg-subtle">{formatTime(statement.updated_at)}</td>
                  <td className="px-3 py-2">
                    <Button
                      size="small"
                      variant={selectedId === statement.id ? "primary" : "secondary"}
                      onClick={(event) => {
                        event.stopPropagation()
                        void openDetail(statement.id)
                      }}
                    >
                      查看详情
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
