/**
 * 增长看板聚合纯函数：输入为模块查询到的行数据，输出为 /admin/growth/overview 结构。
 * 空数据返回 0 / 空数组，不伪造数据。
 */

export interface OverviewEventRow {
  event_name: string
  utm_source?: string | null
  occurred_at: Date | string
}

export interface OverviewRfqRow {
  status: string
  source: string
  created_at: Date | string
}

export interface OverviewContentRow {
  status: string
}

export interface OverviewClipRow {
  status: string
}

export interface OverviewConversationRow {
  degraded?: boolean | null
  created_at: Date | string
}

export interface OverviewMessageRow {
  role?: string
  created_at: Date | string
}

export interface OverviewLiveAttributionRow {
  status: string
}

export interface OverviewInput {
  events: OverviewEventRow[]
  rfqs: OverviewRfqRow[]
  contents: OverviewContentRow[]
  clips: OverviewClipRow[]
  conversations: OverviewConversationRow[]
  messages: OverviewMessageRow[]
  liveAttributions?: OverviewLiveAttributionRow[]
  days: number
  now?: Date
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function inRange(value: Date | string, from: Date, to: Date): boolean {
  const date = toDate(value)
  return date.getTime() >= from.getTime() && date.getTime() <= to.getTime()
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function countBy<T>(rows: T[], keyOf: (row: T) => string): Record<string, number> {
  const result: Record<string, number> = {}
  for (const row of rows) {
    const key = keyOf(row)
    result[key] = (result[key] ?? 0) + 1
  }
  return result
}

export function buildOverview(input: OverviewInput) {
  const now = input.now ?? new Date()
  const days = Math.min(Math.max(Math.floor(input.days), 1), 90)
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)

  const events = input.events.filter((row) => inRange(row.occurred_at, from, now))
  const rfqs = input.rfqs.filter((row) => inRange(row.created_at, from, now))
  const conversations = input.conversations.filter((row) => inRange(row.created_at, from, now))
  const messages = input.messages.filter((row) => inRange(row.created_at, from, now))

  const byDay: Record<string, number> = {}
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(now.getTime() - i * 24 * 60 * 60 * 1000)
    byDay[dayKey(day)] = 0
  }
  for (const event of events) {
    const key = dayKey(toDate(event.occurred_at))
    byDay[key] = (byDay[key] ?? 0) + 1
  }

  const utmCounts = countBy(events, (row) => (row.utm_source ? row.utm_source : "direct"))
  const topUtmSources = Object.entries(utmCounts)
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source))
    .slice(0, 5)

  const liveAttribution = input.liveAttributions
    ? { total: input.liveAttributions.length, byStatus: countBy(input.liveAttributions, (row) => row.status) }
    : undefined

  return {
    range: { days, from: from.toISOString(), to: now.toISOString() },
    events: {
      total: events.length,
      byName: countBy(events, (row) => row.event_name),
      byDay,
      topUtmSources,
    },
    rfq: {
      total: rfqs.length,
      byStatus: countBy(rfqs, (row) => row.status),
      bySource: countBy(rfqs, (row) => row.source),
    },
    content: {
      total: input.contents.length,
      published: input.contents.filter((row) => row.status === "PUBLISHED").length,
      draft: input.contents.filter((row) => row.status === "DRAFT").length,
    },
    assistant: {
      conversations: conversations.length,
      messages: messages.length,
      degraded: conversations.filter((row) => Boolean(row.degraded)).length,
    },
    clips: {
      total: input.clips.length,
      published: input.clips.filter((row) => row.status === "PUBLISHED").length,
    },
    ...(liveAttribution ? { liveAttribution } : {}),
  }
}
