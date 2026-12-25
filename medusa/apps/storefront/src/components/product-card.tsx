import Link from "next/link"
import type { HttpTypes } from "@medusajs/types"
import { formatPrice } from "@/lib/format"
import { getProductFromPrice } from "@/lib/pricing"

export function ProductCard({ product }: { product: HttpTypes.StoreProduct }) {
  const image = product.thumbnail ?? product.images?.[0]?.url
  const price = getProductFromPrice(product)

  return (
    <Link href={`/products/${product.handle}`} className="group block">
      <div className="relative aspect-[4/5] overflow-hidden bg-mist">
        {image ? (
          <img
            src={image}
            alt={product.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full items-center justify-center font-mono text-[10px] uppercase tracking-[0.2em] text-slate/50">
            No image
          </div>
        )}
        <span className="absolute left-3 top-3 bg-white/90 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink">
          {product.variants?.length ?? 0} 规格
        </span>
      </div>
      <div className="flex items-start justify-between gap-4 border-b border-line py-4">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold">{product.title}</h3>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
            {product.handle}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate">
            起订价
          </p>
          <p className="mt-1 text-sm font-semibold">
            {formatPrice(price.amount, price.currencyCode)}
          </p>
        </div>
      </div>
    </Link>
  )
}
