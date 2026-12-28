import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GROWTH_MODULE } from "../../../../modules/growth"
import {
  queryInt,
  queryString,
  sendGrowthError,
  sendGrowthUnexpected,
} from "../../../../lib/growth/http"
import {
  RFQ_SOURCES,
  RFQ_STATUSES,
  maskEmail,
  maskPhone,
  maskSensitiveText,
} from "../../../../lib/growth/validation"
import type { GrowthRfqRecord, GrowthServiceLike } from "../../../../lib/growth/types"
import { resolveAdminScopeId, SCOPE_ID_HEADER } from "../../../../lib/seller/scope-runtime"
import { enforceGrowthScope } from "../../../../lib/seller/scope-guard"

/** 列表最小化展示：联系方式与自由文本中的手机号/邮箱/身份证均脱敏，详情才返回完整字段 */
function serializeRfqListItem(record: GrowthRfqRecord) {
  const items = Array.isArray(record.items)
    ? record.items.map((item) => ({
        ...item,
        note: typeof item.note === "string" && item.note ? maskSensitiveText(item.note) : item.note,
      }))
    : record.items
  return {
    id: record.id,
    reference: record.reference,
    name: record.name,
    phone: record.phone ? maskPhone(record.phone) : null,
    email: record.email ? maskEmail(record.email) : null,
    company: record.company,
    message: maskSensitiveText(record.message),
    items,
    delivery_date: record.delivery_date,
    source: record.source,
    source_ref: record.source_ref,
    consent: record.consent,
    utm: record.utm,
    status: record.status,
    notes: record.notes,
    created_at: record.created_at,
    updated_at: record.updated_at,
  }
}

/** GET /admin/growth/rfq?status=&source=&from=&to=&page=&limit= */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const status = queryString(req.query.status)
  const source = queryString(req.query.source)
  const from = queryString(req.query.from)
  const to = queryString(req.query.to)
  if (status && !(RFQ_STATUSES as readonly string[]).includes(status)) {
    sendGrowthError(res, 400, 40003, "status 必须为 NEW/CONTACTED/QUALIFIED/CLOSED")
    return
  }
  if (source && !(RFQ_SOURCES as readonly string[]).includes(source)) {
    sendGrowthError(res, 400, 40003, "source 必须为 product/content/clip/assistant/quote")
    return
  }
  const createdRange: Record<string, Date> = {}
  for (const [key, raw] of [["$gte", from], ["$lte", to]] as const) {
    if (!raw) continue
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime())) {
      sendGrowthError(res, 400, 40003, `${key === "$gte" ? "from" : "to"} 日期格式非法`)
      return
    }
    createdRange[key] = parsed
  }
  const page = queryInt(req.query.page, 1, 1, 1000)
  const limit = queryInt(req.query.limit, 20, 1, 100)
  const scopeResolution = resolveAdminScopeId({
    queryScope: req.query.scope_id,
    headerScope: req.headers[SCOPE_ID_HEADER],
  })
  if (!scopeResolution.ok) {
    sendGrowthError(res, 400, 40003, scopeResolution.message)
    return
  }
  if (!(await enforceGrowthScope(req, res, scopeResolution.scopeId))) {
    return
  }
  try {
    const service = req.scope.resolve(GROWTH_MODULE) as unknown as GrowthServiceLike
    const filter: Record<string, unknown> = { scope_id: scopeResolution.scopeId }
    if (status) filter.status = status
    if (source) filter.source = source
    if (Object.keys(createdRange).length) filter.created_at = createdRange
    const [items, count] = await service.listAndCountGrowthRfqs(filter, {
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: "DESC" },
    })
    res.json({ items: items.map(serializeRfqListItem), count, page, limit })
  } catch (error) {
    sendGrowthUnexpected(res, "admin.rfq.list", error)
  }
}
