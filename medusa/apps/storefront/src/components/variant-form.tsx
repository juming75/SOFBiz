"use client"

import { useState } from "react"
import type { HttpTypes } from "@medusajs/types"
import { addToCart } from "@/lib/actions"
import { formatPrice } from "@/lib/format"
import { getVariantPrice } from "@/lib/pricing"

export function VariantForm({
  variants,
  returnTo,
}: {
  variants: HttpTypes.StoreProductVariant[]
  returnTo: string
}) {
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "")
  const selected = variants.find((variant) => variant.id === variantId) ?? variants[0]
  const price = selected ? getVariantPrice(selected) : { amount: null, currencyCode: "" }

  if (!variants.length) {
    return (
      <p className="border border-line bg-mist px-4 py-3 text-sm text-slate">
        该商品暂无可售规格，请联系业务人员。
      </p>
    )
  }

  return (
    <form action={addToCart} className="space-y-6">
      <input type="hidden" name="variant_id" value={selected?.id ?? ""} />
      <input type="hidden" name="return_to" value={returnTo} />

      <div>
        <div className="mb-3 flex items-end justify-between">
          <span className="label mb-0">选择规格</span>
          <span className="text-lg font-semibold">
            {formatPrice(price.amount, price.currencyCode)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {variants.map((variant) => {
            const active = variant.id === selected?.id
            return (
              <button
                key={variant.id}
                type="button"
                onClick={() => setVariantId(variant.id)}
                className={`border px-4 py-2 text-sm transition-colors ${
                  active
                    ? "border-ink bg-ink text-white"
                    : "border-line text-ink hover:border-ink"
                }`}
              >
                {variant.title}
              </button>
            )
          })}
        </div>
        {selected?.sku ? (
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.16em] text-slate">
            SKU · {selected.sku}
          </p>
        ) : null}
      </div>

      <div className="flex items-end gap-3">
        <div className="w-28">
          <label className="label" htmlFor="quantity">数量</label>
          <input
            id="quantity"
            name="quantity"
            type="number"
            min={1}
            step={1}
            defaultValue={1}
            className="field font-mono"
          />
        </div>
        <button type="submit" className="btn-primary h-[46px] flex-1">
          加入购物车
        </button>
      </div>
    </form>
  )
}
