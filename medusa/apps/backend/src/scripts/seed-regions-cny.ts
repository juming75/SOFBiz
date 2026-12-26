import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  createRegionsWorkflow,
  updateRegionsWorkflow,
} from "@medusajs/medusa/core-flows"

/**
 * 初始化区域与人民币价格：
 * - China：CNY，覆盖中国大陆
 * - Europe (EUR)：欧元区国家
 * - Global：USD，覆盖非欧元区国家
 * - 为所有商品变体补 CNY 价格（EUR 价 × 7.8）
 *
 * 幂等：区域按名称复用/更新，已存在的 CNY 价格跳过。
 * 运行：npx medusa exec ./src/scripts/seed-regions-cny.ts
 */

const PAYMENT_PROVIDER = "pp_system_default"
const CNY_RATE = 7.8

export const EUROZONE = ["at", "de", "es", "fi", "fr", "it"]

export const GLOBAL_COUNTRIES = [
  "ru",
  "pk",
  "la",
  "th",
  "mm",
  "vn",
  "sa",
  "ao",
  "tz",
  "zm",
  "rw",
  "ca",
  "au",
  "rs",
  "dk",
  "se",
  "no",
  "kz",
  "uz",
  "ve",
  "by",
  "iq",
  "tm",
  "eg",
  "br",
  "za",
  "id",
  "sg",
  "mn",
  "bd",
  "pe",
  "cl",
  "ae",
  "qa",
  "gb",
]

export default async function seedRegionsAndCny({
  container,
}: {
  container: MedusaContainer
}) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const regionService = container.resolve(Modules.REGION)
  const pricingService = container.resolve(Modules.PRICING)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const regions = await regionService.listRegions({})

  const europe = regions.find((region) => region.currency_code === "eur")
  if (europe) {
    await updateRegionsWorkflow(container).run({
      input: {
        selector: { id: europe.id },
        update: {
          name: "Europe (EUR)",
          countries: EUROZONE,
          payment_providers: [PAYMENT_PROVIDER],
        },
      },
    })
    logger.info("Europe (EUR) 区域已更新：欧元区国家 + 支付方式")
  }

  const existingAfterUpdate = await regionService.listRegions({})
  const china = existingAfterUpdate.find((region) => region.currency_code === "cny")
  const global = existingAfterUpdate.find((region) => region.name === "Global")

  if (china) {
    await updateRegionsWorkflow(container).run({
      input: {
        selector: { id: china.id },
        update: {
          name: "China",
          countries: ["cn"],
          payment_providers: [PAYMENT_PROVIDER],
        },
      },
    })
    logger.info("China 区域已更新：CNY + 中国大陆")
  } else {
    await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "China",
            currency_code: "cny",
            countries: ["cn"],
            payment_providers: [PAYMENT_PROVIDER],
          },
        ],
      },
    })
    logger.info("China 区域已创建：CNY + 中国大陆")
  }

  if (global) {
    await updateRegionsWorkflow(container).run({
      input: {
        selector: { id: global.id },
        update: {
          countries: GLOBAL_COUNTRIES,
          payment_providers: [PAYMENT_PROVIDER],
        },
      },
    })
    logger.info("Global 区域已更新：USD + 非欧元区国家")
  } else {
    await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "Global",
            currency_code: "usd",
            countries: GLOBAL_COUNTRIES,
            payment_providers: [PAYMENT_PROVIDER],
          },
        ],
      },
    })
    logger.info("Global 区域已创建：USD + 非欧元区国家")
  }

  const { data: variants } = await query.graph({
    entity: "product_variant",
    fields: ["id", "price_set.id"],
  })

  const priceSetIds = [
    ...new Set(
      (variants as Array<{ price_set?: { id?: string } | null }>)
        .map((variant) => variant.price_set?.id)
        .filter((id): id is string => Boolean(id))
    ),
  ]

  let created = 0
  let skipped = 0
  let missing = 0

  for (const priceSetId of priceSetIds) {
    const existingCny = await pricingService.listPrices({
      price_set_id: [priceSetId],
      currency_code: "cny",
    })
    if (existingCny.length) {
      skipped += 1
      continue
    }

    const eurPrices = await pricingService.listPrices({
      price_set_id: [priceSetId],
      currency_code: "eur",
    })
    if (!eurPrices.length) {
      missing += 1
      logger.warn(`价格集 ${priceSetId} 没有 EUR 基准价，跳过 CNY`)
      continue
    }

    const baseAmount = Number(eurPrices[0].amount)
    const amount = Math.round(baseAmount * CNY_RATE * 100) / 100
    await pricingService.addPrices({
      priceSetId,
      prices: [{ amount, currency_code: "cny" }],
    })
    created += 1
  }

  logger.info(
    `CNY 价格完成：新增 ${created}，已存在 ${skipped}，缺基准价 ${missing}，共 ${priceSetIds.length} 个变体价格集`
  )
}
