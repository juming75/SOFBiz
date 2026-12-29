import Link from "next/link"
import type { HttpTypes } from "@medusajs/types"
import { ProductImage } from "@/components/product-image"
import { addToCart } from "@/lib/actions"
import { getProductFromPrice } from "@/lib/pricing"
import { getStockState, type StockTone } from "@/lib/shop"
import { productErpCode } from "@/lib/growth/catalog"

const STOCK_DOT_CLASS: Record<StockTone, string> = {
  ok: "bg-emerald-500",
  low: "bg-amber-500",
  make: "bg-accent",
  unknown: "bg-slate/40",
}

const STOCK_BADGE_CLASS: Record<StockTone, string> = {
  ok: "bg-emerald-50 text-emerald-700",
  low: "bg-amber-50 text-amber-700",
  make: "bg-accent/10 text-accent-dark",
  unknown: "bg-mist text-slate",
}

function CartGlyph() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2 3h2.2l2.1 12.2a1.6 1.6 0 0 0 1.6 1.3h9.3a1.6 1.6 0 0 0 1.6-1.3L21 7H5" />
    </svg>
  )
}

/**
 * 淘宝式高密度商品卡：方形大图 + 自营角标 + 库存状态 + 两行标题 +
 * ERP 编码/规格 + 真实服务标签 + 橙色价格层级 + 快捷加购。
 * 整卡信息全部来自 Store API 与 OFBiz 同步元数据，不展示无来源的销量/促销。
 */
export function ProductCard({ product }: { product: HttpTypes.StoreProduct }) {
  const image = product.thumbnail ?? product.images?.[0]?.url
  const price = getProductFromPrice(product)
  const stock = getStockState(product)
  const code = productErpCode(product)
  const variantId = product.variants?.[0]?.id
  const productHref = `/products/${product.handle}`
  const quoteHref = `/quote?source=product&product=${encodeURIComponent(product.id)}&summary=${encodeURIComponent(product.title)}`

  return (
    <article className="group flex min-w-0 flex-col">
      <div className="relative">
        <Link
          href={productHref}
          className="block overflow-hidden rounded-[10px] border border-line/70 bg-mist"
          aria-label={product.title}
        >
          <div className="aspect-square">
            <ProductImage
              src={image}
              alt={product.title}
              code={product.handle}
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
            />
          </div>
        </Link>

        <span className="pointer-events-none absolute left-2 top-2 rounded bg-ink/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-white">
          自营
        </span>

        {variantId ? (
          <form action={addToCart} className="absolute bottom-2 right-2">
            <input type="hidden" name="variant_id" value={variantId} />
            <input type="hidden" name="quantity" value="1" />
            <input type="hidden" name="return_to" value={productHref} />
            <button
              type="submit"
              title="加入购物车"
              aria-label={`将 ${product.title} 加入购物车`}
              className="grid h-9 w-9 place-items-center rounded-full bg-accent text-white shadow-md shadow-accent/25 transition-transform duration-150 hover:bg-accent-dark active:scale-90"
            >
              <CartGlyph />
            </button>
          </form>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col pt-2.5">
        <Link
          href={productHref}
          className="line-clamp-2 min-h-[2.55em] break-words text-xs font-medium leading-[1.32] text-ink transition-colors hover:text-accent sm:text-[13px] sm:leading-[1.28]"
        >
          {product.title}
        </Link>

        <p className="mt-1 truncate font-mono text-[10px] uppercase tracking-[0.08em] text-slate/80">
          {code || product.handle}
          {product.variants?.length ? ` · ${product.variants.length} 规格` : ""}
        </p>

        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none ${STOCK_BADGE_CLASS[stock.tone]}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${STOCK_DOT_CLASS[stock.tone]}`} />
            {stock.label}
          </span>
          <Link
            href={quoteHref}
            className="rounded border border-line px-1.5 py-0.5 text-[10px] leading-none text-slate transition-colors hover:border-accent hover:text-accent"
          >
            批量报价
          </Link>
        </div>

        <div className="mt-auto flex items-baseline gap-1 pt-2">
          {price.amount !== null ? (
            <>
              <span className="text-[13px] font-bold leading-none text-accent">¥</span>
              <span className="text-[21px] font-black leading-none tracking-tight text-accent">
                {price.amount.toFixed(2)}
              </span>
              <span className="ml-0.5 text-[10px] text-slate">起订价</span>
            </>
          ) : (
            <span className="text-sm font-semibold text-slate">待询价</span>
          )}
        </div>
      </div>
    </article>
  )
}
