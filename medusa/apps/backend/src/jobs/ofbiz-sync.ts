import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { OFBIZ_ADAPTER_MODULE } from "../modules/ofbiz-adapter"
import { ERP_COST_MODULE } from "../modules/erp-cost"
import { isSellableFacility } from "../lib/inventory-allocation"
import { listErpVariantTargets } from "../lib/erp-catalog-variants"
import { mapOfbizCostSnapshot, type OfbizCostSnapshotLike } from "../lib/erp-cost-sync"
import type {
  ErpInventoryAvailability,
  ErpPriceQuote,
  ErpProduct,
} from "../modules/ofbiz-adapter/types"

interface ErpProductCostLike {
  productId?: string
  basePrice?: number | string | null
  landedCost?: number | string | null
  currencyUomId?: string | null
}

interface AdapterLike {
  getProduct(productId: string): Promise<ErpProduct>
  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]>
  getPrice(productId: string, params?: { partyId?: string; quantity?: number }): Promise<ErpPriceQuote>
  listCostSnapshots?: (productId: string) => Promise<OfbizCostSnapshotLike[]>
  getProductCost?: (productId: string) => Promise<ErpProductCostLike | null>
}

interface ErpCostModuleLike {
  upsertFromOfbiz(input: unknown): Promise<unknown>
}

const ERP_PRICE_LIST_TITLE = "OFBiz ERP"
const ERP_CURRENCY = "CNY"

/**
 * 定时同步任务（M4/D3/价格全变体缺口修复）：
 * 以 OFBiz 为权威，刷新已挂接 ofbiz_product_id 的目录商品：
 * - 主数据版本/更新时间写入 product.metadata（版本变化即视为有更新）
 * - 各仓库可承诺量汇总写入 metadata.ofbiz_atp（Medusa 库存网络未建 OFBiz 垛位映射，v1 先做快照）
 * - 所有已映射变体的基础价/阶梯价同步到 "OFBiz ERP" 价目表
 * - 敏感采购/落地成本只写入 admin-only erp_cost_snapshot 模块，不写公开 metadata
 * 单个商品/变体失败不影响其余商品，仅记录日志。
 */
export default async function ofbizCatalogSync(container: MedusaContainer) {
  if (!process.env.OFBIZ_REST_URL) {
    return
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const adapter = container.resolve(OFBIZ_ADAPTER_MODULE) as AdapterLike
  const erpCost = container.resolve(ERP_COST_MODULE) as ErpCostModuleLike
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

      const targets = listErpVariantTargets(product)
      if (targets.length === 0) {
        // 旧数据兼容：variants 关系缺失时仍同步商品级 OFBiz 价格，但不虚构 Medusa variantId。
        const quote = await adapter.getPrice(ofbizId)
        logger.warn(`[ofbiz-sync] no mapped variant for product=${product.id}, price quote fetched but not written: ${quote.unitPrice ?? "n/a"}`)
      }

      let variantFailures = 0
      for (const target of targets) {
        try {
          const quote = await adapter.getPrice(target.ofbizProductId)
          if (quote?.unitPrice != null) {
            await syncVariantPrice(pricingModule, priceList.id, target.variantId, quote, logger)
          }
          await syncCostSnapshots(adapter, erpCost, {
            medusaProductId: product.id,
            medusaVariantId: target.variantId,
            ofbizProductId: target.ofbizProductId,
          })
        } catch (variantError) {
          variantFailures += 1
          logger.warn(
            `[ofbiz-sync] variant sync failed: product=${product.id}, variant=${target.variantId}, ` +
              `ofbiz=${target.ofbizProductId}, error=${variantError instanceof Error ? variantError.message : String(variantError)}`
          )
        }
      }

      await productModule.updateProducts(product.id, {
        metadata: {
          ...metadata,
          ofbiz_version: erpProduct.version,
          ofbiz_updated_at: erpProduct.updatedAt,
          ofbiz_atp: atp,
          ofbiz_atp_by_facility: atpByFacility,
          ofbiz_variant_targets: targets.length,
          ofbiz_synced_at: new Date().toISOString(),
        },
      })
      if (variantFailures > 0) {
        failed += 1
      } else {
        updated += 1
      }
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

async function syncCostSnapshots(
  adapter: AdapterLike,
  erpCost: ErpCostModuleLike,
  target: { medusaProductId: string; medusaVariantId: string; ofbizProductId: string }
) {
  if (!adapter.listCostSnapshots) return
  const snapshots = await adapter.listCostSnapshots(target.ofbizProductId).catch(() => [])
  const productCost = adapter.getProductCost
    ? await adapter.getProductCost(target.ofbizProductId).catch(() => null)
    : null

  for (const snapshot of snapshots) {
    const input = mapOfbizCostSnapshot(snapshot, {
      medusaProductId: target.medusaProductId,
      variantId: target.medusaVariantId,
    })
    if (!input) continue
    if (productCost?.landedCost != null && productCost.landedCost !== "") {
      input.landed_cost = Number(productCost.landedCost)
    }
    if (productCost?.currencyUomId) {
      input.currency_code = productCost.currencyUomId
    }
    await erpCost.upsertFromOfbiz(input)
  }

  // 即使 OFBiz 尚未产生收货快照，手工维护的 CarpaiProductCost 也同步为一条当前成本投影。
  if (snapshots.length === 0 && productCost && (productCost.basePrice != null || productCost.landedCost != null)) {
    await erpCost.upsertFromOfbiz({
      ofbiz_snapshot_id: null,
      product_id: target.medusaProductId,
      variant_id: target.medusaVariantId,
      ofbiz_product_id: target.ofbizProductId,
      facility_id: null,
      cost_domain: "LANDED",
      source_type: "PRODUCT_COST",
      source_id: target.ofbizProductId,
      currency_code: productCost.currencyUomId || ERP_CURRENCY,
      unit_cost: productCost.basePrice == null ? null : Number(productCost.basePrice),
      weighted_avg_unit_cost: productCost.basePrice == null ? null : Number(productCost.basePrice),
      landed_cost: productCost.landedCost == null ? null : Number(productCost.landedCost),
      quantity: null,
      cumulative_quantity: null,
      cumulative_cost: null,
      detail: null,
      synced_at: new Date().toISOString(),
    })
  }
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
