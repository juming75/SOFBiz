import Link from "next/link"
import { redirect } from "next/navigation"
import { logout } from "@/lib/actions/auth"
import { getCustomer } from "@/lib/auth"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "我的账户",
  robots: { index: false, follow: false },
}

export default async function AccountPage() {
  const customer = await getCustomer()
  if (!customer) {
    redirect("/login?redirect=/account")
  }

  const name =
    [customer.first_name, customer.last_name].filter(Boolean).join(" ") ||
    "采购账号"

  return (
    <div className="shell py-14">
      <div className="border-b border-line pb-6">
        <p className="eyebrow">账户 / Account</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">{name}</h1>
        <p className="mt-2 text-sm text-slate">{customer.email}</p>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Link
          href="/account/orders"
          className="group border border-line p-6 transition-colors hover:border-ink"
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
            01 · Orders
          </p>
          <p className="mt-3 text-lg font-semibold">我的订单</p>
          <p className="mt-2 text-sm text-slate">
            查看历史订单、支付与履约状态。
          </p>
          <span className="mt-5 inline-block text-sm font-medium group-hover:text-accent">
            查看订单 →
          </span>
        </Link>

        <Link
          href="/account/addresses"
          className="group border border-line p-6 transition-colors hover:border-ink"
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
            02 · Addresses
          </p>
          <p className="mt-3 text-lg font-semibold">地址簿</p>
          <p className="mt-2 text-sm text-slate">
            维护收货地址，结算时可直接选用。
          </p>
          <span className="mt-5 inline-block text-sm font-medium group-hover:text-accent">
            管理地址 →
          </span>
        </Link>
      </div>

      <form action={logout} className="mt-10 border-t border-line pt-6">
        <button
          type="submit"
          className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
        >
          退出登录
        </button>
      </form>
    </div>
  )
}
