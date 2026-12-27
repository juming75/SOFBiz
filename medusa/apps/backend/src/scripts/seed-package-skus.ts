/**
 * 仓储/价格 P1 残余项种子：为 ERP 演示箱包/线缆/传感器 SKU（CTN-001 / CBL-001 / SEN-001）
 * 补齐 Medusa 商品、变体、库存项与库存水平，使 `POST /admin/erp/inventory/allocate`
 * 能把 OFBiz 商品仓（CARPAI_FAC_CTN_GW / CARPAI_FAC_CBL_GW / CARPAI_FAC_SEN_GW）余额对齐到 Medusa。
 *
 * 运行：npx medusa exec ./src/scripts/seed-package-skus.ts
 * 幂等：按 handle / sku 跳过已存在记录，仅补建缺失的库存水平。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import {
  createInventoryLevelsWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows"

type PackageSkuSeed = {
  sku: string
  handle: string
  title: string
  description: string
  unitPrice: number
  stockedQuantity: number
  goodsFacilityId: string
}

export const PACKAGE_SKU_SEEDS: PackageSkuSeed[] = [
  {
    sku: "CTN-001",
    handle: "ctn-001",
    title: "SOFBiz 演示纸箱 CTN-001",
    description: "ERP 演示商品：三层瓦楞纸箱，对应 OFBiz 商品仓 CARPAI_FAC_CTN_GW。",
    unitPrice: 12.8,
    stockedQuantity: 150,
    goodsFacilityId: "CARPAI_FAC_CTN_GW",
  },
  {
    sku: "CBL-001",
    handle: "cbl-001",
    title: "SOFBiz 演示线缆 CBL-001",
    description: "ERP 演示商品：工业连接线缆，对应 OFBiz 商品仓 CARPAI_FAC_CBL_GW。",
    unitPrice: 28,
    stockedQuantity: 120,
    goodsFacilityId: "CARPAI_FAC_CBL_GW",
  },
  {
    sku: "SEN-001",
    handle: "sen-001",
    title: "SOFBiz 演示传感器 SEN-001",
    description: "ERP 演示商品：温湿度传感器，对应 OFBiz 商品仓 CARPAI_FAC_SEN_GW。",
    unitPrice: 96,
    stockedQuantity: 80,
    goodsFacilityId: "CARPAI_FAC_SEN_GW",
  },
]

export default async function seedPackageSkus({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const inventoryService = container.resolve(Modules.INVENTORY) as any

  const { data: salesChannels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
  })
  const { data: shippingProfiles } = await query.graph({
    entity: "shipping_profile",
    fields: ["id"],
  })
  const { data: stockLocations } = await query.graph({
    entity: "stock_location",
    fields: ["id", "name"],
  })
  const { data: stores } = await query.graph({
    entity: "store",
    fields: ["id", "supported_currencies.currency_code"],
  })

  const salesChannel = salesChannels[0]
  const shippingProfile = shippingProfiles[0]
  const stockLocation = stockLocations[0]
  if (!salesChannel || !shippingProfile || !stockLocation) {
    throw new Error("缺少 sales channel / shipping profile / stock location，请先执行 initial data seed")
  }

  const currencyCodes: string[] = (stores[0]?.supported_currencies ?? [])
    .map((entry: { currency_code?: string } | null) => entry?.currency_code)
    .filter((code: string | undefined): code is string => Boolean(code))
  const priceCurrencies = currencyCodes.length ? currencyCodes : ["cny"]

  for (const seed of PACKAGE_SKU_SEEDS) {
    const { data: existing } = await query.graph({
      entity: "product",
      fields: ["id", "handle", "variants.id", "variants.sku"],
      filters: { handle: seed.handle },
    })

    if (!existing.length) {
      await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              title: seed.title,
              handle: seed.handle,
              description: seed.description,
              status: ProductStatus.PUBLISHED,
              shipping_profile_id: shippingProfile.id,
              sales_channels: [{ id: salesChannel.id }],
              metadata: {
                ofbiz_product_id: seed.sku,
                ofbiz_goods_facility_id: seed.goodsFacilityId,
                package_sku_seed: true,
              },
              options: [{ title: "规格", values: ["标准"] }],
              variants: [
                {
                  title: "标准",
                  sku: seed.sku,
                  options: { 规格: "标准" },
                  metadata: {
                    ofbiz_product_id: seed.sku,
                    ofbiz_goods_facility_id: seed.goodsFacilityId,
                  },
                  prices: priceCurrencies.map((currency_code) => ({
                    amount: seed.unitPrice,
                    currency_code,
                  })),
                },
              ],
            } as never,
          ],
        },
      })
      logger.info(`[package-skus] created product ${seed.sku}`)
    } else {
      logger.info(`[package-skus] product ${seed.sku} exists, skip creation`)
    }

    const { data: productRows } = await query.graph({
      entity: "product",
      fields: ["id", "handle", "variants.id", "variants.sku"],
      filters: { handle: seed.handle },
    })
    const variant = (productRows[0]?.variants ?? []).find(
      (item) => (item as { sku?: string | null }).sku === seed.sku
    ) as { id: string } | undefined
    if (!variant?.id) {
      logger.warn(`[package-skus] variant ${seed.sku} not found after creation, skip inventory`)
      continue
    }

    let [inventoryItem] = await inventoryService.listInventoryItems({ sku: seed.sku })
    if (!inventoryItem) {
      const created = await inventoryService.createInventoryItems({ sku: seed.sku })
      inventoryItem = Array.isArray(created) ? created[0] : created
      logger.info(`[package-skus] created inventory item ${seed.sku}`)
    }
    if (!inventoryItem?.id) {
      logger.warn(`[package-skus] inventory item ${seed.sku} unavailable, skip level`)
      continue
    }

    const { data: existingLevels } = await query.graph({
      entity: "inventory_level",
      fields: ["id", "stocked_quantity"],
      filters: {
        inventory_item_id: inventoryItem.id,
        location_id: stockLocation.id,
      },
    })
    if (!existingLevels.length) {
      await createInventoryLevelsWorkflow(container).run({
        input: {
          inventory_levels: [
            {
              location_id: stockLocation.id,
              stocked_quantity: seed.stockedQuantity,
              inventory_item_id: inventoryItem.id,
            },
          ],
        },
      })
      logger.info(
        `[package-skus] created inventory level ${seed.sku} @ ${stockLocation.name} = ${seed.stockedQuantity}`
      )
    }

    // 确认 variant 与 inventory item 链接存在（缺失时补链接）
    const { data: variantLinks } = await query.graph({
      entity: "product_variant_inventory_item",
      fields: ["variant_id", "inventory_item_id"],
      filters: { variant_id: variant.id, inventory_item_id: inventoryItem.id },
    })
    if (!variantLinks.length) {
      try {
        await link.create({
          [Modules.PRODUCT]: { variant_id: variant.id },
          [Modules.INVENTORY]: {
            inventory_item_id: inventoryItem.id,
            required_quantity: 1,
          },
        })
        logger.info(`[package-skus] linked variant ${seed.sku} -> inventory item`)
      } catch (error) {
        logger.warn(
          `[package-skus] link variant ${seed.sku} failed: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  logger.info("[package-skus] done")
}
