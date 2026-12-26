import Link from "next/link"
import { removeLineItem, updateLineItem } from "@/lib/actions"
import { getCart, getCartLiveSource } from "@/lib/data/cart"
import { formatPrice } from "@/lib/format"
import { groupLineItemsByStore } from "@/lib/store-groups"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "购物车",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ error?: string }>

export default async function CartPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { error } = await searchParams
  const cart = await getCart()

  if (!cart || !cart.items?.length) {
    return (
      <div className="shell py-24">
        <p className="eyebrow">购物车 / Cart</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">购物车还是空的</h1>
        <p className="mt-3 text-sm text-slate">先从商品目录选择规格，再加入购物车。</p>
        <Link href="/products" className="btn-primary mt-8">
          浏览商品目录
        </Link>
      </div>
    )
  }

  const currencyCode = cart.currency_code ?? ""
  const liveSource = getCartLiveSource(cart)
  const storeGroups = groupLineItemsByStore(cart.items)

  return (
    <div className="shell py-14">
      <div className="flex items-end justify-between border-b border-line pb-6">
        <div>
          <p className="eyebrow">购物车 / Cart</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">确认采购清单</h1>
        </div>
        <Link
          href="/products"
          className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
        >
          继续选购 →
        </Link>
      </div>

      {error ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          {error}
        </p>
      ) : null}

      {liveSource ? (
        <p className="mt-6 border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent-dark">
          本单来自直播间场次 <span className="font-mono">{liveSource.liveSessionId}</span>
          （{liveSource.anchorType === "ROBOT" ? "AI 虚拟主播" : liveSource.anchorType}）
          ，下单后将自动计入直播成交归因。
        </p>
      ) : null}

      <div className="mt-8 grid gap-12 lg:grid-cols-[1.55fr_0.45fr]">
        <div className="space-y-8">
          <p className="border border-line bg-mist px-4 py-3 text-sm text-slate">
            当前购物车包含 {storeGroups.length} 个店铺分组；平台统一收款，提交后按店铺拆单并分别同步履约。
          </p>
          {storeGroups.map((group) => (
            <section key={group.code} className="border border-line">
              <header className="flex items-center justify-between gap-4 border-b border-line bg-mist/60 px-5 py-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">Store</p>
                  <h2 className="text-base font-bold">{group.name}</h2>
                </div>
                <span className="font-mono text-xs text-slate">{group.items.length} 行</span>
              </header>
              <div className="divide-y divide-line">
                {group.items.map((item) => (
                  <div key={item.id} className="flex gap-4 px-5 py-6 sm:gap-6">
                    <div className="h-24 w-24 shrink-0 overflow-hidden bg-mist sm:h-28 sm:w-28">
                      {item.thumbnail ? (
                        <img
                          src={item.thumbnail}
                          alt={item.product_title ?? item.title}
                          className="h-full w-full object-cover"
                        />
                      ) : null}
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-4 sm:flex-row">
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold">
                          {item.product_title ?? item.title}
                        </p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
                          {item.variant_title ?? item.variant?.title ?? "默认规格"}
                        </p>
                        <p className="mt-2 text-sm text-slate">
                          单价 {formatPrice(item.unit_price, currencyCode)}
                        </p>

                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          <form action={updateLineItem} className="flex items-center gap-2">
                            <input type="hidden" name="line_id" value={item.id} />
                            <input
                              name="quantity"
                              type="number"
                              min={1}
                              step={1}
                              defaultValue={item.quantity}
                              className="h-9 w-20 border border-line px-2 font-mono text-sm focus:border-ink focus:outline-none"
                              aria-label="数量"
                            />
                            <button
                              type="submit"
                              className="h-9 border border-line px-3 text-xs text-slate hover:border-ink hover:text-ink"
                            >
                              更新
                            </button>
                          </form>

                          <form action={removeLineItem}>
                            <input type="hidden" name="line_id" value={item.id} />
                            <button
                              type="submit"
                              className="h-9 px-2 text-xs text-slate underline-offset-4 hover:text-accent hover:underline"
                            >
                              移除
                            </button>
                          </form>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate">
                          小计
                        </p>
                        <p className="mt-1 text-base font-semibold">
                          {formatPrice(item.total, currencyCode)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="border border-line p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              订单汇总 / Summary
            </p>
            <dl className="mt-5 space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate">商品小计</dt>
                <dd>{formatPrice(cart.item_subtotal, currencyCode)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate">运费</dt>
                <dd>{formatPrice(cart.shipping_total, currencyCode)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate">税费</dt>
                <dd>{formatPrice(cart.tax_total, currencyCode)}</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-3 text-base font-semibold">
                <dt>合计</dt>
                <dd>{formatPrice(cart.total, currencyCode)}</dd>
              </div>
            </dl>
            <Link href="/checkout" className="btn-primary mt-6 w-full">
              去结算
            </Link>
            <p className="mt-4 text-xs leading-relaxed text-slate">
              运费与税费在结算页根据收货地址与配送方式计算。
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
