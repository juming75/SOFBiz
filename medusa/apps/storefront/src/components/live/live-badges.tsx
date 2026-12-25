import { hostTypeLabel, sessionStatusLabel } from "@/lib/live/labels"

/** 显著的 AI 虚拟主播身份标识（FR-16：不能仅靠颜色传达） */
export function AiBadge({ text = "AI 虚拟主播", size = "md" }: { text?: string; size?: "sm" | "md" }) {
  const padding = size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
  return (
    <span
      className={`inline-flex items-center gap-1 border border-accent/60 bg-accent/15 font-semibold tracking-wide text-accent ${padding}`}
      title="该直播间由人工智能虚拟主播提供讲解"
    >
      <span aria-hidden>◈</span>
      {text}
    </span>
  )
}

export function LiveStatusPill({ status }: { status?: string | null }) {
  const live = status === "LS_LIVE" || status === "LR_LIVE"
  const scheduled = status === "LS_SCHEDULED" || status === "LR_READY"
  const cls = live
    ? "bg-red-600 text-white"
    : scheduled
      ? "bg-amber-400 text-ink"
      : "bg-white/15 text-white/70"
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-bold ${cls}`}>
      {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />}
      {sessionStatusLabel(status)}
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
