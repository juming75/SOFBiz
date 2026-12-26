import type { MetadataRoute } from "next"
import { listCollections, listAllProductHandles } from "@/lib/data/products"
import { listAllGrowthContents, listGrowthClips } from "@/lib/data/growth"
import { listLiveRooms, listLiveSessions } from "@/lib/live/client"
import { absoluteUrl } from "@/lib/seo"

export const revalidate = 3600

/**
 * 公开可索引 URL：
 * 首页 / 商品 / 集合 / 内容 / 直播与回放 / 切片 / 询价与助手。
 * 账户、购物车、结算、订单、登录与后台不进入 sitemap。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), changeFrequency: "daily", priority: 1 },
    { url: absoluteUrl("/products"), changeFrequency: "daily", priority: 0.9 },
    { url: absoluteUrl("/live"), changeFrequency: "daily", priority: 0.9 },
    { url: absoluteUrl("/guides"), changeFrequency: "weekly", priority: 0.8 },
    { url: absoluteUrl("/quote"), changeFrequency: "monthly", priority: 0.6 },
    { url: absoluteUrl("/assistant"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/privacy"), changeFrequency: "yearly", priority: 0.2 },
  ]

  try {
    const collections = await listCollections(50)
    for (const collection of collections) {
      if (!collection.handle) continue
      entries.push({
        url: absoluteUrl(`/collections/${collection.handle}`),
        lastModified: collection.updated_at ?? undefined,
        changeFrequency: "weekly",
        priority: 0.7,
      })
    }
  } catch {
    // 集合不可用时保留其它公开页
  }

  try {
    const products = await listAllProductHandles()
    for (const product of products) {
      entries.push({
        url: absoluteUrl(`/products/${product.handle}`),
        lastModified: product.updated_at ?? undefined,
        changeFrequency: "weekly",
        priority: 0.8,
      })
    }
  } catch {
    // 商品服务不可用时不影响静态页索引
  }

  try {
    const contents = await listAllGrowthContents()
    for (const content of contents) {
      entries.push({
        url: absoluteUrl(`/guides/${content.slug}`),
        lastModified: content.updated_at ?? content.published_at ?? undefined,
        changeFrequency: "monthly",
        priority: 0.7,
      })
    }
  } catch {
    // 内容服务不可用时跳过内容页
  }

  try {
    const { items: rooms } = await listLiveRooms()
    for (const room of (rooms ?? []).slice(0, 20)) {
      if (!room.liveRoomId) continue
      try {
        const { items: sessions } = await listLiveSessions(room.liveRoomId)
        for (const session of sessions.slice(0, 50)) {
          if (!session.liveSessionId) continue
          if (session.statusId === "LS_CANCELLED") continue
          entries.push({
            url: absoluteUrl(`/live/${encodeURIComponent(session.liveSessionId)}`),
            lastModified: session.actualStartDate ?? session.scheduledStartDate ?? undefined,
            changeFrequency: "daily",
            priority: 0.7,
          })
          if (session.recordingUrl) {
            entries.push({
              url: absoluteUrl(`/live/${encodeURIComponent(session.liveSessionId)}/replay`),
              lastModified: session.recordingUpdatedDate ?? session.actualEndDate ?? undefined,
              changeFrequency: "weekly",
              priority: 0.6,
            })
          }
        }
      } catch {
        // 单房间场次不可用时跳过该房间
      }
    }
  } catch {
    // 直播服务不可用时跳过直播页，不影响其它公开页
  }

  try {
    const { items } = await listGrowthClips({ limit: 24 })
    for (const clip of items) {
      entries.push({
        url: absoluteUrl(`/live/${encodeURIComponent(clip.live_session_id)}/clips/${clip.id}`),
        lastModified: clip.published_at ?? undefined,
        changeFrequency: "monthly",
        priority: 0.6,
      })
    }
  } catch {
    // 切片服务不可用时跳过切片页
  }

  return entries
}
