import type { Metadata } from "next"
import "./globals.css"
import { SiteFooter } from "@/components/site-footer"
import { SiteHeader } from "@/components/site-header"
import { SITE_NAME, SITE_TAGLINE } from "@/lib/config"

export const metadata: Metadata = {
  title: {
    default: SITE_NAME,
    template: `%s · SOFBiz`,
  },
  description: SITE_TAGLINE,
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen flex-col">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  )
}
