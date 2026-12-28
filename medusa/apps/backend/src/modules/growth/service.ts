import { randomBytes } from "crypto"
import { MedusaService } from "@medusajs/framework/utils"
import GrowthContent from "./models/growth-content"
import GrowthRfq from "./models/growth-rfq"
import GrowthEvent from "./models/growth-event"
import GrowthClip from "./models/growth-clip"
import GrowthAssistantConversation from "./models/growth-assistant-conversation"
import GrowthAssistantMessage from "./models/growth-assistant-message"
import GrowthTouch from "./models/growth-touch"
import GrowthIdentityLink from "./models/growth-identity-link"
import GrowthConversion from "./models/growth-conversion"
import GrowthMetricThreshold from "./models/growth-metric-threshold"
import GrowthTrafficObservation from "./models/growth-traffic-observation"
import type {
  NormalizedConversionInput,
  NormalizedIdentityLinkInput,
  NormalizedTouchInput,
} from "../../lib/growth/attribution"
import type { NormalizedThresholdInput } from "../../lib/seller/metrics"
import type { TrafficObservationInput } from "../../lib/seller/adapters"
import {
  canTransitionRfq,
  isRfqStatus,
  type NormalizedClipInput,
  type NormalizedContentInput,
  type NormalizedEventInput,
  type NormalizedRfqInput,
  type RfqStatus,
} from "../../lib/growth/validation"
import { buildOverview } from "../../lib/growth/overview"

export interface RfqNote {
  at: string
  by: string
  text: string
}

function rfqReference(now: Date): string {
  const date = now.toISOString().slice(0, 10).replace(/-/g, "")
  const suffix = randomBytes(3).toString("hex").toUpperCase()
  return `RFQ-${date}-${suffix}`
}

/**
 * 增长域模块服务：持有内容、RFQ 线索、第一方事件、直播切片与助手会话/消息。
 * 纯校验/脱敏/聚合在 src/lib/growth/*，本服务只负责持久化与状态流转。
 */
class GrowthModuleService extends MedusaService({
  GrowthContent,
  GrowthRfq,
  GrowthEvent,
  GrowthClip,
  GrowthAssistantConversation,
  GrowthAssistantMessage,
  GrowthTouch,
  GrowthIdentityLink,
  GrowthConversion,
  GrowthMetricThreshold,
  GrowthTrafficObservation,
}) {
  /** 幂等种子：按 slug 只创建不存在的记录，不覆盖运营已编辑内容 */
  async seedContent(input: NormalizedContentInput) {
    const [existing] = await this.listGrowthContents({ slug: input.slug }, { take: 1 })
    if (existing) return { content: existing, created: false }
    const publishedAt = input.status === "PUBLISHED" ? new Date() : null
    const content = await this.createGrowthContents({
      ...input,
      published_at: publishedAt,
    } as never)
    return { content, created: true }
  }

  /** 按 slug 查询内容；onlyPublished=true 时草稿/不存在均返回 null */
  async findContentBySlug(slug: string, onlyPublished = true) {
    const filter: Record<string, unknown> = { slug }
    if (onlyPublished) filter.status = "PUBLISHED"
    const [content] = await this.listGrowthContents(filter, { take: 1 })
    return content ?? null
  }

  async listPublishedContents(params: { type?: string; page: number; limit: number }) {
    const filter: Record<string, unknown> = { status: "PUBLISHED" }
    if (params.type) filter.type = params.type
    const [items, count] = await this.listAndCountGrowthContents(filter, {
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      order: { published_at: "DESC", created_at: "DESC" },
    })
    return { items, count }
  }

  async listPublishedClips(params: { live_session_id?: string; page: number; limit: number }) {
    const filter: Record<string, unknown> = { status: "PUBLISHED" }
    if (params.live_session_id) filter.live_session_id = params.live_session_id
    const [items, count] = await this.listAndCountGrowthClips(filter, {
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      order: { published_at: "DESC", created_at: "DESC" },
    })
    return { items, count }
  }

  async findPublishedClip(id: string) {
    const [clip] = await this.listGrowthClips({ id, status: "PUBLISHED" }, { take: 1 })
    return clip ?? null
  }

  /** 创建 RFQ：生成可读受理编号；唯一冲突时重试 */
  async createRfq(input: NormalizedRfqInput) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = new Date()
      const reference = rfqReference(now)
      try {
        const rfq = await this.createGrowthRfqs({
          ...input,
          reference,
          status: "NEW",
          notes: [],
        } as never)
        return rfq
      } catch (error) {
        const [raced] = await this.listGrowthRfqs({ reference }, { take: 1 })
        if (raced) return raced
        if (attempt === 2) throw error
      }
    }
    throw new Error("RFQ reference generation failed")
  }

  /** 同一 scope 同一匿名访客 5 分钟内相同需求描述去重 */
  async findDuplicateRfq(scopeId: string, visitorId: string | null, message: string, since: Date) {
    if (!visitorId) return null
    const [existing] = await this.listGrowthRfqs(
      { scope_id: scopeId, visitor_id: visitorId, message },
      { take: 5, order: { created_at: "DESC" } }
    )
    if (!existing) return null
    const created = existing.created_at instanceof Date ? existing.created_at : new Date(existing.created_at)
    return created.getTime() >= since.getTime() ? existing : null
  }

  /** RFQ 状态迁移 + 备注追加（原子更新单行） */
  async transitionRfq(
    id: string,
    nextStatus: RfqStatus,
    note: { text: string; by: string } | null
  ): Promise<
    | { ok: true; rfq: Awaited<ReturnType<GrowthModuleService["listGrowthRfqs"]>>[number]; transitioned: boolean }
    | { ok: false; reason: "not_found" | "invalid_transition" }
  > {
    const [existing] = await this.listGrowthRfqs({ id }, { take: 1 })
    if (!existing) return { ok: false, reason: "not_found" }
    const current = existing.status as RfqStatus
    if (!isRfqStatus(current)) return { ok: false, reason: "invalid_transition" }
    if (!canTransitionRfq(current, nextStatus)) {
      return { ok: false, reason: "invalid_transition" }
    }
    const notes = Array.isArray(existing.notes) ? [...(existing.notes as RfqNote[])] : []
    if (note) {
      notes.push({ at: new Date().toISOString(), by: note.by, text: note.text })
    }
    const rfq = await this.updateGrowthRfqs({
      id,
      status: nextStatus,
      notes,
    } as never)
    return { ok: true, rfq, transitioned: current !== nextStatus }
  }

  async appendRfqNote(id: string, note: { text: string; by: string }) {
    const [existing] = await this.listGrowthRfqs({ id }, { take: 1 })
    if (!existing) return null
    const notes = Array.isArray(existing.notes) ? [...(existing.notes as RfqNote[])] : []
    notes.push({ at: new Date().toISOString(), by: note.by, text: note.text })
    return this.updateGrowthRfqs({ id, notes } as never)
  }

  async ingestEvents(events: NormalizedEventInput[]) {
    if (!events.length) return []
    return this.createGrowthEvents(events)
  }

  /** 幂等写入归因触达（scope 内 dedupe_key 唯一，重复事件不重复记录） */
  async upsertTouches(touches: NormalizedTouchInput[]) {
    let created = 0
    for (const touch of touches) {
      const [existing] = await this.listGrowthTouches(
        { scope_id: touch.scope_id, dedupe_key: touch.dedupe_key },
        { take: 1 }
      )
      if (existing) continue
      try {
        await this.createGrowthTouches(touch as never)
        created += 1
      } catch (error) {
        const [raced] = await this.listGrowthTouches(
          { scope_id: touch.scope_id, dedupe_key: touch.dedupe_key },
          { take: 1 }
        )
        if (!raced) throw error
      }
    }
    return { created, total: touches.length }
  }

  /** 幂等写入身份关联（scope 内 idempotency_key 唯一，后续补全缺失字段） */
  async upsertIdentityLink(link: NormalizedIdentityLinkInput) {
    const [existing] = await this.listGrowthIdentityLinks(
      { scope_id: link.scope_id, idempotency_key: link.idempotency_key },
      { take: 1 }
    )
    if (existing) {
      const patch: Record<string, unknown> = { id: existing.id }
      let changed = false
      const fillFields: Array<keyof NormalizedIdentityLinkInput> = [
        "visitor_id",
        "customer_id",
        "order_id",
        "channel_order_id",
        "ofbiz_order_id",
      ]
      for (const field of fillFields) {
        const next = link[field]
        if (!existing[field as keyof typeof existing] && next) {
          patch[field] = next
          changed = true
        }
      }
      if (!changed) return { link: existing, created: false }
      const updated = await this.updateGrowthIdentityLinks(patch as never)
      return { link: updated, created: false }
    }
    try {
      const created = await this.createGrowthIdentityLinks(link as never)
      return { link: created, created: true }
    } catch (error) {
      const [raced] = await this.listGrowthIdentityLinks(
        { scope_id: link.scope_id, idempotency_key: link.idempotency_key },
        { take: 1 }
      )
      if (raced) return { link: raced, created: false }
      throw error
    }
  }

  /** 幂等写入订单转化（order_id 唯一，重复事件仅补全缺失字段） */
  async upsertConversion(conversion: NormalizedConversionInput) {
    const [existing] = await this.listGrowthConversions({ order_id: conversion.order_id }, { take: 1 })
    if (existing) {
      const patch: Record<string, unknown> = { id: existing.id }
      let changed = false
      const fillFields: Array<keyof NormalizedConversionInput> = [
        "visitor_id",
        "customer_id",
        "channel_order_id",
        "ofbiz_order_id",
        "attribution_source",
        "first_touch_id",
        "last_touch_id",
      ]
      for (const field of fillFields) {
        const next = conversion[field]
        if (!existing[field as keyof typeof existing] && next) {
          patch[field] = next
          changed = true
        }
      }
      if (!changed) return { conversion: existing, created: false }
      const updated = await this.updateGrowthConversions(patch as never)
      return { conversion: updated, created: false }
    }
    try {
      const created = await this.createGrowthConversions(conversion as never)
      return { conversion: created, created: true }
    } catch (error) {
      const [raced] = await this.listGrowthConversions({ order_id: conversion.order_id }, { take: 1 })
      if (raced) return { conversion: raced, created: false }
      throw error
    }
  }

  /** OFBiz 订单同步成功后回填转化与身份关联的 ofbiz_order_id / channel_order_id */
  async updateConversionOfbizOrder(orderId: string, ofbizOrderId: string, channelOrderId?: string | null) {
    let conversionUpdated = 0
    const [conversion] = await this.listGrowthConversions({ order_id: orderId }, { take: 1 })
    if (conversion && conversion.ofbiz_order_id !== ofbizOrderId) {
      await this.updateGrowthConversions({
        id: conversion.id,
        ofbiz_order_id: ofbizOrderId,
        ...(channelOrderId && !conversion.channel_order_id
          ? { channel_order_id: channelOrderId }
          : {}),
      } as never)
      conversionUpdated = 1
    }
    let linksUpdated = 0
    const links = await this.listGrowthIdentityLinks({ order_id: orderId }, { take: 10 })
    for (const link of links) {
      const patch: Record<string, unknown> = { id: link.id }
      let changed = false
      if (link.ofbiz_order_id !== ofbizOrderId) {
        patch.ofbiz_order_id = ofbizOrderId
        changed = true
      }
      if (channelOrderId && !link.channel_order_id) {
        patch.channel_order_id = channelOrderId
        changed = true
      }
      if (changed) {
        await this.updateGrowthIdentityLinks(patch as never)
        linksUpdated += 1
      }
    }
    return { conversionUpdated, linksUpdated }
  }

  /** 新增/更新卖家指标阈值覆盖（同 scope+metric 唯一，恢复启用并更新值） */
  async setMetricThresholdOverride(input: NormalizedThresholdInput) {
    const [existing] = await this.listGrowthMetricThresholds(
      { scope_type: "seller", scope_id: input.scope_id, metric_key: input.metric_key },
      { take: 1 }
    )
    if (existing) {
      const updated = await this.updateGrowthMetricThresholds({
        id: existing.id,
        threshold_value: input.threshold_value,
        target_value: input.target_value,
        updated_by: input.updated_by,
        enabled: true,
      } as never)
      return { threshold: updated, created: false }
    }
    try {
      const created = await this.createGrowthMetricThresholds({
        scope_type: "seller",
        scope_id: input.scope_id,
        metric_key: input.metric_key,
        threshold_value: input.threshold_value,
        target_value: input.target_value,
        enabled: true,
        updated_by: input.updated_by,
      } as never)
      return { threshold: created, created: true }
    } catch (error) {
      const [raced] = await this.listGrowthMetricThresholds(
        { scope_type: "seller", scope_id: input.scope_id, metric_key: input.metric_key },
        { take: 1 }
      )
      if (raced) {
        const updated = await this.updateGrowthMetricThresholds({
          id: raced.id,
          threshold_value: input.threshold_value,
          target_value: input.target_value,
          updated_by: input.updated_by,
          enabled: true,
        } as never)
        return { threshold: updated, created: false }
      }
      throw error
    }
  }

  /** 删除卖家阈值覆盖，恢复平台默认（幂等） */
  async resetMetricThresholdOverride(scopeId: string, metricKey: string) {
    const [existing] = await this.listGrowthMetricThresholds(
      { scope_type: "seller", scope_id: scopeId, metric_key: metricKey },
      { take: 1 }
    )
    if (!existing) return { reset: false }
    await this.deleteGrowthMetricThresholds(existing.id)
    return { reset: true }
  }

  /** 幂等写入外部流量观测（scope 内 dedupe_key 唯一，重复同步更新观测值） */
  async upsertTrafficObservations(observations: TrafficObservationInput[]) {
    let created = 0
    let updated = 0
    for (const observation of observations) {
      const scopeId = observation.scope_id ?? "default"
      const [existing] = await this.listGrowthTrafficObservations(
        { scope_id: scopeId, dedupe_key: observation.dedupe_key },
        { take: 1 }
      )
      const payload = {
        provider: observation.provider,
        data_origin: observation.data_origin,
        metric_date: observation.metric_date,
        channel: observation.channel,
        campaign: observation.campaign,
        sessions: observation.sessions,
        users: observation.users,
        conversions: observation.conversions,
        spend_amount: observation.spend_amount,
        currency_code: observation.currency_code,
        impressions: observation.impressions,
        clicks: observation.clicks,
      }
      if (existing) {
        await this.updateGrowthTrafficObservations({ id: existing.id, ...payload } as never)
        updated += 1
        continue
      }
      try {
        await this.createGrowthTrafficObservations({
          ...payload,
          scope_id: scopeId,
          dedupe_key: observation.dedupe_key,
        } as never)
        created += 1
      } catch (error) {
        const [raced] = await this.listGrowthTrafficObservations(
          { scope_id: scopeId, dedupe_key: observation.dedupe_key },
          { take: 1 }
        )
        if (!raced) throw error
        await this.updateGrowthTrafficObservations({ id: raced.id, ...payload } as never)
        updated += 1
      }
    }
    return { created, updated }
  }

  async findConversation(id: string) {
    const [conversation] = await this.listGrowthAssistantConversations({ id }, { take: 1 })
    return conversation ?? null
  }

  async listConversationMessages(conversationId: string) {
    return this.listGrowthAssistantMessages(
      { conversation_id: conversationId },
      { take: 200, order: { created_at: "ASC" } }
    )
  }

  /** 汇总会话摘要（含消息数与最后消息时间） */
  async summarizeConversations(params: { visitor_id?: string; page: number; limit: number }) {
    const filter: Record<string, unknown> = {}
    if (params.visitor_id) filter.visitor_id = params.visitor_id
    const [conversations, count] = await this.listAndCountGrowthAssistantConversations(filter, {
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      order: { created_at: "DESC" },
    })
    const items = []
    for (const conversation of conversations) {
      const messages = await this.listGrowthAssistantMessages(
        { conversation_id: conversation.id },
        { take: 200, order: { created_at: "DESC" } }
      )
      const last = messages[0]
      items.push({
        id: conversation.id,
        visitor_id: conversation.visitor_id,
        context: conversation.context,
        provider: conversation.provider,
        degraded: conversation.degraded,
        message_count: messages.length,
        last_message_at: last?.created_at ?? null,
        created_at: conversation.created_at,
      })
    }
    return { items, count }
  }

  /** 增长看板聚合：按窗口读取指定 scope 的模块数据并交给纯函数汇总（scopeId 缺省 default） */
  async buildGrowthOverview(days: number, scopeId: string = "default") {
    const now = new Date()
    const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    const [events, rfqs, contents, clips, conversations, messages] = await Promise.all([
      this.listGrowthEvents({ scope_id: scopeId }, { take: 20000 }),
      this.listGrowthRfqs({ scope_id: scopeId }, { take: 5000 }),
      this.listGrowthContents({}, { take: 1000 }),
      this.listGrowthClips({}, { take: 1000 }),
      this.listGrowthAssistantConversations({}, { take: 5000 }),
      this.listGrowthAssistantMessages({ created_at: { $gte: from } }, { take: 20000 }),
    ])
    return buildOverview({
      events: events as never,
      rfqs: rfqs as never,
      contents: contents as never,
      clips: clips as never,
      conversations: conversations as never,
      messages: messages as never,
      days,
      now,
    })
  }
}

export default GrowthModuleService
