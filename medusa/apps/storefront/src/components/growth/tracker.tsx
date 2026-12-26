"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { trackGrowthEvent } from "@/lib/growth/browser"
import { captureUtmFromLocation } from "@/lib/growth/visitor"

/** 第一方页面浏览追踪：仅在用户同意后发送，UTM 随会话保持 */
export function GrowthTracker() {
  const pathname = usePathname()

  useEffect(() => {
    captureUtmFromLocation()
  }, [pathname])

  useEffect(() => {
    trackGrowthEvent({ event_name: "page_view" })
  }, [pathname])

  return null
}
