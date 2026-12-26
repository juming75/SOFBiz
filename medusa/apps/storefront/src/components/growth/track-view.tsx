"use client"

import { useEffect } from "react"
import { trackGrowthEvent, type GrowthEventName } from "@/lib/growth/browser"

interface TrackViewProps {
  event: GrowthEventName
  objectType?: "product" | "content" | "clip" | "live" | "rfq" | "assistant"
  objectId?: string | null
  metadata?: Record<string, string | number>
}

/** 页面级事件上报（商品/内容/搜索/切片），同意后才发送 */
export function TrackView({ event, objectType, objectId, metadata }: TrackViewProps) {
  useEffect(() => {
    trackGrowthEvent({
      event_name: event,
      object_type: objectType,
      object_id: objectId ?? null,
      metadata,
    })
    // 仅组件挂载时上报一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return null
}
