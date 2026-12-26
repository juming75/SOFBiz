import Link from "next/link"
import { notFound } from "next/navigation"
import { getOrder } from "@/lib/data/orders"
import {
  formatDate,
  formatPrice,
  orderStatusLabel,
  paymentStatusLabel,
} from "@/lib/format"
import { MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "@/lib/config"
import { groupOrderItemsBySplits, type OrderStoreSplitView } from "@/lib/store-groups"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "订单详情",
  robots: { index: false, follow: false },
}

type Params = Promise<{ id: string }>

export default async function OrderPage({ params }: { params: Params }) {
  const { id } = await params
  const order = await getOrder(id)
  if (!order) {
    notFound()
  }

  const currencyCode = order.currency_code ?? ""
  const address = order.shipping_address
  const ofbizOrderId = (order.metadata?.ofbiz_order_id as string | undefined) ?? null

  let storeSplits: OrderStoreSplitView[] = []
  try {
    const splitUrl = new URL(`${MEDUSA_BACKEND_URL}/store/erp/order-splits`)
    splitUrl.searchParams.set("order_id", order.id)
    if (order.email) splitUrl.searchParams.set("customer_email", order.email)
    const splitResponse = await fetch(splitUrl.toString(), {
      cache: "no-store",
      headers: {
        accept: "application/json",
        "x-publishable-api-key": MEDUSA_PUBLISHABLE_KEY,
      },
    })
    if (splitResponse.ok) {
      const payload = (await splitResponse.json()) as { items?: OrderStoreSplitView[] }
      storeSplits = Array.isArray(payload.items) ? payload.items : []
    }
  } catch {
    storeSplits = []
  }
  const itemGroups = groupOrderItemsBySplits(order.items, storeSplits)

  return (
    <div className="shell py-14">
      <div className="flex flex-col gap-4 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">订单详情 / Order</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">
            订单 #{order.display_id ?? order.id}
          </h1>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
            {order.id}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="border border-line px-3 py-1.5 text-slate">
            交易状态：{orderStatusLabel(order.status)}
          </span>
          <span className="border border-line px-3 py-1.5 text-slate">
            支付：{paymentStatusLabel(order.payment_status)}
          </span>
        </div>
      </div>

      <div className="mt-8 grid gap-12 lg:grid-cols-[1.4fr_0.6fr]">
        <div>
          <div className="space-y-6">
            {itemGroups.map((group) => (
              <section key={`${group.code}-${group.split?.id ?? "cart"}`} className="border border-line">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-mist/60 px-5 py-3">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">Store Split</p>
                    <h2 className="text-base font-bold">{group.name}</h2>
                  </div>
                  {group.split ? (
                    <div className="text-right text-xs text-slate">
                      <p>应付 {formatPrice(Number(group.split.payable_amount ?? 0), group.split.currency_code ?? currencyCode)}</p>
                      <p className="mt-1 font-mono">{group.split.ofbiz_order_id ?? group.split.fulfillment_status ?? "待同步"}</p>
                    </div>
                  ) : null}
                </header>
                <div className="divide-y divide-line">
                  {group.items.map((item) => (
                    <div key={item.id} className="flex gap-4 px-5 py-5 sm:gap-6">
                      <div className="h-20 w-20 shrink-0 overflow-hidden bg-mist">
                        {item.thumbnail ? (
                          <img
                            src={item.thumbnail}
                            alt={item.product_title ?? item.title}
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                      </div>
                      <div className="flex flex-1 items-start justify-between gap-4">
                        <div>
                          <p className="text-[15px] font-semibold">
                            {item.product_title ?? item.title}
                          </p>
                          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
                            {item.variant_title ?? item.variant?.title ?? "默认规格"} · × {item.quantity}
                          </p>
                          <p className="mt-2 text-sm text-slate">
                            单价 {formatPrice(item.unit_price, currencyCode)}
                          </p>
                        </div>
                        <p className="shrink-0 text-base font-semibold">
                          {formatPrice(item.total, currencyCode)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div className="border border-line p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
                收货地址
              </p>
              <div className="mt-3 space-y-1 text-sm leading-relaxed">
                <p className="font-semibold">
                  {[address?.first_name, address?.last_name].filter(Boolean).join(" ") || "—"}
                </p>
                {address?.company ? <p className="text-slate">{address.company}</p> : null}
                <p className="text-slate">
                  {[address?.address_1, address?.address_2].filter(Boolean).join(" ") || "—"}
                </p>
                <p className="text-slate">
                  {[address?.city, address?.province, address?.postal_code]
                    .filter(Boolean)
                    .join(" ") || "—"}
                </p>
                <p className="font-mono text-xs uppercase text-slate">
                  {address?.country_code ?? "—"}
                </p>
                {address?.phone ? <p className="text-slate">{address.phone}</p> : null}
              </div>
            </div>

            <div className="border border-line p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
                履约 / 对接
              </p>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-slate">下单时间</dt>
                  <dd>{formatDate(order.created_at)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate">联系邮箱</dt>
                  <dd className="truncate">{order.email ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate">OFBiz 订单</dt>
                  <dd className="font-mono text-xs">
                    {ofbizOrderId ?? "待同步"}
                  </dd>
                </div>
              </dl>
              <p className="mt-4 text-xs leading-relaxed text-slate">
                OFBiz 受理后，订单状态与物流信息会通过回调写回本页。
              </p>
            </div>
          </div>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="border border-line p-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
              金额 / Totals
            </p>
            <dl className="mt-5 space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate">商品小计</dt>
                <dd>{formatPrice(order.subtotal, currencyCode)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate">运费</dt>
                <dd>{formatPrice(order.shipping_total, currencyCode)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate">税费</dt>
                <dd>{formatPrice(order.tax_total, currencyCode)}</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-3 text-base font-semibold">
                <dt>合计</dt>
                <dd>{formatPrice(order.total, currencyCode)}</dd>
              </div>
            </dl>
            <Link href="/products" className="btn-outline mt-6 w-full">
              继续采购
            </Link>
          </div>
        </aside>
      </div>
    </div>
  )
}
