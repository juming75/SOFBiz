import Link from "next/link"
import { redirect } from "next/navigation"
import { getCustomer } from "@/lib/auth"
import { listCustomerOrders } from "@/lib/data/orders"
import {
  formatDate,
  formatPrice,
  orderStatusLabel,
  paymentStatusLabel,
} from "@/lib/format"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "我的订单",
  robots: { index: false, follow: false },
}

export default async function AccountOrdersPage() {
  const customer = await getCustomer()
  if (!customer) {
    redirect("/login?redirect=/account/orders")
  }

  const { orders, count } = await listCustomerOrders()

  return (
    <div className="shell py-14">
      <div className="flex flex-col gap-4 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">账户 / Orders</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">我的订单</h1>
          <p className="mt-2 text-sm text-slate">
            共 {count} 笔订单 · 下单账号 {customer.email}
          </p>
        </div>
        <Link
          href="/products"
          className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
        >
          继续采购 →
        </Link>
      </div>

      {orders.length ? (
        <div className="mt-8 divide-y divide-line border-y border-line">
          {orders.map((order) => (
            <Link
              key={order.id}
              href={`/order/${order.id}`}
              className="flex flex-col gap-3 py-5 transition-colors hover:bg-mist sm:flex-row sm:items-center sm:justify-between sm:px-3"
            >
              <div className="min-w-0">
                <p className="text-[15px] font-semibold">
                  订单 #{order.display_id ?? order.id}
                </p>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
                  {order.id}
                </p>
                <p className="mt-1 text-xs text-slate">{formatDate(order.created_at)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate">
                <span className="border border-line px-2.5 py-1">
                  {orderStatusLabel(order.status)}
                </span>
                <span className="border border-line px-2.5 py-1">
                  {paymentStatusLabel(order.payment_status)}
                </span>
                <span className="text-base font-semibold text-ink">
                  {formatPrice(order.total, order.currency_code)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="mt-8 border border-line bg-mist p-6 text-sm text-slate">
          还没有订单。完成一次结算后，订单会显示在这里。
        </div>
      )}

      <Link
        href="/account"
        className="mt-10 inline-block font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
      >
        ← 返回账户
      </Link>
    </div>
  )
}
