import { Fragment, useCallback, useEffect, useState } from "react"
import { Badge, Button, Heading, Text, toast } from "@medusajs/ui"
import {
  adminFetch,
  formatAmount,
  inputClass,
  LiveProduct,
  LP_STATUS_LABEL,
  optionalNumber,
  optionalText,
} from "./shared"

interface ProductDraft {
  livePrice: string
  stockQuota: string
  displaySeq: string
  lpStatusId: string
}

const LP_STATUSES = ["LP_PENDING", "LP_SHOWING", "LP_PINNED", "LP_REMOVED"]

function draftFromProduct(product: LiveProduct): ProductDraft {
  return {
    livePrice: product.livePrice != null ? String(product.livePrice) : "",
    stockQuota: product.stockQuota != null ? String(product.stockQuota) : "",
    displaySeq: product.displaySeq != null ? String(product.displaySeq) : "",
    lpStatusId: product.lpStatusId ?? "LP_PENDING",
  }
}

function lpBadge(status?: string | null) {
  if (status === "LP_PINNED") return <Badge size="2xsmall" color="purple">置顶</Badge>
  if (status === "LP_SHOWING") return <Badge size="2xsmall" color="green">讲解中</Badge>
  if (status === "LP_REMOVED") return <Badge size="2xsmall" color="grey">已下架</Badge>
  return <Badge size="2xsmall" color="orange">{LP_STATUS_LABEL[status ?? ""] ?? status ?? "待讲解"}</Badge>
}

const CartSection = ({ sessionId }: { sessionId: string }) => {
  const [products, setProducts] = useState<LiveProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [newProduct, setNewProduct] = useState({ productId: "", livePrice: "", stockQuota: "", displaySeq: "", lpStatusId: "LP_PENDING" })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<ProductDraft>({ livePrice: "", stockQuota: "", displaySeq: "", lpStatusId: "LP_PENDING" })
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminFetch<{ items: LiveProduct[] }>(
        `/admin/live/sessions/${encodeURIComponent(sessionId)}/products`
      )
      setProducts(data.items ?? [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载小黄车失败")
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    void load()
  }, [load])

  async function handleAdd() {
    const productId = optionalText(newProduct.productId)
    if (!productId) {
      toast.error("请填写商品 productId")
      return
    }
    setBusyKey("add")
    try {
      const payload: Record<string, unknown> = { productId, lpStatusId: newProduct.lpStatusId }
      const livePrice = optionalNumber(newProduct.livePrice)
      if (livePrice !== undefined) payload.livePrice = livePrice
      const stockQuota = optionalNumber(newProduct.stockQuota)
      if (stockQuota !== undefined) payload.stockQuota = Math.trunc(stockQuota)
      const displaySeq = optionalNumber(newProduct.displaySeq)
      if (displaySeq !== undefined) payload.displaySeq = Math.trunc(displaySeq)
      await adminFetch(`/admin/live/sessions/${encodeURIComponent(sessionId)}/products`, {
        method: "POST",
        body: JSON.stringify(payload),
      })
      toast.success(`商品 ${productId} 已加入小黄车`)
      setNewProduct({ productId: "", livePrice: "", stockQuota: "", displaySeq: "", lpStatusId: "LP_PENDING" })
      setShowAdd(false)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加入小黄车失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleSaveEdit(liveProductId: string) {
    setBusyKey(`save:${liveProductId}`)
    try {
      const payload: Record<string, unknown> = { lpStatusId: editDraft.lpStatusId }
      const livePrice = optionalNumber(editDraft.livePrice)
      if (livePrice !== undefined) payload.livePrice = livePrice
      const stockQuota = optionalNumber(editDraft.stockQuota)
      if (stockQuota !== undefined) payload.stockQuota = Math.trunc(stockQuota)
      const displaySeq = optionalNumber(editDraft.displaySeq)
      if (displaySeq !== undefined) payload.displaySeq = Math.trunc(displaySeq)
      await adminFetch(`/admin/live/products/${encodeURIComponent(liveProductId)}?sessionId=${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      })
      toast.success("小黄车商品已保存")
      setEditingId(null)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存小黄车商品失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleToggleStatus(product: LiveProduct) {
    const nextStatus = product.lpStatusId === "LP_REMOVED" ? "LP_PENDING" : "LP_REMOVED"
    setBusyKey(`status:${product.liveProductId}`)
    try {
      await adminFetch(`/admin/live/products/${encodeURIComponent(product.liveProductId)}?sessionId=${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        body: JSON.stringify({ lpStatusId: nextStatus }),
      })
      toast.success(nextStatus === "LP_REMOVED" ? "已下架（观众端不可加购）" : "已重新上架")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "更新状态失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleRemove(product: LiveProduct) {
    const confirmed = window.confirm(`确认将商品 ${product.productId} 移出小黄车？历史归因订单仍保留在 OrderAttribute。`)
    if (!confirmed) return
    setBusyKey(`remove:${product.liveProductId}`)
    try {
      await adminFetch(`/admin/live/products/${encodeURIComponent(product.liveProductId)}?sessionId=${encodeURIComponent(sessionId)}`, { method: "DELETE" })
      toast.success("已移出小黄车")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "移出小黄车失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleReconcile() {
    setBusyKey("reconcile")
    try {
      await adminFetch("/admin/live/attributions", {
        method: "POST",
        body: JSON.stringify({ action: "reconcile", live_session_id: sessionId }),
      })
      toast.success("已按归因订单重算小黄车计数")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "对账校准失败")
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="divide-y">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <Heading level="h2">小黄车选品与改价</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            直播价不得高于原价；下架/移出后加购与下单校验拒绝（42212）；配额余量不足拒绝（42213）
          </Text>
        </div>
        <div className="flex gap-x-2">
          <Button size="small" variant="secondary" isLoading={busyKey === "reconcile"} onClick={() => void handleReconcile()}>
            对账校准
          </Button>
          <Button size="small" onClick={() => setShowAdd((v) => !v)}>
            {showAdd ? "收起" : "选品入车"}
          </Button>
        </div>
      </div>

      {showAdd && (
        <div className="space-y-3 bg-ui-bg-subtle px-6 py-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              商品 productId
              <input
                className={inputClass}
                value={newProduct.productId}
                placeholder="CTN-001"
                onChange={(e) => setNewProduct({ ...newProduct, productId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              直播价（元）
              <input
                className={inputClass}
                inputMode="decimal"
                value={newProduct.livePrice}
                placeholder="留空按原价"
                onChange={(e) => setNewProduct({ ...newProduct, livePrice: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              库存配额
              <input
                className={inputClass}
                inputMode="numeric"
                value={newProduct.stockQuota}
                placeholder="留空不限"
                onChange={(e) => setNewProduct({ ...newProduct, stockQuota: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              展示顺序
              <input
                className={inputClass}
                inputMode="numeric"
                value={newProduct.displaySeq}
                placeholder="留空追加"
                onChange={(e) => setNewProduct({ ...newProduct, displaySeq: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              状态
              <select
                className={inputClass}
                value={newProduct.lpStatusId}
                onChange={(e) => setNewProduct({ ...newProduct, lpStatusId: e.target.value })}
              >
                {LP_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {LP_STATUS_LABEL[status] ?? status}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-x-2">
            <Button size="small" variant="transparent" onClick={() => setShowAdd(false)}>
              取消
            </Button>
            <Button size="small" isLoading={busyKey === "add"} onClick={() => void handleAdd()}>
              加入小黄车
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">加载小黄车…</Text>
      ) : products.length === 0 ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">本场小黄车暂无商品，点击「选品入车」添加。</Text>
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
                <th className="px-4 py-2 text-left font-medium">状态</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {products.map((product) => (
                <Fragment key={product.liveProductId}>
                  <tr>
                    <td className="px-6 py-3">
                      <div className="font-medium">{product.productId}</div>
                      <div className="font-mono text-xs text-ui-fg-subtle">
                        #{product.displaySeq ?? "-"} · {product.liveProductId}
                      </div>
                    </td>
                    <td className="px-4 py-3">{formatAmount(product.livePrice)}</td>
                    <td className="px-4 py-3 text-ui-fg-subtle">
                      {product.stockQuota ?? "不限"} / {product.stockSold ?? 0}
                    </td>
                    <td className="px-4 py-3">{product.clickCount ?? 0}</td>
                    <td className="px-4 py-3">{product.orderCount ?? 0}</td>
                    <td className="px-4 py-3">{formatAmount(product.gmvAmount)}</td>
                    <td className="px-4 py-3">{lpBadge(product.lpStatusId)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-x-1">
                        <Button
                          size="small"
                          variant="transparent"
                          onClick={() => {
                            if (editingId === product.liveProductId) {
                              setEditingId(null)
                            } else {
                              setEditingId(product.liveProductId)
                              setEditDraft(draftFromProduct(product))
                            }
                          }}
                        >
                          {editingId === product.liveProductId ? "取消" : "改价/配额"}
                        </Button>
                        <Button
                          size="small"
                          variant="secondary"
                          isLoading={busyKey === `status:${product.liveProductId}`}
                          onClick={() => void handleToggleStatus(product)}
                        >
                          {product.lpStatusId === "LP_REMOVED" ? "上架" : "下架"}
                        </Button>
                        <Button
                          size="small"
                          variant="transparent"
                          isLoading={busyKey === `remove:${product.liveProductId}`}
                          onClick={() => void handleRemove(product)}
                        >
                          移出
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {editingId === product.liveProductId && (
                    <tr className="bg-ui-bg-subtle">
                      <td colSpan={8} className="px-6 py-4">
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                            直播价（元）
                            <input
                              className={inputClass}
                              inputMode="decimal"
                              value={editDraft.livePrice}
                              onChange={(e) => setEditDraft({ ...editDraft, livePrice: e.target.value })}
                            />
                          </label>
                          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                            库存配额
                            <input
                              className={inputClass}
                              inputMode="numeric"
                              value={editDraft.stockQuota}
                              onChange={(e) => setEditDraft({ ...editDraft, stockQuota: e.target.value })}
                            />
                          </label>
                          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                            展示顺序
                            <input
                              className={inputClass}
                              inputMode="numeric"
                              value={editDraft.displaySeq}
                              onChange={(e) => setEditDraft({ ...editDraft, displaySeq: e.target.value })}
                            />
                          </label>
                          <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
                            状态
                            <select
                              className={inputClass}
                              value={editDraft.lpStatusId}
                              onChange={(e) => setEditDraft({ ...editDraft, lpStatusId: e.target.value })}
                            >
                              {LP_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {LP_STATUS_LABEL[status] ?? status}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="mt-3 flex justify-end gap-x-2">
                          <Button size="small" variant="transparent" onClick={() => setEditingId(null)}>
                            取消
                          </Button>
                          <Button
                            size="small"
                            isLoading={busyKey === `save:${product.liveProductId}`}
                            onClick={() => void handleSaveEdit(product.liveProductId)}
                          >
                            保存修改
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default CartSection
