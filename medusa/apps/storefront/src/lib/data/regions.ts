import { cache } from "react"
import type { HttpTypes } from "@medusajs/types"
import { DEFAULT_REGION_ID } from "../config"
import { sdk } from "../medusa"

export const getDefaultRegion = cache(
  async (): Promise<HttpTypes.StoreRegion> => {
    const { regions } = await sdk.store.region.list({ limit: 50 })
    const region = DEFAULT_REGION_ID
      ? regions?.find((item) => item.id === DEFAULT_REGION_ID)
      : regions?.find((item) => item.name === "China") ?? regions?.[0]
    if (!region) {
      throw new Error("交易后端未配置任何 Region，请先在 Medusa 中创建销售区域")
    }
    return region
  }
)

/** 所有销售区域覆盖的国家，用于地址簿的国家选择。 */
export const listCountries = cache(
  async (): Promise<HttpTypes.StoreRegionCountry[]> => {
    const { regions } = await sdk.store.region.list({ limit: 50 })
    const byCode = new Map<string, HttpTypes.StoreRegionCountry>()
    for (const region of regions ?? []) {
      for (const country of region.countries ?? []) {
        if (country.iso_2 && !byCode.has(country.iso_2)) {
          byCode.set(country.iso_2, country)
        }
      }
    }
    return [...byCode.values()].sort((left, right) =>
      (left.display_name ?? left.name ?? left.iso_2 ?? "").localeCompare(
        right.display_name ?? right.name ?? right.iso_2 ?? ""
      )
    )
  }
)
