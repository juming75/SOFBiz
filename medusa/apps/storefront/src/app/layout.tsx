import type { Metadata } from "next"
import "./globals.css"
import { JsonLd } from "@/components/seo/json-ld"
import { AssistantWidget } from "@/components/growth/assistant-widget"
import { GrowthConsentBanner } from "@/components/growth/consent-banner"
import { GrowthTracker } from "@/components/growth/tracker"
import { SiteFooter } from "@/components/site-footer"
import { SiteHeader } from "@/components/site-header"
import { SITE_NAME, SITE_TAGLINE } from "@/lib/config"
import { organizationJsonLd, siteUrl, websiteJsonLd } from "@/lib/seo"

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: `${SITE_NAME} · 工业品独立站`,
    template: `%s · SOFBiz`,
  },
  description: SITE_TAGLINE,
  applicationName: SITE_NAME,
  keywords: ["工业品采购", "工业品供应链", "工厂直供", "企业采购", "SOFBiz"],
  alternates: { canonical: "/" },
  openGraph: {
    title: `${SITE_NAME} · 工业品独立站`,
    description: SITE_TAGLINE,
    url: "/",
    siteName: SITE_NAME,
    locale: "zh_CN",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: `${SITE_NAME} · 工业品独立站`,
    description: SITE_TAGLINE,
  },
  robots: { index: true, follow: true },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen flex-col">
        <JsonLd data={organizationJsonLd()} />
        <JsonLd data={websiteJsonLd()} />
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
        <GrowthTracker />
        <AssistantWidget />
        <GrowthConsentBanner />
      </body>
    </html>
  )
}
