import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { isSellableFacility } from "../lib/inventory-allocation"
import type {
  ErpInventoryAvailability,
  ErpPriceQuote,
  ErpProduct,
} from "../modules/ofbiz-adapter/types"

interface AdapterLike {
  getProduct(productId: string): Promise<ErpProduct>
  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]>
  getPrice(productId: string, params?: { partyId?: string; quantity?: number }): Promise<ErpPriceQuote>
}

const ERP_PRICE_LIST_TITLE = "OFBiz ERP"
const ERP_CURRENCY = "CNY"

/**
 * 定时同步任务（M4 缺口修复）：
 * 以 OFBiz 为权威，刷新已挂接 ofbiz_product_id 的目录商品：
 * - 主数据版本/更新时间写入 product.metadata（版本变化即视为有更新）
 * - 各仓库可承诺量汇总写入 metadata.ofbiz_atp（Medusa 库存网络未建 OFBiz 垛位映射，v1 先做快照）
 * - 基础价/阶梯价同步到 "OFBiz ERP" 价目表（分单位金额，含 min/max quantity 阶梯）
 * 单个商品失败不影响其余商品，仅记录日志。
 */
export default async function ofbizCatalogSync(container: MedusaContainer) {
  if (!process.env.OFBIZ_REST_URL) {
    return
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const productModule = container.resolve(Modules.PRODUCT)
  const pricingModule = container.resolve(Modules.PRICING)

  const products = await productModule.listProducts(
    {},
    { relations: ["variants"], take: 500 }
  )
  const linked = products.filter(
    (product) => (product.metadata as Record<string, unknown> | null)?.ofbiz_product_id
  )
  if (linked.length === 0) {
    logger.info("[ofbiz-sync] no products linked to OFBiz, skipping")
    return
  }

  const priceLists = await pricingModule.listPriceLists({}, { take: 100 })
  let priceList = priceLists.find((list) => list.title === ERP_PRICE_LIST_TITLE)
  if (!priceList) {
    ;[priceList] = await pricingModule.createPriceLists([
      {
        title: ERP_PRICE_LIST_TITLE,
        description: "Auto-synced from OFBiz by the ofbiz-catalog-sync job",
      },
    ])
  }

  let updated = 0
  let failed = 0
  for (const product of linked) {
    const metadata = (product.metadata ?? {}) as Record<string, unknown>
    const ofbizId = metadata.ofbiz_product_id as string
    try {
      const erpProduct = await adapter.getProduct(ofbizId)
      const inventory = await adapter.getInventory(ofbizId)
      // 可售 ATP 仅统计成品仓与商品仓镜像仓；原料/半成品/售后仓不可直接销售，同时保留分仓明细。
      const atpByFacility: Record<string, number> = {}
      for (const row of inventory) {
        if (row.facilityId) {
          atpByFacility[row.facilityId] = Number(row.availableToPromise ?? 0)
        }
      }
      const atp = inventory
        .filter((row) => Boolean(row.facilityId) && isSellableFacility(row.facilityId as string))
        .reduce((sum, row) => sum + Number(row.availableToPromise ?? 0), 0)
      const quote = await adapter.getPrice(ofbizId)

      const variant = product.variants?.[0]
      if (variant && quote?.unitPrice != null) {
        await syncVariantPrice(pricingModule, priceList.id, variant.id, quote, logger)
      }

      await productModule.updateProducts(product.id, {
        metadata: {
          ...metadata,
          ofbiz_version: erpProduct.version,
          ofbiz_updated_at: erpProduct.updatedAt,
          ofbiz_atp: atp,
          ofbiz_atp_by_facility: atpByFacility,
          ofbiz_synced_at: new Date().toISOString(),
        },
      })
      updated += 1
    } catch (error) {
      failed += 1
      logger.warn(
        `[ofbiz-sync] product sync failed: product=${product.id}, ofbiz=${ofbizId}, ` +
          `error=${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  logger.info(
    `[ofbiz-sync] done: ${updated} synced, ${failed} failed of ${linked.length} linked`
  )
}

/**
 * 用 ERP 报价替换该变体在 ERP 价目表中的现有价格。
 * 金额转换为分（整数最小货币单位）；命中阶梯时带上 min/max quantity。
 */
async function syncVariantPrice(
  pricingModule: any,
  priceListId: string,
  variantId: string,
  quote: ErpPriceQuote,
  logger: any
) {
  const [priceSet] = await pricingModule.listPriceSets({ variant_id: variantId }, {})
  if (!priceSet) {
    logger.warn(`[ofbiz-sync] no price set for variant ${variantId}, price skipped`)
    return
  }
  const currency = quote.currencyUomId || ERP_CURRENCY
  const existing = await pricingModule.listPrices(
    { price_set_id: [priceSet.id], price_list_id: [priceListId], currency_code: currency },
    {}
  )
  if (existing.length > 0) {
    await pricingModule.deletePrices(existing.map((price: any) => price.id))
  }
  const amount = Math.round(Number(quote.unitPrice) * 100)
  const price: Record<string, unknown> = {
    price_set_id: priceSet.id,
    price_list: priceListId,
    currency_code: currency,
    amount,
  }
  if (quote.tier?.minQuantity != null) {
    price.min_quantity = Math.floor(Number(quote.tier.minQuantity))
  }
  if (quote.tier?.maxQuantity != null) {
    price.max_quantity = Math.floor(Number(quote.tier.maxQuantity))
  }
  await pricingModule.createPrices([price])
}

export const config = {
  name: "ofbiz-catalog-sync",
  // 每 30 分钟从 OFBiz 拉取一次商品/库存/价格
  schedule: "*/30 * * * *",
}
