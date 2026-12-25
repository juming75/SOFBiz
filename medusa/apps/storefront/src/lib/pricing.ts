import type { HttpTypes } from "@medusajs/types"

type CalculatedPrice = {
  calculated_amount: number | null
  currency_code: string | null
}

type PricedVariant = HttpTypes.StoreProductVariant & {
  calculated_price?: CalculatedPrice | null
}

export type VariantPrice = {
  amount: number | null
  currencyCode: string
}

export function getVariantPrice(
  variant: HttpTypes.StoreProductVariant
): VariantPrice {
  const priced = variant as PricedVariant
  return {
    amount: priced.calculated_price?.calculated_amount ?? null,
    currencyCode: priced.calculated_price?.currency_code ?? "",
  }
}

export function getProductFromPrice(product: HttpTypes.StoreProduct) {
  const priced = (product.variants ?? []).map(getVariantPrice)
  const amounts = priced
    .map((entry) => entry.amount)
    .filter((amount): amount is number => typeof amount === "number")
  return {
    amount: amounts.length ? Math.min(...amounts) : null,
    currencyCode: priced[0]?.currencyCode ?? "",
  }
}

export function getShippingAmount(option: {
  amount?: number | null
  calculated_price?: { calculated_amount: number | null } | null
}) {
  return option.amount ?? option.calculated_price?.calculated_amount ?? null
}
