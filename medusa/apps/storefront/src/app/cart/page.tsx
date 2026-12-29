import Link from "next/link"
import type { HttpTypes } from "@medusajs/types"
import { countCartItems, getCart, getCartLiveSource } from "@/lib/data/cart"
import { getStockState } from "@/lib/shop"
import { groupLineItemsByStore } from "@/lib/store-groups"
import {
  TaobaoCart,
  type TaobaoCartGroup,
  type TaobaoCartRow,
} from "@/components/cart/taobao-cart"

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
      <div className="shell flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
        <div className="flex h-24 w-24 items-center justify-center rounded-full bg-mist text-slate/40">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-12 w-12" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 0 0-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 0 0-16.536-1.84M7.5 14.25 5.106 5.272M6 20.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm12.75 0a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" />
          </svg>
        </div>
        <p className="mt-6 text-2xl font-black tracking-tight text-ink">购物车还是空的</p>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-slate">
          从商品目录选择工业品规格加入购物车，或进入直播间挑选挂接商品；平台统一收款，按店铺拆单履约。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/products"
            className="flex h-12 items-center rounded-full bg-accent px-9 text-sm font-black tracking-[0.15em] text-white transition-colors hover:bg-accent-dark"
          >
            去逛逛商品
          </Link>
          <Link
            href="/live"
            className="flex h-12 items-center rounded-full border border-line bg-white px-9 text-sm font-black tracking-[0.15em] text-ink transition-colors hover:border-accent hover:text-accent"
          >
            进入直播广场
          </Link>
        </div>
      </div>
    )
  }

  const currencyCode = cart.currency_code ?? ""
  const liveSource = getCartLiveSource(cart)
  const storeGroups = groupLineItemsByStore(cart.items)

  // 组装客户端交互组件所需的纯数据视图模型（库存/ERP 编码等真实字段在此收敛）
  const groups: TaobaoCartGroup[] = storeGroups.map((group) => ({
    code: group.code,
    name: group.name,
    rows: group.items.map((item): TaobaoCartRow => {
      const product = item.product as HttpTypes.StoreProduct | undefined
      const stock = product ? getStockState(product) : null
      const erpCode =
        (item.product?.metadata?.ofbiz_product_id as string | undefined) ||
        item.variant?.sku ||
        ""
      return {
        id: item.id,
        title: item.product_title ?? item.title ?? "商品",
        variantTitle: item.variant_title ?? item.variant?.title ?? "默认规格",
        thumbnail: item.thumbnail ?? null,
        unitPrice: typeof item.unit_price === "number" ? item.unit_price : null,
        lineTotal: typeof item.total === "number" ? item.total : null,
        quantity: item.quantity ?? 1,
        sku: erpCode,
        stockLabel: stock?.label ?? null,
        stockTone: stock?.tone ?? "unknown",
      }
    }),
  }))

  return (
    <div className="shell py-8 lg:py-10">
      {error ? (
        <p className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">
          {error}
        </p>
      ) : null}

      {liveSource ? (
        <p className="mb-5 rounded-xl border border-accent/30 bg-accent/5 px-4 py-3 text-sm leading-relaxed text-accent-dark">
          本单来自直播间场次 <span className="font-mono font-bold">{liveSource.liveSessionId}</span>
          （{liveSource.anchorType === "ROBOT" ? "AI 虚拟主播" : liveSource.anchorType}）
          ，下单后将自动计入直播成交归因。
        </p>
      ) : null}

      <TaobaoCart
        groups={groups}
        currencyCode={currencyCode}
        totalQuantity={countCartItems(cart)}
        totals={{
          subtotal: cart.item_subtotal ?? null,
          shipping: cart.shipping_total ?? null,
          tax: cart.tax_total ?? null,
          total: cart.total ?? null,
        }}
      />
    </div>
  )
}
