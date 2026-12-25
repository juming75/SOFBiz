import Link from "next/link"

export default function NotFound() {
  return (
    <div className="shell py-24">
      <p className="eyebrow">404 / Not Found</p>
      <h1 className="mt-3 text-3xl font-black tracking-tight">没有找到这个页面</h1>
      <p className="mt-3 text-sm text-slate">
        商品可能已下架，或订单号不正确。
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/products" className="btn-primary">浏览商品</Link>
        <Link href="/orders" className="btn-outline">查询订单</Link>
      </div>
    </div>
  )
}
