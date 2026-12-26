import type { Metadata } from "next"
import { SITE_NAME, SITE_TAGLINE } from "./config"

const FALLBACK_SITE_URL = "http://localhost:8000"

/** 站点绝对基址（去除尾部斜杠），生产通过 NEXT_PUBLIC_SITE_URL 注入 */
export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? FALLBACK_SITE_URL).replace(/\/+$/, "")
}

/** 站内路径转绝对 URL；已带 http(s):// 的原样返回 */
export function absoluteUrl(path: string | null | undefined): string {
  if (!path) return siteUrl()
  if (/^https?:\/\//i.test(path)) return path
  return `${siteUrl()}${path.startsWith("/") ? path : `/${path}`}`
}

export interface PageMetadataInput {
  title: string
  description?: string | null
  path: string
  image?: string | null
  type?: "website" | "article" | "video.other"
  keywords?: string[]
  noindex?: boolean
}

/** 统一页面 metadata：canonical + Open Graph + Twitter，缺省字段不编造 */
export function buildPageMetadata(input: PageMetadataInput): Metadata {
  const description = input.description?.trim() || SITE_TAGLINE
  const image = input.image ? absoluteUrl(input.image) : null
  return {
    title: input.title,
    description,
    keywords: input.keywords,
    alternates: { canonical: input.path },
    robots: input.noindex ? { index: false, follow: false } : undefined,
    openGraph: {
      title: input.title,
      description,
      url: input.path,
      siteName: SITE_NAME,
      locale: "zh_CN",
      type: input.type ?? "website",
      ...(image ? { images: [{ url: image, alt: input.title }] } : {}),
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: input.title,
      description,
      ...(image ? { images: [image] } : {}),
    },
  }
}

type JsonLd = Record<string, unknown>

function compact<T extends JsonLd>(value: T): T {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === null || entry === undefined || entry === "") continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result as T
}

export function organizationJsonLd(): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: siteUrl(),
    description: SITE_TAGLINE,
    areaServed: "CN",
  })
}

export function websiteJsonLd(): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: siteUrl(),
    inLanguage: "zh-CN",
    potentialAction: {
      "@type": "SearchAction",
      target: `${siteUrl()}/products?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  })
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  })
}

export function productJsonLd(input: {
  name: string
  description?: string | null
  image?: string | null
  handle: string
  sku?: string | null
  price?: number | null
  currency?: string | null
}): JsonLd {
  const hasPrice = typeof input.price === "number" && Number.isFinite(input.price) && input.price > 0
  return compact({
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    description: input.description ?? undefined,
    image: input.image ? absoluteUrl(input.image) : undefined,
    sku: input.sku ?? undefined,
    url: absoluteUrl(`/products/${input.handle}`),
    ...(hasPrice
      ? {
          offers: {
            "@type": "Offer",
            price: input.price,
            priceCurrency: (input.currency ?? "cny").toUpperCase(),
            availability: "https://schema.org/InStock",
            url: absoluteUrl(`/products/${input.handle}`),
          },
        }
      : {}),
  })
}

export function articleJsonLd(input: {
  title: string
  description?: string | null
  path: string
  image?: string | null
  publishedAt?: string | null
  updatedAt?: string | null
  author?: string | null
}): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.title,
    description: input.description ?? undefined,
    image: input.image ? absoluteUrl(input.image) : undefined,
    mainEntityOfPage: absoluteUrl(input.path),
    datePublished: input.publishedAt ?? undefined,
    dateModified: input.updatedAt ?? undefined,
    author: { "@type": "Organization", name: input.author ?? SITE_NAME },
    publisher: { "@type": "Organization", name: SITE_NAME },
  })
}

export function faqJsonLd(items: Array<{ question: string; answer: string }>): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  })
}

export function videoObjectJsonLd(input: {
  name: string
  description?: string | null
  thumbnailUrl?: string | null
  contentUrl: string
  uploadDate?: string | null
  durationSec?: number | null
}): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: input.name,
    description: input.description ?? undefined,
    thumbnailUrl: input.thumbnailUrl ? absoluteUrl(input.thumbnailUrl) : undefined,
    contentUrl: absoluteUrl(input.contentUrl),
    uploadDate: input.uploadDate ?? undefined,
    duration: input.durationSec
      ? `PT${Math.max(1, Math.round(input.durationSec))}S`
      : undefined,
  })
}
