"use client"

import { hostTypeLabel, sessionStatusLabel } from "@/lib/live/labels"
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"

const TRANSLATABLE_STATUS = new Set([
  "LS_SCHEDULED",
  "LS_LIVE",
  "LS_ENDED",
  "LS_CANCELLED",
  "LR_SETUP",
  "LR_READY",
  "LR_LIVE",
  "LR_DISABLED",
])

/** 显著的 AI 虚拟主播身份标识（FR-16：不能仅靠颜色传达） */
export function AiBadge({ text, size = "md" }: { text?: string; size?: "sm" | "md" }) {
  const { t } = useLiveLocale()
  const padding = size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
  return (
    <span
      className={`inline-flex items-center gap-1 border border-accent/60 bg-accent/15 font-semibold tracking-wide text-accent ${padding}`}
      title={t("aiBadgeTitle")}
    >
      <span aria-hidden>◈</span>
      {text ?? t("aiBadge")}
    </span>
  )
}

export function LiveStatusPill({ status }: { status?: string | null }) {
  const { t } = useLiveLocale()
  const live = status === "LS_LIVE" || status === "LR_LIVE"
  const scheduled = status === "LS_SCHEDULED" || status === "LR_READY"
  const cls = live
    ? "bg-red-600 text-white"
    : scheduled
      ? "bg-amber-400 text-ink"
      : "bg-white/15 text-white/70"
  const label =
    status && TRANSLATABLE_STATUS.has(status) ? t(`status_${status}`) : sessionStatusLabel(status)
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-bold ${cls}`}>
      {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />}
      {label}
    </span>
  )
}

export function HostTypeTag({ type }: { type?: string | null }) {
  if (type === "ROBOT") return <AiBadge size="sm" text={hostTypeLabel(type)} />
  return (
    <span className="inline-flex items-center border border-white/25 bg-white/10 px-1.5 py-0.5 text-[10px] text-white/80">
      {hostTypeLabel(type)}
    </span>
  )
}
