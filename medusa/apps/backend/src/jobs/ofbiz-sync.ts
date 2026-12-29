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
 * - 所有已映射变体的 CNY 基础价写入变体 price set，并把阶梯/列表价同步到启用中的 "OFBiz ERP" 价目表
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
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const products = await productModule.listProducts(
    {},
    { relations: ["variants"], take: 500 }
  )
  const linked = products.filter((product) => {
    const metadata = (product.metadata ?? {}) as Record<string, unknown>
    // 商品级挂接或任一变体完成 OFBiz 映射都视为已挂接，避免漏掉仅在变体上映射的商品。
    return Boolean(metadata.ofbiz_product_id) || listErpVariantTargets(product).length > 0
  })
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
        // Medusa 新建价目表默认 draft，draft 价格不会进入 Store API 的 calculated_price。
        status: "active",
      },
    ])
  } else if (priceList.status !== "active") {
    // 修复历史版本创建出的 draft 价目表：否则同步进去的价目表价格在前台一律不生效。
    ;[priceList] = await pricingModule.updatePriceLists([
      { id: priceList.id, status: "active" },
    ])
  }

  // Medusa v2 中 variant 与 price set 通过 product_variant_price_set 链接表关联，
  // PriceSet 模型本身没有 variant_id 属性，不能直接按 variant_id 过滤；用 graph 一次建映射。
  const { data: variantPriceRows } = await query.graph({
    entity: "product_variant",
    fields: ["id", "price_set.id"],
  })
  const priceSetIdByVariant = new Map<string, string>()
  for (const row of variantPriceRows as Array<{
    id: string
    price_set?: { id?: string } | null
  }>) {
    if (row.price_set?.id) {
      priceSetIdByVariant.set(row.id, row.price_set.id)
    }
  }

  let updated = 0
  let failed = 0
  for (const product of linked) {
    const metadata = (product.metadata ?? {}) as Record<string, unknown>
    const targets = listErpVariantTargets(product)
    // 商品级挂接优先；仅变体级挂接时取第一个映射的 OFBiz 商品作为主数据来源。
    const ofbizId =
      typeof metadata.ofbiz_product_id === "string"
        ? (metadata.ofbiz_product_id as string)
        : (targets[0]?.ofbizProductId ?? "")
    if (!ofbizId) {
      logger.warn(
        `[ofbiz-sync] product=${product.id} counted as linked but no OFBiz product id resolved, skipping`
      )
      continue
    }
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

      if (targets.length === 0) {
        // 旧数据兼容：variants 关系缺失时仍同步商品级 OFBiz 价格，但不虚构 Medusa variantId。
        const quote = await adapter.getPrice(ofbizId)
        logger.warn(`[ofbiz-sync] no mapped variant for product=${product.id}, price quote fetched but not written: ${quote.unitPrice ?? "n/a"}`)
      }

      let variantFailures = 0
      for (const target of targets) {
        try {
          const quote = await adapter.getPrice(target.ofbizProductId)
          const priceSetId = priceSetIdByVariant.get(target.variantId)
          if (!priceSetId) {
            logger.warn(
              `[ofbiz-sync] no price set linked to variant ${target.variantId}, price skipped`
            )
          } else if (quote?.unitPrice != null) {
            await syncVariantPrice(pricingModule, priceList.id, priceSetId, quote, logger)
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
 * 把 ERP 报价落到两个位置：
 * 1. 变体 price set 的 CNY 基础价（price_list_id 为空）——Store API 按 China region(cny)
 *    计算 calculated_price 时必须命中基础价，否则前台只能显示“待询价”；
 * 2. "OFBiz ERP" 价目表价格（整组替换，命中阶梯时带 min/max quantity），用于渠道价目表。
 *
 * 金额口径：Medusa v2 的 price.amount 是十进制大数字主单位（与 Store 返回的
 * calculated_amount 同口径，如 4.8 表示 CNY 4.80），OFBiz unitPrice 同为元，直接落库，
 * 不做 *100 的分单位转换。
 *
 * 定价模块写接口为 addPrices / addPriceListPrices / removePrices（不存在
 * createPrices/updatePrices/deletePrices），旧价先 remove 再 add，保证幂等不重复。
 */
async function syncVariantPrice(
  pricingModule: any,
  priceListId: string,
  priceSetId: string,
  quote: ErpPriceQuote,
  logger: any
) {
  const currency = (quote.currencyUomId || ERP_CURRENCY).toLowerCase()
  const amount = Number(quote.unitPrice)
  if (!Number.isFinite(amount) || amount < 0) {
    logger.warn(
      `[ofbiz-sync] invalid ERP price for price set ${priceSetId}: ${String(quote.unitPrice)}, skipped`
    )
    return
  }

  const quantity: { min_quantity?: number; max_quantity?: number } = {}
  if (quote.tier?.minQuantity != null) {
    quantity.min_quantity = Math.floor(Number(quote.tier.minQuantity))
  }
  if (quote.tier?.maxQuantity != null) {
    quantity.max_quantity = Math.floor(Number(quote.tier.maxQuantity))
  }

  const existing = await pricingModule.listPrices(
    { price_set_id: [priceSetId], currency_code: currency },
    {}
  )
  const listPriceIds = existing
    .filter((price: any) => price.price_list_id === priceListId)
    .map((price: any) => price.id)
  const basePriceIds = existing
    .filter((price: any) => !price.price_list_id)
    .map((price: any) => price.id)

  // 基础价与 ERP 价目表价均整组替换，避免旧价/重复价残留。
  const obsoleteIds = [...listPriceIds, ...basePriceIds]
  if (obsoleteIds.length > 0) {
    await pricingModule.removePrices(obsoleteIds)
  }

  await pricingModule.addPrices({
    priceSetId,
    prices: [{ currency_code: currency, amount, ...quantity }],
  })
  await pricingModule.addPriceListPrices([
    {
      price_list_id: priceListId,
      prices: [{ price_set_id: priceSetId, currency_code: currency, amount, ...quantity }],
    },
  ])
}

export const config = {
  name: "ofbiz-catalog-sync",
  // 每 30 分钟从 OFBiz 拉取一次商品/库存/价格
  schedule: "*/30 * * * *",
}
