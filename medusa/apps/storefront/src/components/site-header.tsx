import Link from "next/link"
import { logout } from "@/lib/actions/auth"
import { getCustomer } from "@/lib/auth"
import { countCartItems, getCart } from "@/lib/data/cart"

const NAV = [
  { href: "/shop", label: "店铺" },
  { href: "/live", label: "直播" },
  { href: "/products", label: "全部商品" },
  { href: "/guides", label: "采购指南" },
  { href: "/assistant", label: "AI 导购" },
  { href: "/#industries", label: "行业方案" },
  { href: "/account/orders", label: "我的订单" },
]

export async function SiteHeader() {
  const [cart, customer] = await Promise.all([getCart(), getCustomer()])
  const count = countCartItems(cart)

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-ink/95 text-white backdrop-blur">
      <div className="shell flex h-16 items-center gap-6">
        <Link href="/" className="flex shrink-0 items-baseline gap-2">
          <span className="text-lg font-black tracking-tight">SOFBiz</span>
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.18em] text-white/50 sm:inline">
            工业品供应链
          </span>
        </Link>

        <nav className="hidden items-center gap-6 text-[13px] text-white/70 lg:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="hover:text-white">
              {item.label}
            </Link>
          ))}
        </nav>

        <form
          action="/products"
          className="ml-auto hidden h-9 w-64 items-center border border-white/15 bg-white/5 px-3 md:flex"
        >
          <input
            name="q"
            placeholder="搜索商品 / 规格"
            className="h-full w-full bg-transparent text-sm text-white placeholder:text-white/40 focus:outline-none"
          />
          <button
            type="submit"
            className="pl-2 text-white/50 hover:text-accent"
            aria-label="搜索"
          >
            →
          </button>
        </form>

        <div className="ml-auto flex shrink-0 items-center gap-4 text-[13px] sm:gap-5 md:ml-0">
          <Link href="/shop" className="text-white/70 hover:text-white lg:hidden">
            店铺
          </Link>
          {customer ? (
            <>
              <Link
                href="/account/addresses"
                className="hidden text-white/70 hover:text-white sm:block"
              >
                地址簿
              </Link>
              <Link
                href="/account"
                className="hidden max-w-[10rem] truncate text-white/70 hover:text-white sm:block"
              >
                {customer.first_name || customer.email}
              </Link>
              <form action={logout}>
                <button type="submit" className="text-white/50 hover:text-white">
                  退出
                </button>
              </form>
            </>
          ) : (
            <>
              <Link href="/login" className="hidden text-white/70 hover:text-white sm:block">
                登录
              </Link>
              <Link
                href="/register"
                className="hidden border border-white/20 px-3 py-1.5 text-white/80 hover:border-accent sm:block"
              >
                注册
              </Link>
            </>
          )}
          <Link
            href="/cart"
            className="flex items-center gap-2 border border-white/20 px-3 py-1.5 transition-colors hover:border-accent"
          >
            购物车
            <span className="font-mono text-accent">{count}</span>
          </Link>
        </div>
      </div>
    </header>
  )
}
