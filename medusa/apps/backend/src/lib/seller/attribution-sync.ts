import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { GROWTH_MODULE } from "../../modules/growth"
import {
  buildOrderIdentityLink,
  deriveAttributionSource,
  isValidScopeId,
  parseOrderMetadataAttribution,
  validateConversionInput,
  validateTouchInput,
  type NormalizedTouchInput,
} from "../growth/attribution"
import { toOfbizChannelOrderId } from "../erp-order-sync"
import { DEFAULT_GROWTH_SCOPE_ID } from "../growth/validation"
import type { GrowthTouchRecord, SellerDataServiceLike } from "./types"

interface OrderGraphRow {
  id: string
  customer_id?: string | null
  total?: number | string | null
  currency_code?: string | null
  created_at?: string | Date | null
  metadata?: Record<string, unknown> | null
  items?: Array<{ quantity?: number | null }> | null
}

/** 订单归因 scope：storefront 下单同意后写入 cart/order metadata.growth_scope_id；非法/缺失回落 default。 */
function resolveOrderScopeId(metadata: Record<string, unknown> | null | undefined): string {
  const raw = metadata?.growth_scope_id
  return typeof raw === "string" && isValidScopeId(raw.trim()) ? raw.trim() : DEFAULT_GROWTH_SCOPE_ID
}

/**
 * order.placed 后幂等写入转化与身份关联（visitor ↔ customer ↔ order ↔ 渠道短键）。
 * 归因信息来自订单 metadata（storefront 在同意后写入 cart metadata 并随订单复制）。
 * 失败不阻断下单，由日志告警。
 */
export async function recordOrderConversion(
  container: MedusaContainer,
  orderId: string,
  now: Date = new Date()
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "customer_id", "total", "currency_code", "created_at", "metadata", "items.quantity"],
    filters: { id: orderId },
  })
  const order = (data?.[0] ?? null) as OrderGraphRow | null
  if (!order) {
    logger.warn(`[growth-attribution] order=${orderId} not found, skip conversion`)
    return { recorded: false as const, reason: "order_not_found" }
  }

  const service = container.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
  const attribution = parseOrderMetadataAttribution(order.metadata)
  const scopeId = resolveOrderScopeId(order.metadata)
  const channelOrderId = toOfbizChannelOrderId(orderId)

  let lastTouch: Partial<GrowthTouchRecord> | null = null
  if (attribution.visitorId) {
    const touches = await service.listGrowthTouches(
      { scope_id: scopeId, visitor_id: attribution.visitorId },
      { order: { occurred_at: "DESC" }, take: 1 }
    )
    lastTouch = touches[0] ?? null
    if (!lastTouch && (attribution.utm || attribution.clickIdType)) {
      const occurredAt = order.created_at ? new Date(order.created_at) : now
      const touchResult = validateTouchInput(
        {
          visitor_id: attribution.visitorId,
          path: attribution.landingPath ?? "/",
          utm: attribution.utm ?? undefined,
          click_ids:
            attribution.clickIdType && attribution.clickIdValue
              ? { [attribution.clickIdType]: attribution.clickIdValue }
              : undefined,
          occurred_at: Number.isNaN(occurredAt.getTime())
            ? now.toISOString()
            : occurredAt.toISOString(),
        },
        now,
        scopeId
      )
      if (touchResult.ok) {
        await service.upsertTouches([touchResult.value])
        lastTouch = touchResult.value as Partial<GrowthTouchRecord>
      }
    }
  }

  const attributionSource = lastTouch
    ? deriveAttributionSource({
        utmSource: attribution.utm?.source ?? lastTouch.utm_source ?? null,
        clickIdType: attribution.clickIdType ?? lastTouch.click_id_type ?? null,
        referrer: lastTouch.referrer ?? null,
      })
    : attribution.utm?.source ||
        (attribution.clickIdType
          ? deriveAttributionSource({ clickIdType: attribution.clickIdType })
          : "direct")

  const itemCount = Array.isArray(order.items)
    ? order.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)
    : 0
  const conversionResult = validateConversionInput(
    {
      order_id: orderId,
      visitor_id: attribution.visitorId,
      customer_id: order.customer_id ?? null,
      channel_order_id: channelOrderId,
      ofbiz_order_id: order.metadata?.ofbiz_order_id ?? null,
      amount: order.total ?? 0,
      currency_code: order.currency_code ?? "cny",
      item_count: itemCount,
      status: "PLACED",
      attribution_source: attributionSource,
      last_touch_id: lastTouch?.id ?? null,
      occurred_at: order.created_at ? new Date(order.created_at).toISOString() : now.toISOString(),
    },
    now,
    scopeId
  )
  if (!conversionResult.ok) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `conversion invalid: ${conversionResult.message}`
    )
  }
  const { conversion, created } = await service.upsertConversion(conversionResult.value)

  const linkResult = buildOrderIdentityLink({
    orderId,
    visitorId: attribution.visitorId,
    customerId: order.customer_id ?? null,
    channelOrderId,
    ofbizOrderId: conversionResult.value.ofbiz_order_id,
    scopeId,
    now,
  })
  if (linkResult.ok) {
    await service.upsertIdentityLink(linkResult.value)
  }

  return {
    recorded: true as const,
    created,
    conversionId: conversion.id,
    attributionSource,
  }
}

/** OFBiz 同步成功后回填 ofbiz_order_id（best-effort，不抛出） */
export async function syncConversionOfbizOrder(
  container: MedusaContainer,
  orderId: string,
  ofbizOrderId: string
) {
  const service = container.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
  return service.updateConversionOfbizOrder(orderId, ofbizOrderId, toOfbizChannelOrderId(orderId))
}
