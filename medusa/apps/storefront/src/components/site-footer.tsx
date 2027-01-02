import Link from "next/link"
import { SITE_NAME } from "@/lib/config"

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-white/10 bg-ink text-white">
      <div className="shell grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <p className="text-xl font-black tracking-tight">SOFBiz</p>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-white/55">
            {SITE_NAME}。交易在 Medusa，主数据、库存与生产在 OFBiz，边界清晰、单据可追溯。
          </p>
        </div>
        <div className="text-sm">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/40">
            商城
          </p>
          <ul className="mt-4 space-y-2.5 text-white/70">
            <li><Link className="hover:text-accent" href="/products">全部商品</Link></li>
            <li><Link className="hover:text-accent" href="/cart">购物车</Link></li>
            <li><Link className="hover:text-accent" href="/orders">订单查询</Link></li>
            <li><Link className="hover:text-accent" href="/sell">商家入驻</Link></li>
          </ul>
        </div>
        <div className="text-sm">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/40">
            系统
          </p>
          <ul className="mt-4 space-y-2.5 text-white/70">
            <li>Medusa · 交易与订单</li>
            <li>OFBiz · ERP 与库存</li>
            <li>PostgreSQL · 数据底座</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="shell flex flex-col gap-2 py-5 text-[11px] text-white/35 sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} SOFBiz</span>
          <span className="font-mono uppercase tracking-[0.16em]">
            Made for carton · cable · IoV devices · steel · textile · drones · UGV · telecom electronics
          </span>
        </div>
      </div>
    </footer>
  )
}
