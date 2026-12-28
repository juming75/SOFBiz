import type {
  NormalizedContentInput,
  NormalizedEventInput,
  NormalizedRfqInput,
  RfqStatus,
} from "./validation"

/** growth 模块记录的宽松类型（路由层序列化用，避免与 MikroORM 实体强耦合） */
export interface GrowthContentRecord {
  id: string
  slug: string
  type: string
  title: string
  excerpt: string | null
  body: string
  status: string
  seo_title: string | null
  seo_description: string | null
  keywords: string[] | null
  related_product_ids: string[] | null
  faq: Array<{ question: string; answer: string }> | null
  published_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

export interface GrowthRfqRecord {
  id: string
  scope_id: string
  reference: string
  name: string
  phone: string | null
  email: string | null
  company: string | null
  message: string
  items: Array<Record<string, unknown>> | null
  delivery_date: string | null
  source: string
  source_ref: string | null
  consent: boolean
  utm: Record<string, string> | null
  visitor_id: string | null
  status: string
  notes: Array<{ at: string; by: string; text: string }> | null
  created_at: Date | string
  updated_at: Date | string
}

export interface GrowthClipRecord {
  id: string
  live_session_id: string
  title: string
  caption: string | null
  hashtags: string[] | null
  start_sec: number
  end_sec: number
  recording_url: string
  cover_url: string | null
  platforms: string[] | null
  product_ids: string[] | null
  status: string
  published_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

export interface GrowthConversationRecord {
  id: string
  visitor_id: string
  context: Record<string, unknown> | null
  provider: string
  degraded: boolean
  created_at: Date | string
  updated_at: Date | string
}

export interface GrowthMessageRecord {
  id: string
  conversation_id: string
  role: string
  content: string
  provider: string | null
  model: string | null
  latency_ms: number | null
  ai_generated: boolean
  ai_label: string | null
  created_at: Date | string
}

export interface GrowthServiceLike {
  listPublishedContents(params: { type?: string; page: number; limit: number }): Promise<{ items: GrowthContentRecord[]; count: number }>
  findContentBySlug(slug: string, onlyPublished?: boolean): Promise<GrowthContentRecord | null>
  listGrowthContents(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthContentRecord[]>
  listAndCountGrowthContents(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<[GrowthContentRecord[], number]>
  createGrowthContents(input: Record<string, unknown>): Promise<GrowthContentRecord>
  updateGrowthContents(input: Record<string, unknown>): Promise<GrowthContentRecord>
  deleteGrowthContents(id: string): Promise<unknown>

  listPublishedClips(params: { live_session_id?: string; page: number; limit: number }): Promise<{ items: GrowthClipRecord[]; count: number }>
  findPublishedClip(id: string): Promise<GrowthClipRecord | null>
  listGrowthClips(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthClipRecord[]>
  listAndCountGrowthClips(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<[GrowthClipRecord[], number]>
  createGrowthClips(input: Record<string, unknown>): Promise<GrowthClipRecord>
  updateGrowthClips(input: Record<string, unknown>): Promise<GrowthClipRecord>
  deleteGrowthClips(id: string): Promise<unknown>

  createRfq(input: NormalizedRfqInput): Promise<GrowthRfqRecord>
  findDuplicateRfq(scopeId: string, visitorId: string | null, message: string, since: Date): Promise<GrowthRfqRecord | null>
  listGrowthRfqs(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<GrowthRfqRecord[]>
  listAndCountGrowthRfqs(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<[GrowthRfqRecord[], number]>
  transitionRfq(
    id: string,
    nextStatus: RfqStatus,
    note: { text: string; by: string } | null
  ): Promise<
    | { ok: true; rfq: GrowthRfqRecord; transitioned: boolean }
    | { ok: false; reason: "not_found" | "invalid_transition" }
  >
  appendRfqNote(id: string, note: { text: string; by: string }): Promise<GrowthRfqRecord | null>

  ingestEvents(events: NormalizedEventInput[]): Promise<unknown[]>
  listGrowthEvents(filter: Record<string, unknown>, config?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>

  findConversation(id: string): Promise<GrowthConversationRecord | null>
  createGrowthAssistantConversations(input: Record<string, unknown>): Promise<GrowthConversationRecord>
  updateGrowthAssistantConversations(input: Record<string, unknown>): Promise<GrowthConversationRecord>
  listConversationMessages(conversationId: string): Promise<GrowthMessageRecord[]>
  createGrowthAssistantMessages(input: Record<string, unknown>): Promise<GrowthMessageRecord>
  summarizeConversations(params: { visitor_id?: string; page: number; limit: number }): Promise<{ items: Array<Record<string, unknown>>; count: number }>
  buildGrowthOverview(days: number, scopeId?: string): Promise<Record<string, unknown>>
}

export function contentSummary(record: GrowthContentRecord) {
  return {
    id: record.id,
    slug: record.slug,
    type: record.type,
    title: record.title,
    excerpt: record.excerpt,
    seo_title: record.seo_title,
    seo_description: record.seo_description,
    keywords: record.keywords,
    faq: record.faq,
    published_at: record.published_at,
    updated_at: record.updated_at,
  }
}

export function contentDetail(record: GrowthContentRecord) {
  return {
    ...contentSummary(record),
    body: record.body,
    related_product_ids: record.related_product_ids,
  }
}

export function clipPublic(record: GrowthClipRecord) {
  return {
    id: record.id,
    live_session_id: record.live_session_id,
    title: record.title,
    caption: record.caption,
    hashtags: record.hashtags,
    start_sec: record.start_sec,
    end_sec: record.end_sec,
    recording_url: record.recording_url,
    cover_url: record.cover_url,
    platforms: record.platforms,
    product_ids: record.product_ids,
    published_at: record.published_at,
  }
}
