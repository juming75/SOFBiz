/**
 * IE 标准成本差异 Tab：五类差异（材料价/量、人工费率/效率、制造费用）登记 + 列表 + 净差异汇总。
 * 数据：/admin/ie/cost-variances（GET 列表 / POST 登记，UPSERT 重算）。
 */

import { useCallback, useState } from "react"
import { ArrowPath, Plus } from "@medusajs/icons"
import { Button, Container, Table, Text } from "@medusajs/ui"
import {
  formatDateTime,
  formatMoney,
  inputClass,
  listIeCostVariances,
  VARIANCE_TYPE_LABEL,
  type IeCostVarianceList,
} from "./shared"
import { SectionError, StatCell } from "./ui"

const PAGE_SIZE = 20

export const CostVarianceSection = () => {
  const [data, setData] = useState<IeCostVarianceList | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [productId, setProductId] = useState("")
  const [varianceType, setVarianceType] = useState("")

  // 登记表单
  const [draft, setDraft] = useState({
    productId: "",
    varianceType: "",
    workEffortId: "",
    stdAmount: "",
    actualAmount: "",
    remarks: "",
  })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const query: Record<string, string | number> = { pageSize: PAGE_SIZE, pageIndex: page }
      if (productId.trim()) query.productId = productId.trim()
      if (varianceType) query.varianceType = varianceType
      const result = await listIeCostVariances(query)
      setData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [page, productId, varianceType])

  const submit = async () => {
    if (!draft.productId.trim() || !draft.varianceType || !draft.actualAmount.trim()) {
      setError("产品 / 差异类型 / 实际金额为必填（人工效率类可省标准金额自动推导）")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        productId: draft.productId.trim(),
        varianceType: draft.varianceType,
        actualAmount: Number(draft.actualAmount),
      }
      if (draft.workEffortId.trim()) payload.workEffortId = draft.workEffortId.trim()
      if (draft.stdAmount.trim()) payload.stdAmount = Number(draft.stdAmount)
      if (draft.remarks.trim()) payload.remarks = draft.remarks.trim()
      const res = await fetch("/admin/ie/cost-variances", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const text = await res.text()
      if (!res.ok) {
        let message = `请求失败 (${res.status})`
        try {
          const body = JSON.parse(text) as Record<string, unknown>
          if (typeof body.message === "string") message = body.message
        } catch {
          /* ignore */
        }
        throw new Error(message)
      }
      setDraft({ productId: "", varianceType: "", workEffortId: "", stdAmount: "", actualAmount: "", remarks: "" })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.count / data.pageSize)) : 1

  return (
    <Container className="divide-y divide-ui-border-base p-0">
      <SectionError error={error} />
      <div className="space-y-4 px-6 py-4">
        {data && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCell
              label="净差异（正=净超支）"
              value={formatMoney(data.totalAmount)}
              tone={data.totalAmount > 0 ? "error" : "positive"}
            />
            <StatCell label="记录数" value={String(data.count)} />
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            产品
            <input
              className={`${inputClass} w-36`}
              value={productId}
              placeholder="留空=全部"
              onChange={(e) => setProductId(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            差异类型
            <select
              className={`${inputClass} w-32`}
              value={varianceType}
              onChange={(e) => {
                setVarianceType(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部</option>
              {Object.entries(VARIANCE_TYPE_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              setPage(1)
              void load()
            }}
          >
            <ArrowPath />
            刷新
          </Button>
        </div>

        {data && (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>差异 ID</Table.HeaderCell>
                <Table.HeaderCell>产品</Table.HeaderCell>
                <Table.HeaderCell>类型</Table.HeaderCell>
                <Table.HeaderCell>工单</Table.HeaderCell>
                <Table.HeaderCell>标准金额</Table.HeaderCell>
                <Table.HeaderCell>实际金额</Table.HeaderCell>
                <Table.HeaderCell>差异（正=超支）</Table.HeaderCell>
                <Table.HeaderCell>归属时间</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {data.items.map((item) => (
                <Table.Row key={item.varianceId}>
                  <Table.Cell className="font-mono text-xs">{item.varianceId}</Table.Cell>
                  <Table.Cell className="font-mono text-xs">{item.productId ?? "-"}</Table.Cell>
                  <Table.Cell>{VARIANCE_TYPE_LABEL[item.varianceType ?? ""] ?? item.varianceType}</Table.Cell>
                  <Table.Cell className="font-mono text-xs">{item.workEffortId ?? "-"}</Table.Cell>
                  <Table.Cell>{formatMoney(item.stdAmount)}</Table.Cell>
                  <Table.Cell>{formatMoney(item.actualAmount)}</Table.Cell>
                  <Table.Cell className={item.amount != null && item.amount > 0 ? "text-ui-fg-error" : "text-ui-fg-positive"}>
                    {formatMoney(item.amount)}
                  </Table.Cell>
                  <Table.Cell className="text-xs">{formatDateTime(item.asOfDate)}</Table.Cell>
                </Table.Row>
              ))}
              {data.items.length === 0 && (
                <Table.Row>
                  <td colSpan={8} className="px-4 py-3 text-sm text-ui-fg-subtle">
                    暂无差异记录
                  </td>
                </Table.Row>
              )}
            </Table.Body>
          </Table>
        )}

        {data && data.count > 0 && (
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="small"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <Text size="small" className="text-ui-fg-subtle">
              第 {page} / {totalPages} 页（共 {data.count} 条）
            </Text>
            <Button
              variant="secondary"
              size="small"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </div>
        )}

        <div className="space-y-3 rounded-md border border-ui-border-base px-4 py-3">
          <Text size="base" className="font-medium">
            登记/重算差异（唯一键 = 工单 + 产品 + 类型，重提交即 UPSERT 覆盖）
          </Text>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              产品 *
              <input
                className={`${inputClass} w-32`}
                value={draft.productId}
                onChange={(e) => setDraft((d) => ({ ...d, productId: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              类型 *
              <select
                className={`${inputClass} w-32`}
                value={draft.varianceType}
                onChange={(e) => setDraft((d) => ({ ...d, varianceType: e.target.value }))}
              >
                <option value="">选择</option>
                {Object.entries(VARIANCE_TYPE_LABEL).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              工单（可选）
              <input
                className={`${inputClass} w-36`}
                value={draft.workEffortId}
                onChange={(e) => setDraft((d) => ({ ...d, workEffortId: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              标准金额
              <input
                className={`${inputClass} w-28`}
                value={draft.stdAmount}
                placeholder="人工效率可省"
                onChange={(e) => setDraft((d) => ({ ...d, stdAmount: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              实际金额 *
              <input
                className={`${inputClass} w-28`}
                value={draft.actualAmount}
                onChange={(e) => setDraft((d) => ({ ...d, actualAmount: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              备注
              <input
                className={`${inputClass} w-40`}
                value={draft.remarks}
                onChange={(e) => setDraft((d) => ({ ...d, remarks: e.target.value }))}
              />
            </label>
            <Button variant="primary" size="small" disabled={saving} onClick={() => void submit()}>
              <Plus />
              {saving ? "提交中…" : "登记"}
            </Button>
          </div>
          <Text size="small" className="text-ui-fg-subtle">
            人工效率（LABOR_EFF）缺标准金额时由标准工时路线 + 产量自动推导；写操作需 FULLADMIN/CARPAI_FAC_ADMIN，否则 40315
          </Text>
        </div>
      </div>
    </Container>
  )
}
