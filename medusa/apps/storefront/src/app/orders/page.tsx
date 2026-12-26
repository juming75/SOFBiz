import Link from "next/link"
import { redirect } from "next/navigation"

export const metadata = {
  title: "订单查询",
  robots: { index: false, follow: false },
}

type SearchParams = Promise<{ id?: string }>

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { id } = await searchParams
  if (id?.trim()) {
    redirect(`/order/${encodeURIComponent(id.trim())}`)
  }

  return (
    <div className="shell py-20">
      <div className="max-w-xl">
        <p className="eyebrow">订单查询 / Order Lookup</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">用订单号查看进度</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          订单号以 <span className="font-mono">order_</span> 开头，下单成功页与确认邮件中均可找到。
        </p>

        <form method="GET" action="/orders" className="mt-8 flex gap-3">
          <input
            name="id"
            required
            placeholder="order_01..."
            className="field font-mono"
            aria-label="订单号"
          />
          <button type="submit" className="btn-dark shrink-0">
            查询
          </button>
        </form>

        <div className="mt-10 border border-line bg-mist p-5 text-sm leading-relaxed text-slate">
          订单创建后会同步到 OFBiz 销售订单；生产、发运与签收状态通过事件回传，
          在订单详情页展示。
        </div>

        <Link
          href="/products"
          className="mt-8 inline-block font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
        >
          ← 返回商品目录
        </Link>
      </div>
    </div>
  )
}
