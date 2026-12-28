import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import { queryString, sendGrowthError, sendGrowthUnexpected } from "../../../../lib/growth/http"
import { isValidVisitorId } from "../../../../lib/growth/attribution"
import { resolveAdminScopeId, SCOPE_ID_HEADER } from "../../../../lib/seller/scope-runtime"
import { enforceGrowthScope } from "../../../../lib/seller/scope-guard"
import type { SellerDataServiceLike } from "../../../../lib/seller/types"

interface TouchRow {
  id: string
  visitor_id: string
  session_id: string | null
  landing_path: string
  referrer: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_term: string | null
  utm_content: string | null
  click_id_type: string | null
  click_id_value: string | null
  occurred_at: Date | string
}

interface LinkRow {
  id: string
  visitor_id: string | null
  customer_id: string | null
  order_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  link_type: string
  source: string | null
  linked_at: Date | string
}

interface ConversionRow {
  id: string
  order_id: string
  visitor_id: string | null
  customer_id: string | null
  channel_order_id: string | null
  ofbiz_order_id: string | null
  amount: string
  currency_code: string
  item_count: number
  status: string
  attribution_source: string | null
  last_touch_id: string | null
  occurred_at: Date | string
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function safeTouch(row: TouchRow) {
  return {
    id: row.id,
    visitor_id: row.visitor_id,
    session_id: row.session_id,
    landing_path: row.landing_path,
    referrer: row.referrer,
    utm_source: row.utm_source,
    utm_medium: row.utm_medium,
    utm_campaign: row.utm_campaign,
    click_id_type: row.click_id_type,
    occurred_at: iso(row.occurred_at),
  }
}

function safeLink(row: LinkRow) {
  return {
    id: row.id,
    visitor_id: row.visitor_id,
    customer_id: row.customer_id,
    order_id: row.order_id,
    channel_order_id: row.channel_order_id,
    ofbiz_order_id: row.ofbiz_order_id,
    link_type: row.link_type,
    source: row.source,
    linked_at: iso(row.linked_at),
  }
}

function safeConversion(row: ConversionRow) {
  return {
    id: row.id,
    order_id: row.order_id,
    visitor_id: row.visitor_id,
    customer_id: row.customer_id,
    channel_order_id: row.channel_order_id,
    ofbiz_order_id: row.ofbiz_order_id,
    amount: row.amount,
    currency_code: row.currency_code,
    item_count: row.item_count,
    status: row.status,
    attribution_source: row.attribution_source,
    last_touch_id: row.last_touch_id,
    occurred_at: iso(row.occurred_at),
  }
}

/**
 * GET /admin/growth/attribution?visitor_id=|order_id=|channel_order_id= — 归因回放（只读、脱敏）。
 * 查无数据返回 404 40421；参数非法 400 40003。
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const visitorId = queryString(req.query.visitor_id)
  const orderId = queryString(req.query.order_id)
  const channelOrderId = queryString(req.query.channel_order_id)
  if (!visitorId && !orderId && !channelOrderId) {
    sendGrowthError(res, 400, 40003, "至少提供 visitor_id、order_id 或 channel_order_id 之一")
    return
  }
  if (visitorId && !isValidVisitorId(visitorId)) {
    sendGrowthError(res, 400, 40003, "visitor_id 格式非法")
    return
  }
  if (orderId && orderId.length > 128) {
    sendGrowthError(res, 400, 40003, "order_id 过长")
    return
  }
  if (channelOrderId && channelOrderId.length > 64) {
    sendGrowthError(res, 400, 40003, "channel_order_id 过长")
    return
  }
  const scopeResolution = resolveAdminScopeId({
    queryScope: req.query.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, 400, 40003, scopeResolution.message)
    return
  }
  const scopeId = scopeResolution.scopeId
  if (!(await enforceGrowthScope(req, res, scopeId))) {
    return
  }

  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as SellerDataServiceLike
    const filters: Record<string, unknown>[] = []
    if (orderId) filters.push({ scope_id: scopeId, order_id: orderId })
    if (channelOrderId) filters.push({ scope_id: scopeId, channel_order_id: channelOrderId })
    if (visitorId) filters.push({ scope_id: scopeId, visitor_id: visitorId })

    const linkMap = new Map<string, LinkRow>()
    const conversionMap = new Map<string, ConversionRow>()
    for (const filter of filters) {
      const links = (await service.listGrowthIdentityLinks(filter, { order: { linked_at: "DESC" }, take: 50 })) as LinkRow[]
      for (const row of links) linkMap.set(row.id, row)
      const conversions = (await service.listGrowthConversions(filter, { order: { occurred_at: "DESC" }, take: 50 })) as ConversionRow[]
      for (const row of conversions) conversionMap.set(row.id, row)
    }

    const visitorIds = new Set<string>()
    if (visitorId) visitorIds.add(visitorId)
    for (const link of linkMap.values()) if (link.visitor_id) visitorIds.add(link.visitor_id)
    for (const conv of conversionMap.values()) if (conv.visitor_id) visitorIds.add(conv.visitor_id)

    const touchMap = new Map<string, TouchRow>()
    for (const vid of visitorIds) {
      const touches = (await service.listGrowthTouches(
        { scope_id: scopeId, visitor_id: vid },
        { order: { occurred_at: "DESC" }, take: 100 }
      )) as TouchRow[]
      for (const row of touches) touchMap.set(row.id, row)
    }

    if (!linkMap.size && !conversionMap.size && !touchMap.size) {
      sendGrowthError(res, 404, 40421, "未找到对应的归因触达/身份关联/转化记录")
      return
    }

    res.json({
      filters: {
        scope_id: scopeId,
        visitor_id: visitorId ?? null,
        order_id: orderId ?? null,
        channel_order_id: channelOrderId ?? null,
      },
      touches: [...touchMap.values()]
        .sort((a, b) => String(iso(b.occurred_at)).localeCompare(String(iso(a.occurred_at))))
        .map(safeTouch),
      identity_links: [...linkMap.values()]
        .sort((a, b) => String(iso(b.linked_at)).localeCompare(String(iso(a.linked_at))))
        .map(safeLink),
      conversions: [...conversionMap.values()]
        .sort((a, b) => String(iso(b.occurred_at)).localeCompare(String(iso(a.occurred_at))))
        .map(safeConversion),
    })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.attribution", error)
  }
}
