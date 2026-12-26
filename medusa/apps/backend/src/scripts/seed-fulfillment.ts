import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  createLocationFulfillmentSetWorkflow,
  createServiceZonesWorkflow,
  createShippingOptionsWorkflow,
} from "@medusajs/medusa/core-flows"
import { EUROZONE, GLOBAL_COUNTRIES } from "./seed-regions-cny"

/**
 * 初始化履约服务区与运费选项：
 * - Europe：欧元区国家，标准 €10 / 加急 €10（与 initial-data-seed 同口径）
 * - China：中国大陆，标准 ¥20 / 加急 ¥40
 * - Global：非欧元区国家，标准 $20 / 加急 $40
 * 三个服务区都绑定现有库存地点，使用现有配送档案与 manual 履约提供商。
 *
 * 幂等：履约集 / 服务区 / 运费选项按名称复用；服务区国家与运费选项规则会补齐到期望状态。
 * 运行：npx medusa exec ./src/scripts/seed-fulfillment.ts
 */

const PROVIDER_ID = "manual_manual"
const DEFAULT_SHIPPING_PROFILE_ID = "sp_01M8EMEFYJ74SA8KJ6G2951579"
const DEFAULT_RULES = [
  { attribute: "enabled_in_store", value: "true", operator: "eq" as const },
  { attribute: "is_return", value: "false", operator: "eq" as const },
]

type Plan = {
  setName: string
  zoneName: string
  countries: string[]
  currencyCode: string
  options: Array<{
    name: string
    code: string
    label: string
    description: string
    amount: number
  }>
}

const PLANS: Plan[] = [
  {
    setName: "European Warehouse delivery",
    zoneName: "Europe",
    countries: EUROZONE,
    currencyCode: "eur",
    options: [
      {
        name: "Standard Shipping",
        code: "standard",
        label: "Standard",
        description: "Ship in 2-3 days.",
        amount: 10,
      },
      {
        name: "Express Shipping",
        code: "express",
        label: "Express",
        description: "Ship in 24 hours.",
        amount: 10,
      },
    ],
  },
  {
    setName: "China Warehouse delivery",
    zoneName: "China",
    countries: ["cn"],
    currencyCode: "cny",
    options: [
      {
        name: "标准配送（中国）",
        code: "china-standard",
        label: "标准配送",
        description: "中国大陆标准配送，3-7 个工作日",
        amount: 20,
      },
      {
        name: "加急配送（中国）",
        code: "china-express",
        label: "加急配送",
        description: "中国大陆加急配送，1-3 个工作日",
        amount: 40,
      },
    ],
  },
  {
    setName: "Global Warehouse delivery",
    zoneName: "Global",
    countries: GLOBAL_COUNTRIES,
    currencyCode: "usd",
    options: [
      {
        name: "国际标准配送",
        code: "global-standard",
        label: "国际标准配送",
        description: "海外标准配送，7-15 个工作日",
        amount: 20,
      },
      {
        name: "国际加急配送",
        code: "global-express",
        label: "国际加急配送",
        description: "海外加急配送，3-7 个工作日",
        amount: 40,
      },
    ],
  },
]

export default async function seedFulfillment({
  container,
}: {
  container: MedusaContainer
}) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const fulfillmentService = container.resolve(Modules.FULFILLMENT)
  const stockLocationService = container.resolve(Modules.STOCK_LOCATION)

  const locations = await stockLocationService.listStockLocations({})
  if (!locations.length) {
    throw new Error("没有可用的库存地点，请先创建 Stock Location 再运行本脚本")
  }
  const location = locations[0]

  const profiles = await fulfillmentService.listShippingProfiles({})
  const shippingProfileId =
    profiles[0]?.id ?? DEFAULT_SHIPPING_PROFILE_ID

  for (const plan of PLANS) {
    let [fulfillmentSet] = await fulfillmentService.listFulfillmentSets({
      name: plan.setName,
    })

    if (!fulfillmentSet) {
      await createLocationFulfillmentSetWorkflow(container).run({
        input: {
          location_id: location.id,
          fulfillment_set_data: { name: plan.setName, type: "shipping" },
        },
      })
      ;[fulfillmentSet] = await fulfillmentService.listFulfillmentSets({
        name: plan.setName,
      })
      logger.info(`履约集已创建：${plan.setName}（绑定 ${location.name}）`)
    }

    if (!fulfillmentSet) {
      throw new Error(`履约集创建失败：${plan.setName}`)
    }

    let [serviceZone] = await fulfillmentService.listServiceZones({
      name: plan.zoneName,
      fulfillment_set: { id: fulfillmentSet.id },
    })

    if (!serviceZone) {
      const { result: zones } = await createServiceZonesWorkflow(container).run({
        input: {
          data: [
            {
              name: plan.zoneName,
              fulfillment_set_id: fulfillmentSet.id,
              geo_zones: plan.countries.map((countryCode) => ({
                type: "country" as const,
                country_code: countryCode,
              })),
            },
          ],
        },
      })
      serviceZone = zones[0] as typeof serviceZone
      logger.info(
        `服务区已创建：${plan.zoneName}（${plan.countries.length} 个国家）`
      )
    }

    if (!serviceZone) {
      throw new Error(`服务区创建失败：${plan.zoneName}`)
    }

    const [zoneWithGeo] = await fulfillmentService.listServiceZones(
      { id: serviceZone.id },
      { relations: ["geo_zones"] }
    )
    const currentCountries = ((zoneWithGeo?.geo_zones ?? []) as Array<{ country_code?: string | null }>)
      .map((zone) => zone.country_code)
      .filter(Boolean)
      .sort()
    const desiredCountries = [...plan.countries].sort()
    if (JSON.stringify(currentCountries) !== JSON.stringify(desiredCountries)) {
      await fulfillmentService.updateServiceZones(serviceZone.id, {
        geo_zones: plan.countries.map((countryCode) => ({
          type: "country" as const,
          country_code: countryCode,
        })),
      })
      logger.info(
        `服务区国家已同步：${plan.zoneName}（${desiredCountries.length} 个国家）`
      )
    }

    const existingOptions = await fulfillmentService.listShippingOptions(
      { service_zone: { id: serviceZone.id } },
      { relations: ["rules"] }
    )

    for (const option of plan.options) {
      const existing = existingOptions.find((item) => item.name === option.name)
      if (existing) {
        if (!existing.rules || existing.rules.length === 0) {
          await fulfillmentService.updateShippingOptions(existing.id, {
            rules: DEFAULT_RULES,
          })
          logger.info(`运费选项规则已补齐：${option.name}`)
        } else {
          logger.info(`运费选项已存在，跳过：${option.name}`)
        }
        continue
      }

      await createShippingOptionsWorkflow(container).run({
        input: [
          {
            name: option.name,
            service_zone_id: serviceZone.id,
            shipping_profile_id: shippingProfileId,
            provider_id: PROVIDER_ID,
            type: {
              label: option.label,
              description: option.description,
              code: option.code,
            },
            price_type: "flat",
            prices: [
              {
                amount: option.amount,
                currency_code: plan.currencyCode,
              },
            ],
            rules: DEFAULT_RULES,
          },
        ],
      })
      logger.info(
        `运费选项已创建：${option.name}（${plan.currencyCode.toUpperCase()} ${option.amount}）`
      )
    }
  }

  logger.info("China / Global 履约服务区与运费选项初始化完成")
}
