"use client"

/**
 * 淘宝风格购物车交互区（/cart）。
 *
 * 数据全部来自服务端 page.tsx 组装的真实 Medusa 购物车行视图模型；
 * 数量修改/单行删除继续走既有 updateLineItem/removeLineItem server actions（原生表单可用），
 * 批量删除走 removeSelectedLineItems，勾选结算通过 /checkout?lines=id1,id2 交给结算链路。
 *
 * 纪律：不放置无后端支撑的“移入收藏/超级立减/降价/分期免息”等假动作；
 * 复选框只驱动真实的批量删除、选中合计与勾选结算。
 * 样式统一在 .tb-cart 命名空间内使用 Tailwind 工具类，避免与其他页面的购物车类互相覆盖。
 */

import { useEffect, useMemo, useTransition, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  removeLineItem,
  removeSelectedLineItems,
  updateLineItem,
} from "@/lib/actions"
import { formatPrice } from "@/lib/format"

export interface TaobaoCartRow {
  id: string
  title: string
  variantTitle: string
  thumbnail: string | null
  unitPrice: number | null
  lineTotal: number | null
  quantity: number
  sku: string
  stockLabel: string | null
  stockTone: "ok" | "low" | "make" | "unknown"
}

export interface TaobaoCartGroup {
  code: string
  name: string
  rows: TaobaoCartRow[]
}

export interface TaobaoCartTotals {
  subtotal: number | null
  shipping: number | null
  tax: number | null
  total: number | null
}

interface TaobaoCartProps {
  groups: TaobaoCartGroup[]
  currencyCode: string
  totalQuantity: number
  totals: TaobaoCartTotals
}

function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  ariaLabel,
}: {
  checked: boolean
  indeterminate?: boolean
  onChange: () => void
  ariaLabel: string
}) {
  return (
    <input
      ref={(el) => {
        if (el) el.indeterminate = indeterminate && !checked
      }}
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      onChange={onChange}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-line accent-accent"
    />
  )
}

function StockPill({ label, tone }: { label: string; tone: TaobaoCartRow["stockTone"] }) {
  const toneClass =
    tone === "ok"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : tone === "low"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : tone === "make"
          ? "border-accent/30 bg-accent/10 text-accent-dark"
          : "border-line bg-mist text-slate"
  return (
    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none ${toneClass}`}>
      {label}
    </span>
  )
}

function QtyStepper({ row }: { row: TaobaoCartRow }) {
  const buttonClass =
    "flex h-9 w-8 items-center justify-center text-base font-bold text-slate transition-colors hover:bg-mist hover:text-accent disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-slate"
  return (
    <form action={updateLineItem} className="inline-flex h-9 items-center overflow-hidden rounded-lg border border-line bg-white">
      <input type="hidden" name="line_id" value={row.id} />
      <button
        type="submit"
        name="quantity"
        value={Math.max(1, row.quantity - 1)}
        disabled={row.quantity <= 1}
        aria-label={`减少 ${row.title} 数量`}
        className={buttonClass}
      >
        −
      </button>
      <span className="w-9 text-center text-[13px] font-black text-ink" aria-live="polite">
        {row.quantity}
      </span>
      <button
        type="submit"
        name="quantity"
        value={row.quantity + 1}
        aria-label={`增加 ${row.title} 数量`}
        className={buttonClass}
      >
        +
      </button>
    </form>
  )
}

function DeleteButton({ row, compact = false }: { row: TaobaoCartRow; compact?: boolean }) {
  return (
    <form action={removeLineItem}>
      <input type="hidden" name="line_id" value={row.id} />
      <button
        type="submit"
        className={
          compact
            ? "flex h-9 w-9 items-center justify-center rounded-lg border border-line text-slate transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-500"
            : "text-xs font-semibold text-slate underline-offset-4 transition-colors hover:text-accent hover:underline"
        }
        aria-label={`删除 ${row.title}`}
        title="删除"
      >
        {compact ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="h-4 w-4" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
          </svg>
        ) : (
          "删除"
        )}
      </button>
    </form>
  )
}

function CartRow({
  row,
  currencyCode,
  selected,
  onToggle,
}: {
  row: TaobaoCartRow
  currencyCode: string
  selected: boolean
  onToggle: () => void
}) {
  return (
    <div className="flex items-start gap-3 px-3 py-4 sm:px-5 md:items-center md:gap-4">
      <div className="pt-7 md:pt-0">
        <Checkbox checked={selected} onChange={onToggle} ariaLabel={`选择 ${row.title}`} />
      </div>

      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-line bg-mist md:h-[88px] md:w-[88px]">
        {row.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={row.thumbnail} alt={row.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-mist to-line/60 text-xl font-black text-slate/50">
            {(row.title || "P").slice(0, 1)}
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 text-[13px] font-bold leading-snug text-ink md:text-sm">
          {row.title}
        </h3>
        <p className="mt-1 truncate text-[11px] text-slate md:text-xs">{row.variantTitle}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {row.sku ? (
            <span className="rounded border border-line bg-mist px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-slate">
              ERP {row.sku}
            </span>
          ) : null}
          {row.stockLabel ? <StockPill label={row.stockLabel} tone={row.stockTone} /> : null}
        </div>

        {/* 移动端价格 + 步进 + 删除 */}
        <div className="mt-3 flex items-center justify-between gap-2 md:hidden">
          <span className="text-base font-black text-accent">
            {formatPrice(row.unitPrice, currencyCode)}
          </span>
          <div className="flex items-center gap-2">
            <QtyStepper row={row} />
            <DeleteButton row={row} compact />
          </div>
        </div>
      </div>

      {/* 桌面端列：单价 / 步进 / 小计 / 删除 */}
      <div className="hidden w-28 shrink-0 text-right md:block">
        <p className="text-[15px] font-black text-accent">{formatPrice(row.unitPrice, currencyCode)}</p>
      </div>
      <div className="hidden w-32 shrink-0 justify-center md:flex">
        <QtyStepper row={row} />
      </div>
      <div className="hidden w-24 shrink-0 text-right md:block">
        <p className="text-[15px] font-black text-ink">{formatPrice(row.lineTotal, currencyCode)}</p>
      </div>
      <div className="hidden w-14 shrink-0 text-right md:block">
        <DeleteButton row={row} />
      </div>
    </div>
  )
}

export function TaobaoCart({ groups, currencyCode, totalQuantity, totals }: TaobaoCartProps) {
  const router = useRouter()
  const allRows = useMemo(() => groups.flatMap((group) => group.rows), [groups])
  const allIds = useMemo(() => allRows.map((row) => row.id), [allRows])
  const allIdsKey = allIds.join(",")

  const [selected, setSelected] = useState<Set<string>>(() => new Set(allIds))
  const [query, setQuery] = useState("")
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [bulkPending, startBulkTransition] = useTransition()

  // server action / router.refresh 后行集合可能变化（删除/数量更新），剔除已不存在的选中 id
  useEffect(() => {
    setSelected((prev) => {
      const valid = new Set(allIdsKey ? allIdsKey.split(",") : [])
      let changed = false
      const next = new Set<string>()
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id)
        else changed = true
      })
      return changed ? next : prev
    })
  }, [allIdsKey])

  const keyword = query.trim().toLowerCase()
  const visibleGroups = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          rows: keyword
            ? group.rows.filter((row) =>
                [row.title, row.variantTitle, row.sku, group.name]
                  .join(" ")
                  .toLowerCase()
                  .includes(keyword)
              )
            : group.rows,
        }))
        .filter((group) => group.rows.length > 0),
    [groups, keyword]
  )
  const visibleIds = useMemo(() => visibleGroups.flatMap((group) => group.rows.map((row) => row.id)), [visibleGroups])

  const selectedRows = useMemo(() => allRows.filter((row) => selected.has(row.id)), [allRows, selected])
  const selectedKinds = selectedRows.length
  const selectedUnits = selectedRows.reduce((sum, row) => sum + row.quantity, 0)
  const selectedGoodsTotal = selectedRows.reduce(
    (sum, row) => sum + (row.lineTotal ?? (row.unitPrice ?? 0) * row.quantity),
    0
  )
  const allSelected = allIds.length > 0 && selected.size === allIds.length
  const visibleAllSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id))
  const visibleSomeSelected = visibleIds.some((id) => selected.has(id))

  const toggleId = (id: string) => {
    setBulkError(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleVisible = () => {
    setBulkError(null)
    setSelected((prev) => {
      const next = new Set(prev)
      const turnOn = !visibleIds.every((id) => next.has(id))
      visibleIds.forEach((id) => {
        if (turnOn) next.add(id)
        else next.delete(id)
      })
      return next
    })
  }

  const toggleGroup = (groupId: string) => {
    const group = visibleGroups.find((item) => item.code === groupId)
    if (!group) return
    const ids = group.rows.map((row) => row.id)
    setBulkError(null)
    setSelected((prev) => {
      const next = new Set(prev)
      const turnOn = !ids.every((id) => next.has(id))
      ids.forEach((id) => {
        if (turnOn) next.add(id)
        else next.delete(id)
      })
      return next
    })
  }

  const checkoutHref =
    selectedKinds === 0
      ? null
      : allSelected
        ? "/checkout"
        : `/checkout?lines=${selectedRows.map((row) => row.id).join(",")}`

  const handleBulkDelete = () => {
    const ids = [...selected]
    if (!ids.length || bulkPending) return
    if (!window.confirm(`确认删除选中的 ${ids.length} 种商品？`)) return
    setBulkError(null)
    startBulkTransition(async () => {
      const result = await removeSelectedLineItems(ids)
      if (!result.ok) setBulkError(result.error ?? `${result.failed} 个商品删除失败`)
      setSelected(new Set())
      router.refresh()
    })
  }

  const settleTotal = allSelected && totals.total !== null ? totals.total : selectedGoodsTotal

  return (
    <div className="tb-cart" data-cart-scope="taobao">
      {/* 标题 + 车内搜索 */}
      <div className="flex flex-col gap-4 border-b border-line pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[28px] font-black italic leading-none tracking-tight text-accent">购物车</h1>
          <span className="text-sm font-bold text-ink">
            全部商品 <span className="text-accent">({totalQuantity})</span>
          </span>
        </div>
        <div className="relative w-full lg:w-80">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            placeholder="搜索购物车内商品 / ERP 编码"
            aria-label="搜索购物车内商品"
            className="h-10 w-full rounded-full border border-line bg-mist/70 pl-4 pr-11 text-[13px] text-ink placeholder:text-slate/70 focus:border-accent focus:bg-white focus:outline-none"
          />
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate"
            aria-hidden
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
          </svg>
        </div>
      </div>

      {/* 批量工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <label className="flex cursor-pointer items-center gap-2 text-[13px] font-black text-ink">
            <Checkbox
              checked={visibleAllSelected}
              indeterminate={!visibleAllSelected && visibleSomeSelected}
              onChange={toggleVisible}
              ariaLabel="全选当前商品"
            />
            全选
          </label>
          <button
            type="button"
            onClick={handleBulkDelete}
            disabled={selectedKinds === 0 || bulkPending}
            className="h-8 rounded-lg border border-line bg-white px-3 text-xs font-bold text-ink transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line disabled:hover:bg-white disabled:hover:text-ink"
          >
            {bulkPending ? "删除中…" : `删除选中${selectedKinds ? ` (${selectedKinds})` : ""}`}
          </button>
          {bulkError ? <span className="text-xs font-semibold text-red-500">{bulkError}</span> : null}
        </div>
        <span className="text-[11px] text-slate">
          {keyword ? `筛选出 ${visibleIds.length} 种商品` : "平台统一收款 · 按店铺拆单履约"}
        </span>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* 店铺分组商品列表 */}
        <div className="min-w-0 space-y-4">
          {visibleGroups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white px-6 py-16 text-center">
              <p className="text-base font-black text-ink">没有匹配的购物车商品</p>
              <p className="mt-2 text-sm text-slate">换个关键词，或清空搜索查看全部商品。</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mt-6 h-10 rounded-full border border-ink px-6 text-sm font-bold text-ink transition-colors hover:bg-ink hover:text-white"
              >
                清空搜索
              </button>
            </div>
          ) : (
            visibleGroups.map((group) => {
              const groupIds = group.rows.map((row) => row.id)
              const groupChecked = groupIds.every((id) => selected.has(id))
              const groupIndeterminate = groupIds.some((id) => selected.has(id)) && !groupChecked
              return (
                <section key={group.code} className="overflow-hidden rounded-2xl border border-line bg-white shadow-[0_10px_30px_-24px_rgba(15,22,30,0.35)]">
                  <header className="flex items-center gap-2.5 border-b border-line bg-mist/50 px-3 py-3 sm:px-5">
                    <Checkbox
                      checked={groupChecked}
                      indeterminate={groupIndeterminate}
                      onChange={() => toggleGroup(group.code)}
                      ariaLabel={`选择店铺 ${group.name} 全部商品`}
                    />
                    <span className="flex h-5 shrink-0 items-center rounded bg-accent px-1.5 text-[10px] font-black tracking-wide text-white">
                      自营
                    </span>
                    <h2 className="truncate text-[13px] font-black text-ink sm:text-sm">{group.name}</h2>
                    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-sky-500" fill="currentColor" aria-hidden>
                      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1.2 14.4-3.2-3.2 1.13-1.13 2.07 2.07 4.27-4.27 1.13 1.13-5.4 5.4Z" />
                    </svg>
                    <span className="ml-auto hidden shrink-0 text-[11px] text-slate sm:block">{group.rows.length} 种商品</span>
                  </header>
                  <div className="divide-y divide-line">
                    {group.rows.map((row) => (
                      <CartRow
                        key={row.id}
                        row={row}
                        currencyCode={currencyCode}
                        selected={selected.has(row.id)}
                        onToggle={() => toggleId(row.id)}
                      />
                    ))}
                  </div>
                </section>
              )
            })
          )}
        </div>

        {/* 桌面端：结算明细吸顶卡 */}
        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-2xl border border-line bg-white p-6 shadow-[0_18px_42px_-28px_rgba(15,22,30,0.5)]">
            <h2 className="text-base font-black tracking-wide text-ink">结算明细</h2>

            {selectedKinds === 0 ? (
              <div className="py-8 text-center">
                <div className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-mist text-slate/40">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="h-10 w-10" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 0 0-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 0 0-16.536-1.84M7.5 14.25 5.106 5.272M6 20.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm12.75 0a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" />
                  </svg>
                  <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[11px] font-black text-white">
                    空
                  </span>
                </div>
                <p className="mt-4 text-sm font-black text-accent">选择商品查看实际支付价格</p>
              </div>
            ) : (
              <>
                <div className="mt-4 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate">已选商品</span>
                    <span className="font-bold text-ink">
                      {selectedUnits} 件 / {selectedKinds} 种
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate">商品金额</span>
                    <span className="font-bold text-ink">{formatPrice(selectedGoodsTotal, currencyCode)}</span>
                  </div>
                </div>

                {allSelected && totals.total !== null ? (
                  <dl className="mt-4 space-y-2 border-t border-line pt-4 text-[13px]">
                    <div className="flex justify-between">
                      <dt className="text-slate">商品小计</dt>
                      <dd>{formatPrice(totals.subtotal, currencyCode)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate">运费</dt>
                      <dd>{formatPrice(totals.shipping, currencyCode)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate">税费</dt>
                      <dd>{formatPrice(totals.tax, currencyCode)}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-4 rounded-lg bg-mist px-3 py-2 text-[11px] leading-relaxed text-slate">
                    勾选结算仅包含所选商品；运费与税费在结算页按勾选商品实时计算，未勾选商品保留在购物车。
                  </p>
                )}

                <div className="mt-4 flex items-end justify-between border-t border-line pt-4">
                  <span className="text-sm font-black text-ink">合计{allSelected ? "（整单）" : "（勾选）"}:</span>
                  <span className="text-[26px] font-black leading-none text-accent">
                    {formatPrice(settleTotal, currencyCode)}
                  </span>
                </div>

                {checkoutHref ? (
                  <Link
                    href={checkoutHref}
                    className="mt-5 flex h-12 w-full items-center justify-center rounded-full bg-accent text-base font-black tracking-[0.2em] text-white shadow-[0_14px_28px_-14px_rgba(255,90,31,0.8)] transition-colors hover:bg-accent-dark"
                  >
                    结算{selectedUnits > 0 ? ` (${selectedUnits})` : ""}
                  </Link>
                ) : null}
                <p className="mt-3 text-center text-[11px] leading-relaxed text-slate">
                  提交后生成 Medusa 订单并同步 OFBiz，平台统一收款、按店铺拆单履约
                </p>
                <Link
                  href="/products"
                  className="mt-2 block text-center text-xs font-semibold text-slate underline-offset-4 hover:text-accent hover:underline"
                >
                  继续选购
                </Link>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* 移动端底部吸顶结算条 */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_-18px_rgba(15,22,30,0.4)] backdrop-blur lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-slate">已选 {selectedUnits} 件</p>
            <p className="truncate text-xl font-black leading-tight text-accent">
              {formatPrice(selectedKinds === 0 ? 0 : selectedGoodsTotal, currencyCode)}
            </p>
          </div>
          {checkoutHref ? (
            <Link
              href={checkoutHref}
              className="flex h-11 min-w-[8.5rem] items-center justify-center rounded-full bg-accent px-8 text-sm font-black tracking-[0.15em] text-white transition-colors hover:bg-accent-dark"
            >
              结算{selectedUnits > 0 ? `(${selectedUnits})` : ""}
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="flex h-11 min-w-[8.5rem] cursor-not-allowed items-center justify-center rounded-full bg-line px-8 text-sm font-black tracking-[0.15em] text-white"
            >
              结算
            </button>
          )}
        </div>
      </div>
      <div className="h-[4.5rem] lg:hidden" aria-hidden />
    </div>
  )
}
