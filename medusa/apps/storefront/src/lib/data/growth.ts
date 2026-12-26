import "server-only"

import { MEDUSA_BACKEND_URL, MEDUSA_PUBLISHABLE_KEY } from "../config"

export interface GrowthContentSummary {
  id: string
  slug: string
  type: "GUIDE" | "CASE" | "FAQ" | string
  title: string
  excerpt: string | null
  seo_title: string | null
  seo_description: string | null
  keywords: string[] | null
  faq: Array<{ question: string; answer: string }> | null
  published_at: string | null
  updated_at: string | null
}

export interface GrowthContentDetail extends GrowthContentSummary {
  body: string
  related_product_ids: string[] | null
}

export interface GrowthClip {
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
  published_at: string | null
}

export class GrowthApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
    this.name = "GrowthApiError"
  }
}

interface GrowthFetchOptions extends RequestInit {
  revalidate?: number
}

async function growthFetch<T>(path: string, options: GrowthFetchOptions = {}): Promise<T> {
  const { revalidate, ...init } = options
  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (MEDUSA_PUBLISHABLE_KEY) headers.set("x-publishable-api-key", MEDUSA_PUBLISHABLE_KEY)
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json")

  const res = await fetch(`${MEDUSA_BACKEND_URL}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(8000),
    ...(typeof revalidate === "number" ? { next: { revalidate } } : { cache: "no-store" }),
  })
  const text = await res.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text) as unknown
    } catch {
      payload = null
    }
  }
  if (!res.ok) {
    const message =
      payload && typeof payload === "object" && typeof (payload as { message?: unknown }).message === "string"
        ? String((payload as { message?: string }).message)
        : `增长服务请求失败（HTTP ${res.status}）`
    throw new GrowthApiError(res.status, message)
  }
  return (payload ?? {}) as T
}

/** 已发布内容列表（Store API 只返回 PUBLISHED） */
export async function listGrowthContents(params: {
  type?: string
  page?: number
  limit?: number
  revalidate?: number
} = {}): Promise<{ items: GrowthContentSummary[]; count: number; page: number; limit: number }> {
  const search = new URLSearchParams()
  if (params.type) search.set("type", params.type)
  if (params.page) search.set("page", String(params.page))
  if (params.limit) search.set("limit", String(params.limit))
  const query = search.toString()
  const data = await growthFetch<{
    items: GrowthContentSummary[]
    count: number
    page: number
    limit: number
  }>(`/store/growth/content${query ? `?${query}` : ""}`, { revalidate: params.revalidate ?? 300 })
  return {
    items: data.items ?? [],
    count: data.count ?? 0,
    page: data.page ?? params.page ?? 1,
    limit: data.limit ?? params.limit ?? 12,
  }
}

/** 分页拉取全部已发布内容（sitemap 用），失败由调用方兜底 */
export async function listAllGrowthContents(limit = 24): Promise<GrowthContentSummary[]> {
  const items: GrowthContentSummary[] = []
  for (let page = 1; page <= 20; page += 1) {
    const result = await listGrowthContents({ page, limit, revalidate: 300 })
    items.push(...result.items)
    if (items.length >= result.count || result.items.length < limit) break
  }
  return items
}

/** 内容详情；不存在或未发布返回 null */
export async function getGrowthContent(slug: string): Promise<GrowthContentDetail | null> {
  try {
    const data = await growthFetch<{ content: GrowthContentDetail }>(
      `/store/growth/content/${encodeURIComponent(slug)}`,
      { revalidate: 300 }
    )
    return data.content ?? null
  } catch (error) {
    if (error instanceof GrowthApiError && error.status === 404) return null
    throw error
  }
}

/** 已发布切片列表 */
export async function listGrowthClips(params: {
  liveSessionId?: string
  limit?: number
  revalidate?: number
} = {}): Promise<{ items: GrowthClip[]; count: number }> {
  const search = new URLSearchParams()
  if (params.liveSessionId) search.set("live_session_id", params.liveSessionId)
  if (params.limit) search.set("limit", String(params.limit))
  const query = search.toString()
  const data = await growthFetch<{ items: GrowthClip[]; count: number }>(
    `/store/growth/clips${query ? `?${query}` : ""}`,
    { revalidate: params.revalidate ?? 120 }
  )
  return { items: data.items ?? [], count: data.count ?? 0 }
}

/** 切片详情；不存在或未发布返回 null */
export async function getGrowthClip(id: string): Promise<GrowthClip | null> {
  try {
    const data = await growthFetch<{ clip: GrowthClip }>(
      `/store/growth/clips/${encodeURIComponent(id)}`,
      { revalidate: 300 }
    )
    return data.clip ?? null
  } catch (error) {
    if (error instanceof GrowthApiError && error.status === 404) return null
    throw error
  }
}
